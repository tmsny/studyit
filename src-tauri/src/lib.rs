use regex::Regex;
use reqwest::{header::{HeaderMap, HeaderValue, ACCEPT, ORIGIN, REFERER}, Client, Method};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::async_runtime::Mutex as AsyncMutex;
use tauri::{Manager, State};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 StudyIt";

// Update-Kanäle: stable = letztes reguläres Release, nightly = fester "nightly"-Tag.
#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
mod updates {
    use serde::Serialize;
    use std::sync::Mutex;
    use tauri::{ipc::Channel, AppHandle, State};
    use tauri_plugin_updater::{Update, UpdaterExt};

    pub struct Pending(pub Mutex<Option<Update>>);

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct UpdateInfo { pub version: String, pub current_version: String }

    #[derive(Clone, Serialize)]
    #[serde(tag = "event", content = "data")]
    pub enum DownloadEvent {
        #[serde(rename_all = "camelCase")]
        Started { content_length: Option<u64> },
        #[serde(rename_all = "camelCase")]
        Progress { chunk_length: usize },
        Finished,
    }

    fn endpoint(channel: &str) -> &'static str {
        if channel == "nightly" {
            "https://github.com/tmsny/studyit/releases/download/nightly-latest/latest.json"
        } else {
            "https://github.com/tmsny/studyit/releases/latest/download/latest.json"
        }
    }

    #[tauri::command]
    pub async fn check_update(app: AppHandle, pending: State<'_, Pending>, channel: String) -> Result<Option<UpdateInfo>, String> {
        let url = endpoint(&channel).parse::<url::Url>().map_err(|e| e.to_string())?;
        let update = app.updater_builder().endpoints(vec![url]).map_err(|e| e.to_string())?
            .build().map_err(|e| e.to_string())?
            .check().await.map_err(|e| e.to_string())?;
        let info = update.as_ref().map(|u| UpdateInfo { version: u.version.clone(), current_version: u.current_version.clone() });
        *pending.0.lock().map_err(|_| "Interner Fehler".to_string())? = update;
        Ok(info)
    }

    #[tauri::command]
    pub async fn install_update(pending: State<'_, Pending>, on_event: Channel<DownloadEvent>) -> Result<(), String> {
        let update = pending.0.lock().map_err(|_| "Interner Fehler".to_string())?.take().ok_or("Kein Update geladen")?;
        let mut started = false;
        update.download_and_install(
            |chunk_length, content_length| {
                if !started { let _ = on_event.send(DownloadEvent::Started { content_length }); started = true; }
                let _ = on_event.send(DownloadEvent::Progress { chunk_length });
            },
            || { let _ = on_event.send(DownloadEvent::Finished); },
        ).await.map_err(|e| e.to_string())?;
        Ok(())
    }
}

// Android: eigener Update-Check gegen latest.json (der Tauri-Updater unterstützt Android nicht).
#[cfg(target_os = "android")]
mod updates_mobile {
    use serde::Serialize;

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct UpdateInfo { pub version: String, pub current_version: String, pub url: String }

    fn endpoint(channel: &str) -> &'static str {
        if channel == "nightly" {
            "https://github.com/tmsny/studyit/releases/download/nightly-latest/latest.json"
        } else {
            "https://github.com/tmsny/studyit/releases/latest/download/latest.json"
        }
    }

    #[tauri::command]
    pub async fn check_update(channel: String) -> Result<Option<UpdateInfo>, String> {
        let resp = reqwest::get(endpoint(&channel)).await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() { return Err(format!("HTTP {}", resp.status())); }
        let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        let new = json["version"].as_str().ok_or("Keine Version im Update")?;
        let entry = json["platforms"].get("android-aarch64").or_else(|| json["platforms"].get("android"));
        let Some(entry) = entry else { return Ok(None) };
        let url = entry["url"].as_str().ok_or("Keine Update-URL")?;
        let current = env!("CARGO_PKG_VERSION");
        let cur = semver::Version::parse(current).map_err(|e| e.to_string())?;
        let newv = semver::Version::parse(new).map_err(|e| e.to_string())?;
        if newv > cur {
            Ok(Some(UpdateInfo { version: new.to_string(), current_version: current.to_string(), url: url.to_string() }))
        } else {
            Ok(None)
        }
    }
}

