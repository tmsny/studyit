use regex::Regex;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Manager, State};

struct App { client: Mutex<reqwest::Client>, school: Mutex<String>, uid: Mutex<Option<i64>> }

fn new_client() -> reqwest::Client { reqwest::Client::builder().cookie_store(true).build().unwrap() }
fn reset(s: &App) { *s.client.lock().unwrap() = new_client(); *s.school.lock().unwrap() = String::new(); *s.uid.lock().unwrap() = None; }

fn base(s: &App) -> Result<String, String> {
    let sc = s.school.lock().unwrap().clone();
    if sc.is_empty() { return Err("Nicht eingeloggt".into()); }
    Ok(format!("https://{sc}.digitalesregister.it/v2/"))
}
async fn post(s: &App, ep: &str, body: Value) -> Result<Value, String> {
    let c = s.client.lock().unwrap().clone();
    let r = c.post(format!("{}{}", base(s)?, ep)).json(&body).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("HTTP {} bei {}", r.status(), ep)); }
    let t = r.text().await.map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&t).unwrap_or(Value::String(t)))
}

// Einfache Durchreich-Befehle: name -> Endpoint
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
async fn login(s: State<'_, App>, school: String, user: String, pass: String, tfa: Option<String>) -> Result<i64, String> {
    let school = school.trim().to_lowercase();
    if school.is_empty() || !school.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { return Err("Ungültige Schule".into()); }
    reset(&s);
    *s.school.lock().unwrap() = school;
    let mut b = json!({"username": user, "password": pass});
    if let Some(t) = tfa.filter(|t| !t.is_empty()) { b["two_factor"] = json!(t); }
    let r = post(&s, "api/auth/login", b).await?;
    if r["loggedIn"] != json!(true) { reset(&s); return Err("Login fehlgeschlagen".into()); }
    let c = s.client.lock().unwrap().clone();
    let page = c.get(base(&s)?).send().await.map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
    let re = Regex::new(r#"currentUserId["']?\s*[:=]\s*["']?(\d+)"#).unwrap();
    let id: i64 = re.captures(&page).and_then(|c| c[1].parse().ok()).ok_or("Schüler-ID nicht gefunden")?;
    *s.uid.lock().unwrap() = Some(id);
    Ok(id)
}
#[tauri::command]
async fn grades(s: State<'_, App>) -> Result<Value, String> {
    let id = s.uid.lock().unwrap().ok_or("Nicht eingeloggt")?;
    post(&s, "api/student/all_subjects", json!({"studentId": id})).await
}
#[tauri::command]
fn logout(s: State<'_, App>) { reset(&s); }

/// Alles löschen: Session, Cookies und sämtliche WebView-Daten (localStorage, IndexedDB, Cache).
#[tauri::command]
fn wipe(app: tauri::AppHandle, s: State<'_, App>) -> Result<(), String> {
    reset(&s);
    if let Some(w) = app.get_webview_window("main") { w.clear_all_browsing_data().map_err(|e| e.to_string())?; }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(App { client: Mutex::new(new_client()), school: Mutex::new(String::new()), uid: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![login, logout, wipe, grades, dashboard, calendar, save_reminder, toggle_reminder,
            delete_reminder, messages, mark_message_read, reply_message, archive_message, absences, absence_future,
            remove_absence_future, absence_reason, unread])
        .run(tauri::generate_context!())
        .expect("Fehler beim Start");
}