// DeepSeek-Anbindung für die KI-Kurse (läuft über Rust, damit es keinen CORS-Streit gibt).
#[derive(serde::Deserialize)]
struct AiReq {
    token: String,
    endpoint: String,
    messages: Value,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    json_mode: Option<bool>,
}

fn ai_endpoint(value: &str) -> Result<String, String> {
    let base = value.trim().trim_end_matches('/');
    let allowed = base.starts_with("https://")
        || base.starts_with("http://127.0.0.1")
        || base.starts_with("http://localhost");
    if !allowed || base.len() < 8 {
        return Err("Ungültiger KI-Endpunkt.".into());
    }
    Ok(base.to_string())
}

fn ai_error(v: &Value, fallback: &str) -> String {
    v["message"].as_str()
        .or_else(|| v["error"]["message"].as_str())
        .unwrap_or(fallback)
        .to_string()
}

// KI-Anfrage über den Cloudflare-Worker (dort liegt der DeepSeek-Key und das Token-Limit).
#[tauri::command]
async fn ai_chat(req: AiReq) -> Result<Value, String> {
    let token = req.token.trim();
    if token.is_empty() {
        return Err("Bitte anmelden.".into());
    }
    let base = ai_endpoint(&req.endpoint)?;
    let body = json!({
        "messages": req.messages,
        "temperature": req.temperature.unwrap_or(0.3),
        "max_tokens": req.max_tokens.unwrap_or(7000),
        "json_mode": req.json_mode.unwrap_or(false),
    });
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(240))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(format!("{}/ai/chat", base))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Netzwerkfehler: {}", e))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_str(&text).unwrap_or_else(|_| {
        json!({ "message": text.chars().take(300).collect::<String>() })
    });
    if !status.is_success() {
        return Err(ai_error(&v, "KI-Anfrage fehlgeschlagen."));
    }
    Ok(v)
}

#[tauri::command]
async fn ai_usage(token: String, endpoint: String) -> Result<Value, String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("Bitte anmelden.".into());
    }
    let base = ai_endpoint(&endpoint)?;
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(format!("{}/ai/usage", base))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Netzwerkfehler: {}", e))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_str(&text).unwrap_or_else(|_| {
        json!({ "message": text.chars().take(300).collect::<String>() })
    });
    if !status.is_success() {
        return Err(ai_error(&v, "KI-Nutzung konnte nicht geladen werden."));
    }
    Ok(v)
}

// Setzt das Firebase-Passwort auf das Register-Passwort (oder ein eingegebenes Passwort).
#[tauri::command]
async fn set_account_password(
    s: State<'_, App>,
    api_key: String,
    id_token: String,
    password: Option<String>,
) -> Result<(), String> {
    let api_key = api_key.trim().to_string();
    let id_token = id_token.trim().to_string();
    if api_key.is_empty() || id_token.is_empty() {
        return Err("Bitte zuerst anmelden.".into());
    }
    let pw = match password.map(|p| p.trim().to_string()).filter(|p| !p.is_empty()) {
        Some(p) => p,
        None => {
            let creds = s.creds.lock().map_err(|_| "Interner Fehler".to_string())?;
            creds.as_ref().map(|(_, p)| p.clone())
                .ok_or("Kein Register-Passwort verfügbar – bitte Passwort eingeben.")?
        }
    };
    if pw.chars().count() < 6 {
        return Err("Passwort zu kurz (mind. 6 Zeichen).".into());
    }
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(format!("https://identitytoolkit.googleapis.com/v1/accounts:update?key={}", api_key))
        .json(&json!({ "idToken": id_token, "password": pw, "returnSecureToken": false }))
        .send()
        .await
        .map_err(|e| format!("Netzwerkfehler: {}", e))?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        let msg = serde_json::from_str::<Value>(&text).ok()
            .and_then(|v| v["error"]["message"].as_str().map(|s| s.to_string()))
            .unwrap_or_else(|| text.chars().take(200).collect());
        return Err(format!("Firebase: {}", msg));
    }
    Ok(())
}

#[tauri::command]
fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}


// Sicherer Speicher für Logindaten: Windows-Anmeldeinformationsverwaltung (Credential Manager).
// Das Passwort verlässt Rust nie – das Frontend sieht es nicht.
#[cfg(windows)]
mod vault {
    use keyring::Entry;
    fn entry() -> Result<Entry, String> { Entry::new("StudyIt", "default").map_err(|e| e.to_string()) }
    pub fn available() -> bool { true }
    pub fn save(school: &str, user: &str, pass: &str) -> Result<(), String> {
        entry()?.set_password(&serde_json::json!({"school": school, "user": user, "pass": pass}).to_string()).map_err(|e| e.to_string())
    }
    pub fn load() -> Option<(String, String, String)> {
        let s = entry().ok()?.get_password().ok()?;
        let v: serde_json::Value = serde_json::from_str(&s).ok()?;
        Some((v["school"].as_str()?.into(), v["user"].as_str()?.into(), v["pass"].as_str()?.into()))
    }
    pub fn forget() { if let Ok(e) = entry() { let _ = e.delete_credential(); } }
}
#[cfg(not(windows))]
mod vault {
    pub fn available() -> bool { false }
    pub fn save(_: &str, _: &str, _: &str) -> Result<(), String> { Err("Sicherer Speicher auf dieser Plattform nicht verfügbar".into()) }
    pub fn load() -> Option<(String, String, String)> { None }
    pub fn forget() {}
}

struct App {
    client: Mutex<Client>,                              // EIN Client mit Cookie-Store für die ganze Sitzung
    school: Mutex<String>,
    uid: Mutex<Option<i64>>,                            // currentUserId aus der Startseite
    creds: Mutex<Option<(String, String)>>,             // nur im RAM, für automatischen Re-Login (nicht bei 2FA)
    relogin: AsyncMutex<()>,                            // verhindert parallele Re-Logins
}

fn new_client() -> Client { Client::builder().cookie_store(true).user_agent(UA).build().unwrap() }
fn reset(s: &App) {
    *s.client.lock().unwrap() = new_client();
    *s.school.lock().unwrap() = String::new();
    *s.uid.lock().unwrap() = None;
    *s.creds.lock().unwrap() = None;
}
fn hdrs(school: &str) -> HeaderMap {
    let origin = format!("https://{school}.digitalesregister.it");
    let mut h = HeaderMap::new();
    h.insert(ACCEPT, HeaderValue::from_static("application/json, text/plain, */*"));
    h.insert("x-requested-with", HeaderValue::from_static("XMLHttpRequest"));
    h.insert(ORIGIN, HeaderValue::from_str(&origin).unwrap());
    h.insert(REFERER, HeaderValue::from_str(&format!("{origin}/")).unwrap());
    h
}
fn ctx(s: &App) -> Result<(Client, String), String> {
    let school = s.school.lock().unwrap().clone();
    if school.is_empty() { return Err("UNAUTHORIZED: Nicht eingeloggt".into()); }
    Ok((s.client.lock().unwrap().clone(), school))
}
async fn raw(s: &App, m: Method, ep: &str, body: Option<&Value>) -> Result<(u16, String), String> {
    let (c, school) = ctx(s)?;
    let mut r = c.request(m, format!("https://{school}.digitalesregister.it/v2/{ep}")).headers(hdrs(&school));
    if let Some(b) = body { r = r.json(b); }
    let resp = r.send().await.map_err(|e| e.to_string())?;
    let st = resp.status().as_u16();
    Ok((st, resp.text().await.map_err(|e| e.to_string())?))
}

/// Login-Flow: POST api/auth/login -> GET /v2/ (gleicher Client) -> currentUserId
async fn login_inner(s: &App, school: &str, user: &str, pass: &str, tfa: Option<String>) -> Result<i64, String> {
    *s.school.lock().unwrap() = school.to_string();
    let mut b = json!({"username": user, "password": pass});
    if let Some(t) = tfa.filter(|t| !t.is_empty()) { b["two_factor"] = json!(t); }
    let (st, t) = raw(s, Method::POST, "api/auth/login", Some(&b)).await?;
    let v: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
    if st >= 400 || v["loggedIn"] != json!(true) { return Err("Login fehlgeschlagen (Daten oder 2FA prüfen)".into()); }
    let (_, page) = raw(s, Method::GET, "", None).await?;
    let re = Regex::new(r#"currentUserId["']?\s*[:=]\s*["']?(\d+)"#).unwrap();
    let id: i64 = re.captures(&page).and_then(|c| c[1].parse().ok()).filter(|i| *i != 0).ok_or("Schüler-ID nicht gefunden")?;
    *s.uid.lock().unwrap() = Some(id);
    Ok(id)
}
async fn relogin(s: &App) -> bool {
    let _g = s.relogin.lock().await;
    let creds = s.creds.lock().unwrap().clone();
    let Some((u, p)) = creds else { return false };
    let school = s.school.lock().unwrap().clone();
    login_inner(s, &school, &u, &p, None).await.is_ok()
}
async fn post(s: &App, ep: &str, body: Value) -> Result<Value, String> {
    let mut retried = false;
    loop {
        let (st, t) = raw(s, Method::POST, ep, Some(&body)).await?;
        if st == 401 {
            if !retried { retried = true; if relogin(s).await { continue; } }
            return Err("UNAUTHORIZED: Sitzung abgelaufen".into());
        }
        if !(200..300).contains(&st) { return Err(format!("HTTP {st} bei {ep}")); }
        return Ok(serde_json::from_str(&t).unwrap_or(Value::String(t)));
    }
}

macro_rules! pass { ($($name:ident => $ep:expr),* $(,)?) => { $(
    #[tauri::command]
    async fn $name(s: State<'_, App>, body: Option<Value>) -> Result<Value, String> { post(&s, $ep, body.unwrap_or(json!({}))).await }
)* } }
pass! {
    dashboard => "api/student/dashboard/dashboard",
    calendar => "api/calendar/student",
    save_reminder => "api/student/dashboard/save_reminder",
    toggle_reminder => "api/student/dashboard/toggle_reminder",
    delete_reminder => "api/student/dashboard/delete_reminder",
    messages => "api/message/getMyMessages",
    mark_message_read => "api/message/markAsRead",
    reply_message => "api/message/reply",
    archive_message => "api/message/archiveMessage",
    absences => "api/student/dashboard/absences",
    absence_future => "api/student/dashboard/absence_future",
    remove_absence_future => "api/student/dashboard/remove_absence_future",
    absence_reason => "api/student/dashboard/absence_reason",
    unread => "api/notification/unread",
}

#[tauri::command]
async fn login(s: State<'_, App>, school: String, user: String, pass: String, tfa: Option<String>, remember: Option<bool>) -> Result<i64, String> {
    let school = school.trim().to_lowercase();
    if school.is_empty() || !school.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { return Err("Ungültige Schule".into()); }
    reset(&s);
    let has_tfa = tfa.as_deref().map_or(false, |t| !t.is_empty());
    match login_inner(&s, &school, &user, &pass, tfa).await {
        Ok(id) => { if !has_tfa { *s.creds.lock().unwrap() = Some((user.clone(), pass.clone())); if remember == Some(true) { let _ = vault::save(&school, &user, &pass); } else { vault::forget(); } } Ok(id) }
        Err(e) => { reset(&s); Err(e) }
    }
}
#[tauri::command]
fn whoami(s: State<'_, App>) -> bool { s.uid.lock().unwrap().is_some() }
#[tauri::command]
async fn grades(s: State<'_, App>, body: Option<Value>) -> Result<Value, String> {
    let id = s.uid.lock().unwrap().ok_or("UNAUTHORIZED: Nicht eingeloggt")?;
    if let Some(n) = body.as_ref().and_then(|b| b["semester"].as_u64()) { raw(&s, Method::GET, &format!("?semesterWechsel={n}"), None).await?; }
    post(&s, "api/student/all_subjects", json!({"studentId": id})).await
}
#[tauri::command]
async fn download_attachment(app: tauri::AppHandle, s: State<'_, App>, message_id: i64, submission_id: i64, name: String) -> Result<String, String> {
    let (c, school) = ctx(&s)?;
    let url = format!("https://{school}.digitalesregister.it/v2/api/message/messageSubmissionDownloadEntry?messageId={message_id}&submissionId={submission_id}");
    let r = c.get(url).headers(hdrs(&school)).send().await.map_err(|e| e.to_string())?;
    if r.status().as_u16() == 401 { return Err("UNAUTHORIZED: Sitzung abgelaufen".into()); }
    if !r.status().is_success() { return Err(format!("HTTP {}", r.status())); }
    let bytes = r.bytes().await.map_err(|e| e.to_string())?;
    let fname = std::path::Path::new(&name).file_name().map(|f| f.to_string_lossy().to_string()).filter(|f| !f.is_empty()).unwrap_or_else(|| "anhang".into());
    let dir = app.path().download_dir().or_else(|_| app.path().app_data_dir()).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let p = dir.join(fname);
    std::fs::write(&p, &bytes).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().to_string())
}
#[tauri::command]
fn vault_available() -> bool { vault::available() }
#[tauri::command]
fn has_saved() -> bool { vault::load().is_some() }
#[tauri::command]
async fn auto_login(s: State<'_, App>) -> Result<i64, String> {
    let (school, user, pass) = vault::load().ok_or("Keine gespeicherten Logindaten")?;
    reset(&s);
    match login_inner(&s, &school, &user, &pass, None).await {
        Ok(id) => { *s.creds.lock().unwrap() = Some((user, pass)); Ok(id) }
        Err(e) => { reset(&s); Err(e) }
    }
}
#[tauri::command]
fn logout(s: State<'_, App>) { reset(&s); vault::forget(); }

#[tauri::command]
fn app_version() -> &'static str { env!("CARGO_PKG_VERSION") }

/// Alles löschen: Session, Cookies und sämtliche WebView-Daten.
#[tauri::command]
fn wipe(app: tauri::AppHandle, s: State<'_, App>) -> Result<(), String> {
    reset(&s);
    vault::forget();
    if let Some(w) = app.get_webview_window("main") { w.clear_all_browsing_data().map_err(|e| e.to_string())?; }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(App { client: Mutex::new(new_client()), school: Mutex::new(String::new()), uid: Mutex::new(None), creds: Mutex::new(None), relogin: AsyncMutex::new(()) })
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
                app.handle().plugin(tauri_plugin_notification::init())?;
                app.manage(updates::Pending(Mutex::new(None)));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![login, logout, whoami, vault_available, has_saved, auto_login, app_version, wipe, grades, download_attachment, dashboard, calendar, save_reminder, toggle_reminder,
            delete_reminder, messages, mark_message_read, reply_message, archive_message, absences, absence_future,
            remove_absence_future, absence_reason, unread,
            open_url,
            ai_chat,
            ai_usage,
            set_account_password,
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            updates::check_update,
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            updates::install_update,
            #[cfg(target_os = "android")]
            updates_mobile::check_update])
        .run(tauri::generate_context!())
        .expect("Fehler beim Start");
}
