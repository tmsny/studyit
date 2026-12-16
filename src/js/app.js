const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {                       // Objekte werden nie als [object Object] ausgegeben
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids.flat(2)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(typeof k === 'object' ? txt(k) : String(k)));
  return e;
}
const api = (cmd, body) => invoke(cmd, body === undefined ? {} : { body });
let toastT, stT;
const toast = m => { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => t.style.display = 'none', 3200); };
const status = (m, busy) => { const s = $('status'); clearTimeout(stT); s.textContent = (busy ? '⏳ ' : '✓ ') + m; s.classList.add('show'); if (!busy) stT = setTimeout(() => s.classList.remove('show'), 1600); };
const sheet = (...n) => { $('sheet').replaceChildren(...n, h('button', { className: 'btn ghost', style: 'margin-top:12px;width:100%', onclick: () => $('sheet').close() }, 'Schließen')); if (!$('sheet').open) $('sheet').showModal(); };
const safe = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(txt(e)); } };
const dt = s => { const t = String(s || '').replace(' ', 'T'); return new Date(t.length === 10 ? t + 'T08:00' : t); };
const skel = (n = 3) => Array.from({ length: n }, () => h('div', { className: 'card' }, h('div', { className: 'sk', style: 'width:45%;height:22px' }), h('div', { className: 'sk', style: 'width:90%;height:14px;margin-top:12px' }), h('div', { className: 'sk', style: 'width:70%;height:14px;margin-top:8px' })));
const T = t => h('h1', { className: 'display' }, t);
const fmtDay = d => d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });

// ---------- Login ----------
$('school').value = S.school;
const hasCache = () => Object.keys(localStorage).some(k => k.startsWith('si.c.'));
if (hasCache()) $('login').append(h('button', { type: 'button', className: 'btn tonal', style: 'width:100%;margin-top:8px', onclick: () => { offlineMode = true; start(); } }, 'Zwischengespeicherte Daten ansehen'));
$('login').onsubmit = async e => {
  e.preventDefault(); $('err').textContent = ''; status('Authentifiziere …', true);
  try {
    await invoke('login', { school: $('school').value, user: $('user').value, pass: $('pass').value, tfa: $('tfa').value, remember: $('remember').checked });
    S.school = $('school').value; saveS(); $('pass').value = ''; status('Angemeldet'); offlineMode = false; start();
  } catch (x) { $('err').textContent = txt(x); status('Login fehlgeschlagen'); }
};
const NAV = [['home', picon('home'), 'Start'], ['grades', picon('grades'), 'Noten'], ['cal', picon('cal'), 'Kalender'], ['hw', picon('hw'), 'Aufgaben'], ['msg', picon('msg'), 'Post'], ['abs', picon('abs'), 'Absenzen'], ['set', picon('set'), 'Optionen']];
let view = 'home', week = monday(new Date()), calMode = 'week', calDay = iso(new Date()), calFilter = 'all', hwFuture = true, syncT, refT, lastUnread = null, selMsg = null, seq = 0, offlineMode = false;
let gSort = 'avg', semester = null, msgQ = '', msgF = 'all';
let updChecked = false;
async function checkUpdate(manual) {
  try {
    const channel = S.channel === 'nightly' ? 'nightly' : 'stable';
    const info = await invoke('check_update', { channel });
    if (!info) {
      if (manual) toast(channel === 'nightly' ? 'Du hast die neueste Nightly-Version' : (/Android/i.test(navigator.userAgent) ? 'Keine Stable-Version für Android – bitte Nightly wählen' : 'Du hast die neueste Version'));
      return;
    }
    sheet(
      h('h2', {}, `Update ${info.version} verfügbar`),
      h('p', { className: 'mut' }, channel === 'nightly' ? 'Nightly-Kanal · neueste Builds, können instabil sein.' : 'Stable-Kanal · getestete Version, empfohlen.'),
      info.url
        ? h('div', {},
          h('p', { className: 'mut' }, 'Die APK wird heruntergeladen und danach vom System installiert.'),
          h('button', { className: 'btn', style: 'width:100%', onclick: safe(async () => { await invoke('open_url', { url: info.url }); toast('Download geöffnet – APK jetzt installieren'); }) }, 'Herunterladen & installieren'))
        : h('button', { className: 'btn', style: 'width:100%', onclick: safe(async () => {
          const ch = new window.__TAURI__.core.Channel();
          let total = 0, got = 0;
          ch.onmessage = ev => {
            if (ev.event === 'Started') total = ev.data.contentLength || 0;
            if (ev.event === 'Progress') { got += ev.data.chunkLength || 0; status(`Lade Update … ${total ? Math.round(got / total * 100) + ' %' : ''}`, true); }
            if (ev.event === 'Finished') status('Installiere …', true);
          };
          await invoke('install_update', { onEvent: ch });
          const relaunch = window.__TAURI__.process?.relaunch;
          if (relaunch) await relaunch();
        }) }, 'Jetzt installieren')
    );
  } catch (e) { if (manual) toast(txt(e)); }
}
function setChannel(ch) {
  S.channel = ch === 'nightly' ? 'nightly' : 'stable';
  saveS();
  try { go('set', true); } catch { }
  toast(S.channel === 'nightly' ? 'Nightly-Kanal aktiv' : 'Stable-Kanal aktiv');
}
// ---------- Changelog ----------
const CHANGELOG = [
  { v: '0.18.0', title: 'Lernen wie ein Spiel', items: [
    'Vier neue Aufgaben: Finde den Fehler, Formel-Puzzle, Speed-Swipe und Praxis-Szenario.',
    'Boss-Fight am Ende jeder Lektion – mit Lebensbalken, Combo-Schaden und Herzen.',
    'Begriffe-Catcher: fallende Begriffe in die richtige Box fangen (Bonus + Übung).',
    'Serie-Zähler, Bildschirm-Wackeln, Aufleuchten und Sounds – alles ohne Audiodateien.',
    'Die KI formuliert Fragen jetzt locker und herausfordernd statt trocken.'
  ] },
  { v: '0.17.0', title: 'Deutliche Hinweise', items: [
    'Sperre, Wartung und deaktivierte KI erscheinen als großes Vollbild, sobald man KI nutzen will.',
    'Die Nachricht des Admins wird direkt und gut lesbar angezeigt.',
    'Zusätzlich bleibt ein fetter Hinweis oben im Kurs-Bereich sichtbar.'
  ] },
  { v: '0.16.0', title: 'Service & Verwaltung', items: [
    'Alle Nutzer erscheinen automatisch im neuen StudyIt-Admin-Panel.',
    'Wartungs- und Sperrhinweise werden direkt in der App angezeigt.',
    'Admin kann Budgets vergeben, Nutzer deaktivieren/bannen und Nachrichten hinterlegen.',
    'KI-Service lässt sich zentral ausschalten oder in den Wartungsmodus versetzen.'
  ] },
  { v: '0.15.0', title: 'Konto & Komfort', items: [
    'Register-Passwort kann als StudyIt-Passwort übernommen werden.',
    'Der 2FA-Code lässt sich im Login ein- und ausklappen.',
    'Die Anmeldung bleibt standardmäßig gespeichert – auch nach Updates.',
    'Das KI-Budget wird farbig und in Prozent angezeigt.'
  ] },
  { v: '0.14.0', title: 'Konto & KI-Limit', items: [
    'Anmeldung beim Start über dein StudyIt-Konto (Benutzername oder E-Mail + Passwort).',
    'KI-Anfragen laufen über einen Cloudflare-Worker – der API-Key ist nie in der App gespeichert.',
    'Jedes Konto hat 80.000 Tokens; der Verbrauch wird in Prozent angezeigt.',
    'Ist das Limit erreicht, lehnt der Worker weitere KI-Anfragen ab.'
  ] },
  { v: '0.13.0', title: 'KI-Kurse & sauberer Aufbau', items: [
    'Neuer Bereich „Kurse": Lernpfad aus eigenem Stoff (Text, TXT oder MD) per DeepSeek.',
    'Didaktischer Aufbau: Lernziel pro Lektion, einfache Erklärungen, Beispiele, Merksätze und sinnvolle Lernskizzen.',
    'Übungen (Multiple Choice, Richtig/Falsch, Lückentext) prüfen Verstehen und erklären das Warum.',
    'Karteikarten werden automatisch für den Karten-Tab erzeugt.',
    'Tutor „Frag deinen Stoff": erklärt in kleinen Schritten und zeichnet auf Wunsch eine Skizze.',
    'Eigener DeepSeek-API-Key mit Kostenlimit direkt in der App.',
    'Aufgeräumte Projektstruktur und stabiler Release-Prozess.'
  ] },
  { v: '0.12.0', title: 'Karteikarten & Lernen', items: [
    'Neuer Tab „Karten": Karteikarten mit Spaced Repetition (wie Anki).',
    'Karten erstellen, bearbeiten und durchsuchen – auch Lückentext und umgekehrte Karten.',
    'Import aus Anki (.apkg, .txt), CSV und Text; Export für Anki.',
    'Karten und Lernstand werden offline gespeichert und per Cloud-Sync abgeglichen.',
    'Dashboard-Karte zeigt, wie viele Karten heute warten.'
  ] },
  { v: '0.11.1', title: 'Updates & Android', items: [
    'Updater funktioniert jetzt auf Windows und Android.',
    'Android: Update-Prüfung mit Direkt-Download der neuen APK.',
    'Stabiler Nightly-Update-Zeiger – kein 404 mehr während Builds.',
    'Android-APK komplett responsiv: kompakte Karten, saubere Tab-Leiste, kein seitliches Scrollen.',
    'Scrollen auf Android repariert – alle Seiten lassen sich wieder flüssig wischen.',
    'Lernplan und Kalender passen sich dem Handy-Display an.'
  ] },
  { v: '0.11.0', title: 'Cloud-Sync & Firebase', items: [
    'Cloud-Sync über Firebase: einfach mit E-Mail und Passwort anmelden.',
    'Synchronisiert Einstellungen, Hausaufgaben-Häkchen und Lernplan zwischen Windows und Android.',
    'Offline-Änderungen werden automatisch nachgeholt, sobald du wieder online bist.',
    'Neues Logo, 4-Tab-Navigation auf Android und aufgeräumter Lernplan.'
  ] },
  { v: '0.9.0', title: 'Lernplan', items: [
    'Neuer Lernplan-Tab mit Kalender: Lerntage festlegen und Prüfungen aus dem Register übernehmen.',
    'Automatische Verteilung der Lerneinheiten nach Priorität und Dringlichkeit.',
    'Fortschritt, Kalender-Overlay und Dashboard-Karte; Prüfungen und Einheiten löschbar.',
    'Wochenmuster, spontane Lerntage und freie Tage direkt im Kalender.'
  ] },
  { v: '0.7.2', title: 'Benachrichtigungen', items: [
    'Glocke oben zeigt neue Mitteilungen, Absenzen und Noten.',
    'Benachrichtigungs-Panel mit direkter Navigation zu den neuen Einträgen.',
    'System-Benachrichtigungen (Windows) und Changelog („Was ist neu“) hinzugefügt.'
  ] },
  { v: '0.7.1', title: 'Automatische Updates', items: ['Automatische Updates über GitHub Releases.'] },
  { v: '0.7.0', title: 'Updater & Tresor', items: ['Updater-Grundlage und Windows-Tresor für Logindaten.'] },
  { v: '0.6.0', title: 'Versionsanzeige', items: ['Versionsanzeige in den Optionen.'] }
];
function showChangelog() {
  const list = CHANGELOG.slice();
  const latest = list.shift();
  sheet(
    h('h2', {}, 'Was ist neu'),
    latest ? h('div', { className: 'cl-new' },
      h('div', { className: 'row' }, h('span', { className: 'pill p' }, 'Version ' + latest.v), h('span', { className: 'pill p' }, 'Aktuell')),
      latest.title ? h('h2', { style: 'margin:10px 0 2px' }, latest.title) : null,
      h('ul', { className: 'cl-list' }, (latest.items || []).map(i => h('li', {}, i)))
    ) : null,
    list.length ? h('div', { className: 'cl-old' },
      h('div', { className: 'row' }, h('h3', { style: 'margin:14px 0 6px' }, 'Ältere Versionen'), h('span', { className: 'mut' }, String(list.length))),
      ...list.map(c => h('details', { className: 'cl-ver' },
        h('summary', {}, h('b', {}, 'Version ' + c.v), c.title ? h('span', { className: 'mut' }, ' · ' + c.title) : null),
        h('ul', { className: 'cl-list' }, (c.items || []).map(i => h('li', {}, i)))
      ))
    ) : null
  );
}
async function maybeChangelog() {
  try {
    const v = await invoke('app_version');
    const base = String(v).split('-')[0];
    const last = ls('si.lastVersion', null);
    save('si.lastVersion', base);
    if (last && String(last).split('-')[0] !== base) setTimeout(showChangelog, 800);
  } catch { }
}

// ---------- Benachrichtigungen / Glocke ----------
const NEWS_KEY = 'si.news', SEEN_KEY = 'si.seen';
let news = ls(NEWS_KEY, []);
const kindIcon = k => k === 'msg' ? '✉' : k === 'abs' ? '⚑' : '★';
function bellRender() {
  const b = $('bell-badge'); if (!b) return;
  b.hidden = news.length === 0;
  b.textContent = news.length > 9 ? '9+' : String(news.length);
}
function markNewsRead() { news = []; save(NEWS_KEY, news); bellRender(); }
async function osNotify(list) {
  const N = window.__TAURI__?.notification; if (!N) return;
  try {
    let ok = await N.isPermissionGranted();
    if (!ok) ok = (await N.requestPermission()) === 'granted';
    if (!ok) return;
    await N.sendNotification({ title: 'StudyIt', body: list.slice(0, 3).map(x => x.label).join(' · ') });
  } catch { }
}
function pushNews(fresh) {
  if (!fresh.length) return;
  for (const f of fresh) f.at = Date.now();
  news.push(...fresh); save(NEWS_KEY, news); bellRender();
  toast(`${fresh.length} neue ${fresh.length === 1 ? 'Benachrichtigung' : 'Benachrichtigungen'}`);
  osNotify(fresh);
}
function ingest(kind, items, view) {
  if (!items) return;
  const seen = ls(SEEN_KEY, {});
  if (!seen[kind]) { seen[kind] = items.map(i => i.key); save(SEEN_KEY, seen); return; }
  const set = new Set(seen[kind]), fresh = [];
  for (const it of items) if (!set.has(it.key)) { set.add(it.key); fresh.push({ ...it, kind, view }); }
  seen[kind] = [...set]; save(SEEN_KEY, seen);
  pushNews(fresh);
}
const msgItem = m => ({ key: 'm' + m.id, label: txt(m.subject) || '(ohne Betreff)', sub: `${txt(m.fromName)} · ${String(m.timeSent || '').slice(0, 16)}` });
const absItem = x => ({ key: `a${x.startDate || ''}|${x.endDate || ''}|${x.startTime || ''}`, label: 'Neue Absenz', sub: `${txt(x.startDate)} – ${txt(x.endDate)}${x.reason ? ' · ' + txt(x.reason) : ''}` });
const gradeItem = (s, g) => ({ key: `g${s.id || txt(s.subject)}|${g.id || ''}|${g.date || ''}|${txt(g.grade)}|${txt(g.title)}`, label: `Neue Note: ${txt(g.grade)}`, sub: `${txt(s.subject)}${g.date ? ' · ' + String(g.date).slice(0, 10) : ''}${g.title ? ' · ' + txt(g.title) : ''}` });
function ingestData(data) {
  if (!data) return;
  if (Array.isArray(data.m)) ingest('msg', data.m.map(msgItem), 'msg');
  if (data.a) ingest('abs', [...(data.a.absences || []), ...(data.a.futureAbsences || [])].map(absItem), 'abs');
  if (data.g) { const list = []; for (const s of data.g.subjects || []) for (const g of s.grades || []) list.push(gradeItem(s, g)); ingest('grade', list, 'grades'); }
}
async function checkNews() {
  const [m, a, g] = await Promise.allSettled([api('messages'), api('absences'), api('grades')]);
  ingestData({
    m: m.status === 'fulfilled' ? m.value : null,
    a: a.status === 'fulfilled' ? a.value : null,
    g: g.status === 'fulfilled' ? g.value : null
  });
}
function openBell() {
  const items = news.slice().sort((x, y) => (y.at || 0) - (x.at || 0));
  markNewsRead();
  if (!items.length) return sheet(h('h2', {}, 'Benachrichtigungen'), h('p', { className: 'mut' }, 'Keine neuen Benachrichtigungen.'));
  sheet(h('h2', {}, 'Benachrichtigungen'),
    ...items.map(n => h('div', { className: 'item' },
      h('div', {}, h('b', {}, `${kindIcon(n.kind)} ${n.label}`), h('div', { className: 'mut' }, n.sub)),
      h('button', { className: 'btn tonal', onclick: () => { $('sheet').close(); go(n.view); } }, 'Öffnen'))));
}

function start() {
  $('login').hidden = true; $('shell').hidden = false;
  $('nav').replaceChildren(...NAV.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l))));
  go('home'); setupSync();
  maybeChangelog(); checkNews().catch(() => { });
  if (!updChecked) { updChecked = true; setTimeout(() => checkUpdate(false), 3000); }
}
function setupSync() {
  clearInterval(syncT); clearInterval(refT);
  if (S.sync) syncT = setInterval(() => { checkNews().catch(() => { }); }, S.sync * 60000);
  if (+S.refresh) refT = setInterval(() => { if (!document.hidden && !$('sheet').open && view !== 'set' && !$('shell').hidden) go(view); }, S.refresh * 60000);
}

// ---------- Router: Cache zuerst, dann parallel nachladen ----------
async function go(v) {
  const my = ++seq; view = v;
  [...$('nav').children].forEach(b => b.classList.toggle('on', b.id === 'n-' + v));
  const def = V[v], paint = n => { if (my === seq) $('main').replaceChildren(...n.filter(Boolean)); };
  const reqs = def.req ? def.req() : null;
  if (!reqs) return paint(def.render({}));
  const names = Object.keys(reqs), key = 'si.c.' + v + ':' + (def.key ? def.key() : ''), cached = ls(key, null);
  paint(cached ? def.render(cached) : [T(def.title), ...skel()]);
  status(def.msg, true);
  const res = await Promise.allSettled(names.map(n => api(...reqs[n])));
  if (my !== seq) return;
  const data = {}; let ok = 0, err = '';
  res.forEach((r, i) => { if (r.status === 'fulfilled') { data[names[i]] = r.value; ok++; } else { err = txt(r.reason); data[names[i]] = cached?.[names[i]]; } });
  if (!ok) {
    if (err.includes('UNAUTHORIZED') && !offlineMode) { $('shell').hidden = true; $('login').hidden = false; $('err').textContent = 'Sitzung abgelaufen – bitte neu anmelden'; return status('Abgemeldet'); }
    if (cached) return status('Offline – zeige Zwischenspeicher');
    if (offlineMode) err = 'Offline – dafür liegen noch keine gespeicherten Daten vor.';
    paint([T(def.title), h('div', { className: 'card err' }, err, h('div', {}, h('button', { className: 'btn', style: 'margin-top:10px', onclick: () => go(v) }, 'Erneut versuchen')))]); return status('Fehler');
  }
  ingestData(data);
  if (JSON.stringify(data) !== JSON.stringify(cached)) { save(key, data); paint(def.render(data)); }
  status('Fertig');
}

// ---------- Noten-Logik ----------
const gnum = g => { const s = String(g ?? '').trim().replace(',', '.'), m = s.match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) + (s.endsWith('+') ? +S.plus : 0) - (s.endsWith('-') ? +S.minus : 0) : null; };
function stats(gr) {
  let sum = 0, w = 0; const vals = [];
  for (const g of gr) { if (g.cancelled) continue; const v = gnum(g.grade); if (v === null) continue; const wt = +g.weight > 0 ? g.weight / 100 : 1; sum += v * wt; w += wt; vals.push(v); }
  return { sum, w, avg: w ? sum / w : null, vals };
}
const rnd = x => x == null ? '–' : S.round === 'half' ? (Math.round(x * 2) / 2).toFixed(1) : S.round === 'int' ? String(Math.round(x)) : x.toFixed(2);
const trend = st => { if (st.vals.length < 4) return ''; const l = st.vals.slice(-3).reduce((a, b) => a + b) / 3; return l > st.avg + .2 ? '▲' : l < st.avg - .2 ? '▼' : '►'; };
const fmtG = v => { const q = Math.round(v * 4), w = Math.floor(q / 4), f = q % 4; return f === 0 ? `${w}` : f === 1 ? `${w}+` : f === 2 ? `${w}½` : `${w + 1}-`; };
const q4 = x => Math.ceil(x * 4 - 1e-9) / 4;
function plan(st, T, wt) {
  const max = 10 + +S.plus;
  for (let n = 1; n <= 12; n++) { const need = (T * (st.w + n * wt) - st.sum) / (n * wt); if (need <= max + 1e-9) return { n, need }; }
  return null;
}

// ---------- Dashboard-/Aufgaben-Helfer ----------
const isExam = i => i.type !== 'homework' && /schularbeit|test|prüfung|arbeit|exam|verifica/i.test(`${txt(i.type)} ${txt(i.title)} ${txt(i.subtitle)}`);
const flat = days => (Array.isArray(days) ? days : []).flatMap(d => (d.items || []).map(i => ({ ...i, date: d.date, label: txt(i.label), title: txt(i.title), subtitle: txt(i.subtitle) })));
function bucket(date) {
  const t0 = new Date(); t0.setHours(0, 0, 0, 0); const d = dt(date); d.setHours(0, 0, 0, 0);
  const diff = Math.round((d - t0) / 864e5), end = Math.round((monday(t0).getTime() + 6 * 864e5 - t0) / 864e5);
  return diff < 0 ? 'past' : diff === 0 ? 'Heute' : diff === 1 ? 'Morgen' : diff <= end ? 'Diese Woche' : 'Später';
}
function hwRow(i, again) {
  const loc = ls('si.hw', {}), done = i.checkable ? !!i.checked : !!loc[i.id], cb = h('input', { type: 'checkbox', checked: done });
  const row = h('div', { className: 'item' + (done ? ' done' : '') }, h('div', {}, h('b', {}, i.label || i.title), h('div', { className: 'mut' }, i.subtitle)),
    h('div', { className: 'wrap' }, i.deleteable && h('button', { className: 'btn ghost', onclick: safe(async () => { await api('delete_reminder', { id: i.id }); again?.(); }) }, '🗑'), cb));
  cb.onchange = safe(async () => { if (i.checkable) await api('toggle_reminder', { id: i.id, value: cb.checked }); else { loc[i.id] = cb.checked; save('si.hw', loc); } row.classList.toggle('done', cb.checked); });
  return row;
}
const examRow = i => h('div', { className: 'item' }, h('div', {}, h('b', {}, i.label || i.title), h('div', { className: 'mut' }, i.subtitle)), h('span', { className: 'pill tc' }, '⚠ Test'));
const addReminder = (date, again) => {
  const f = h('form', {}, h('h2', {}, 'Erinnerung hinzufügen'), h('input', { name: 'text', placeholder: 'Text', required: true }), h('input', { name: 'date', type: 'date', value: date || iso(new Date()) }), h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Speichern'));
  f.onsubmit = safe(async e => { e.preventDefault(); await api('save_reminder', Object.fromEntries(new FormData(f))); $('sheet').close(); again(); });
  sheet(f);
};
function accountSecurityCard() {
  let user = 'angemeldet';
  try { user = window.studyitSync?.status?.().user || user; } catch { }
  const pw = h('input', { type: 'password', placeholder: 'Register-Passwort (leer = gespeichert)', autocomplete: 'current-password' });
  const msg = h('p', { className: 'err' });
  const box = h('div', { style: 'margin-top:8px' }, pw,
    h('button', {
      className: 'btn', style: 'width:100%;margin-top:8px',
      onclick: async () => {
        msg.textContent = '';
        try {
          const token = await window.studyitFirebase.getToken();
          if (!token) throw new Error('Bitte zuerst anmelden.');
          await invoke('set_account_password', {
            apiKey: window.STUDYIT_FIREBASE.apiKey,
            idToken: token,
            password: pw.value.trim() || null
          });
          toast('Account-Passwort übernommen');
        } catch (e) { msg.textContent = String(e.message || e); }
      }
    }, 'Als Account-Passwort übernehmen'));
  box.hidden = true;
  const chk = h('input', { type: 'checkbox', onchange: () => { box.hidden = !chk.checked; } });
  return h('div', { className: 'card' },
    h('h2', {}, 'Konto & Sicherheit'),
    h('p', { className: 'mut' }, 'Angemeldet als ' + user),
    h('label', { style: 'display:flex;gap:10px;align-items:flex-start;margin-top:6px;font-size:.9rem' },
      chk, h('span', {}, 'Register-Passwort als StudyIt-Passwort verwenden')),
    h('p', { className: 'mut', style: 'margin:6px 0 0' }, 'Deine Anmeldung bleibt auch nach Updates erhalten. Das Passwort wird nie im Klartext gespeichert.'),
    box, msg);
}

const V = {};

V.home = {
  title: 'Hallo', msg: 'Lade Dashboard, Kalender & Post …',
  req: () => ({ d: ['dashboard', { viewFuture: true }], c: ['calendar', { startDate: iso(monday(new Date())) }], m: ['messages'], a: ['absences'] }),
  render: D => {
    const items = flat(D.d).filter(i => i.homework || i.type === 'homework' || isExam(i)), today = iso(new Date());
    const groups = { 'Heute': [], 'Morgen': [], 'Diese Woche': [] }; for (const i of items) groups[bucket(i.date)]?.push(i);
    const exams = items.filter(isExam).map(i => ({ i, t: dt(i.deadline || i.date) })).filter(x => x.t > Date.now()).sort((a, b) => a.t - b.t).slice(0, 4);
    const lessons = parseLessons(D.c).filter(e => e.date === today).sort((a, b) => a.start - b.start);
    const unread = (Array.isArray(D.m) ? D.m : []).filter(m => !m.timeRead).length, ab = D.a?.statistics?.notJustified;
    return [T('Hallo 👋'), h('div', { className: 'bento' },
      h('div', { className: 'hero wide' }, h('div', { className: 'mut' }, 'Nächste Prüfungen'), exams.length ? exams.map(x => h('div', { className: 'item' }, h('div', {}, h('b', {}, x.i.label || x.i.title), h('div', { className: 'mut' }, x.i.subtitle)), h('span', { className: 'pill tc' }, fmtDay(x.t)))) : h('h1', { className: 'display' }, 'Keine Prüfungen in Sicht')),
      h('div', { className: 'card' }, h('h2', {}, 'Stundenplan heute'), lessons.length ? h('div', { className: 'wrap' }, lessons.map(l => h('span', { className: 'pill' + (l.type === 'exam' ? ' tc' : ' p') }, `${l.period} · ${l.code}${l.room ? ' · ' + l.room : ''}`))) : h('p', { className: 'mut' }, 'Keine Stunden')),
      ...Object.entries(groups).map(([name, list]) => h('div', { className: 'card' }, h('div', { className: 'row' }, h('h2', {}, name), name === 'Heute' && h('button', { className: 'btn tonal', onclick: () => addReminder(today, () => go('home')) }, '+')),
        list.length ? list.map(i => isExam(i) ? examRow(i) : hwRow(i, () => go('home'))) : h('p', { className: 'mut' }, 'Nichts eingetragen'))),
      h('div', { className: 'card' }, h('h2', {}, 'Status'), h('div', { className: 'wrap' }, h('button', { className: 'pill p', style: 'border:0;cursor:pointer', onclick: () => go('msg') }, `✉ ${unread} ungelesen`), h('button', { className: 'pill tc', style: 'border:0;cursor:pointer', onclick: () => go('abs') }, `⚑ ${ab ?? '–'} offene Absenzen`))))];
  }
};

// ---------- Noten ----------
function subjectCard(s) {
  const gr = [...(s.grades || [])].sort((x, y) => String(y.date).localeCompare(String(x.date))), st = stats(gr), bad = st.avg != null && st.avg < +S.red;
  const tIn = h('input', { type: 'number', step: '0.05', value: S.target }), wIn = h('input', { type: 'number', step: '5', min: 5, max: 300, value: S.wt }), out = h('div', { className: 'plan' });
  const calc = () => {
    S.target = tIn.value; S.wt = wIn.value; saveS();
    const t = parseFloat(tIn.value), wt = (parseFloat(wIn.value) || 100) / 100; if (!t) return out.textContent = '';
    const p = plan(st, t, wt), g = p && fmtG(q4(p.need));
    out.textContent = !p ? 'Mit 12 weiteren Noten nicht erreichbar.' : p.need <= 1 ? 'Ziel ist schon sicher erreicht.' : p.n === 1 ? `Nächste Note: mind. ${g}` : `Eine Note reicht nicht (max. ${fmtG(10 + +S.plus)}) – du brauchst ${p.n} Noten à mind. ${g}`;
  };
  tIn.oninput = wIn.oninput = calc; calc();
  const sim = h('input', { placeholder: 'z. B. 7+ oder 8,5' }), simW = h('input', { type: 'number', value: 100, step: '5' }), simOut = h('div', { className: 'plan' });
  const doSim = () => { const v = gnum(sim.value), wt = (parseFloat(simW.value) || 100) / 100; if (v == null) return simOut.textContent = ''; const na = (st.sum + v * wt) / (st.w + wt); simOut.textContent = `Neuer Schnitt: ${rnd(na)}${st.avg != null ? ` (${na - st.avg >= 0 ? '+' : ''}${(na - st.avg).toFixed(2)})` : ''}`; };
  sim.oninput = simW.oninput = doSim;
  const fl = (l, el) => h('label', { className: 'mut' }, l, el);
  return h('details', { className: 'card sub' },
    h('summary', {}, h('div', {}, h('h2', {}, txt(s.subject)), h('span', { className: 'mut' }, `${gr.filter(g => !g.cancelled).length} Noten ${trend(st)}`)), h('div', { className: 'gavg' + (bad ? ' bad' : '') }, rnd(st.avg))),
    h('div', { className: 'glist' }, gr.map(g => h('div', { className: 'grow' + (g.cancelled ? ' cancel' : '') }, h('span', {}, String(g.date || '').slice(0, 10)), h('span', { className: 'mut' }, txt(g.type)), h('span', { className: 'mut' }, (g.weight || 100) + ' %'), h('b', { className: 'gv' }, txt(g.grade))))),
    h('div', { className: 'plan-box' }, h('h2', {}, 'Was wäre wenn?'), h('div', { className: 'two' }, fl('Fiktive Note', sim), fl('Gewichtung %', simW)), simOut),
    h('div', { className: 'plan-box' }, h('h2', {}, 'Wunschnote'), h('div', { className: 'two' }, fl('Wunschschnitt', tIn), fl('Gewichtung %', wIn)), out));
}
V.grades = {
  title: 'Noten', msg: 'Lade Noten …', key: () => String(semester), req: () => ({ g: ['grades', semester ? { semester } : undefined] }),
  render: d => {
    const subs = (d.g?.subjects || []).map(s => ({ s, avg: stats(s.grades || []).avg })), avgs = subs.map(x => x.avg).filter(a => a != null);
    const total = avgs.length ? avgs.reduce((a, b) => a + b) / avgs.length : null;
    subs.sort((a, b) => gSort === 'alpha' ? txt(a.s.subject).localeCompare(txt(b.s.subject)) : (b.avg ?? -1) - (a.avg ?? -1));
    const seg = (items, cur, set) => h('div', { className: 'seg' }, items.map(([v, l]) => h('button', { className: cur === v ? 'on' : '', onclick: () => set(v) }, l)));
    return [T('Noten'), h('div', { className: 'card row' }, h('div', {}, h('h2', {}, 'Gesamtschnitt'), h('span', { className: 'mut' }, `Ø über ${avgs.length} Fächer`)), h('div', { className: 'gavg' + (total != null && total < +S.red ? ' bad' : '') }, rnd(total))),
      h('div', { className: 'row', style: 'margin-bottom:12px;flex-wrap:wrap;gap:8px' }, seg([['avg', 'Schnitt'], ['alpha', 'A–Z']], gSort, v => { gSort = v; go('grades'); }), seg([[null, 'Aktuell'], [1, '1. Halbjahr'], [2, '2. Halbjahr']], semester, v => { semester = v; go('grades'); })),
      ...subs.map(x => subjectCard(x.s))];
  }
};

// ---------- Kalender ----------
V.cal = {
  title: 'Kalender', msg: 'Lade Kalender …', key: () => iso(week), req: () => ({ c: ['calendar', { startDate: iso(week) }] }),
  render: D => {
    const events = parseLessons(D.c);
    const shift = n => () => { if (calMode === 'day') { const d = new Date(calDay + 'T12:00'); d.setDate(d.getDate() + n); calDay = iso(d); week = monday(d); } else week.setDate(week.getDate() + 7 * n); go('cal'); };
    const seg = (items, cur, set) => h('div', { className: 'seg' }, items.map(([v, l]) => h('button', { className: cur === v ? 'on' : '', onclick: () => set(v) }, l)));
    const bar = h('div', { className: 'row', style: 'margin-bottom:10px;flex-wrap:wrap;gap:8px' }, h('div', { className: 'wrap' }, h('button', { className: 'btn tonal', onclick: shift(-1) }, '‹'), h('button', { className: 'btn tonal', onclick: () => { week = monday(new Date()); calDay = iso(new Date()); go('cal'); } }, 'Heute'), h('button', { className: 'btn tonal', onclick: shift(1) }, '›')),
      seg([['week', 'Woche'], ['day', 'Tag']], calMode, v => { calMode = v; go('cal'); }));
    const filt = h('div', { style: 'margin-bottom:12px' }, seg([['all', 'Alle Stunden'], ['tests', 'Nur Tests'], ['hw', 'Mit Hausaufgaben']], calFilter, v => { calFilter = v; go('cal'); }));
    const onPick = e => sheet(h('h2', {}, e.title), h('p', { className: 'mut' }, `${e.date} · ${e.period}. Stunde · ${hm(e.start)}–${hm(e.end)}${e.kind ? ' · ' + e.kind : ''}`),
      h('div', { className: 'wrap' }, e.exams.length ? h('span', { className: 'pill tc' }, '⚠ Schularbeit / Test') : null, e.hw.length ? h('span', { className: 'pill p' }, '📝 Hausaufgabe') : null, e.sub ? h('span', { className: 'pill' }, '↔ Supplierung') : null),
      e.teacher && h('p', {}, '👤 ', e.teacher), e.room && h('p', {}, '🚪 ', e.room),
      e.contents.length ? h('div', { className: 'card tonal-c' }, h('h2', {}, 'Unterrichtsinhalt'), e.contents.map(c => h('div', { className: 'rich' }, c.label && h('div', { className: 'mut' }, c.label), richText(c.raw)))) : null,
      [...e.exams, ...e.hw].length ? h('div', { className: 'card tonal-c' }, h('h2', {}, 'Einträge'), [...e.exams, ...e.hw].map(x => h('div', { className: 'rich' }, h('div', { className: 'mut' }, `${txt(x.typeName) || (isHw(x) ? 'Hausaufgabe' : 'Test')}${x.deadline ? ' · bis ' + txt(x.deadline) : ''}`), richText(x.name)))) : null,
      e.note ? h('div', { className: 'card tonal-c' }, h('h2', {}, 'Notiz'), h('div', { className: 'rich' }, richText(e.note))) : null);
    return [T('Kalender'), bar, filt, renderCalendar({ week, events, mode: calMode, day: calDay, filter: calFilter, onPick })];
  }
};

// ---------- Hausaufgaben ----------
V.hw = {
  title: 'Aufgaben', msg: 'Lade Hausaufgaben …', key: () => String(hwFuture), req: () => ({ d: ['dashboard', { viewFuture: hwFuture }] }),
  render: D => {
    const seg = h('div', { className: 'seg' }, [[true, 'Zukunft'], [false, 'Vergangenheit']].map(([v, l]) => h('button', { className: hwFuture === v ? 'on' : '', onclick: () => { hwFuture = v; go('hw'); } }, l)));
    const out = [T('Aufgaben'), h('div', { className: 'row', style: 'margin-bottom:12px' }, seg, h('button', { className: 'btn', onclick: () => addReminder(null, () => go('hw')) }, '+ Erinnerung'))];
    for (const d of Array.isArray(D.d) ? D.d : []) {
      if (!d.items?.length) continue;
      const its = flat([d]).filter(i => i.homework || i.type === 'homework');
      out.push(h('div', { className: 'card' }, h('div', { className: 'row' }, h('h2', {}, txt(d.date)), h('button', { className: 'btn tonal', onclick: () => addReminder(d.date, () => go('hw')) }, '+')), its.length ? its.map(i => hwRow(i, () => go('hw'))) : h('p', { className: 'mut' }, 'Keine Hausaufgaben')));
    }
    return out;
  }
};

// ---------- Mitteilungen ----------
V.msg = {
  title: 'Post', msg: 'Lade Mitteilungen …', req: () => ({ m: ['messages'] }),
  render: D => {
    const msgs = (Array.isArray(D.m) ? D.m : []).map(m => ({ m, s: `${txt(m.subject)} ${txt(m.fromName)} ${plainPreview(m.text, 2000)}`.toLowerCase(), att: (m.attachments || m.submissions || []).length > 0 }));
    const md = h('div', { className: 'md' + (selMsg != null ? ' open' : '') }), list = h('div', { id: 'list', className: 'card' }), detail = h('div', { id: 'detail', className: 'card' });
    const unread = msgs.filter(x => !x.m.timeRead).length; setTimeout(() => { $('n-msg')?.querySelector('.badge')?.remove(); if (unread) $('n-msg')?.append(h('span', { className: 'badge' }, unread)); });
    const open = safe(async m => {
      selMsg = m.id; md.classList.add('open');
      if (!m.timeRead) { m.timeRead = 'x'; await api('mark_message_read', { messageId: m.id }); }
      const arch = m.label_archived || m.archived || m.rarchived;
      const replyModal = () => { const ta = h('textarea', { rows: 5, placeholder: 'Antwort …' }); sheet(h('h2', {}, 'Antworten'), ta, h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: safe(async () => { await api('reply_message', { messageId: m.id, response: { response: ta.value } }); $('sheet').close(); toast('Gesendet'); }) }, 'Senden')); };
      detail.replaceChildren(h('button', { className: 'btn ghost back', onclick: () => { selMsg = null; md.classList.remove('open'); } }, '‹ Zurück'), h('h2', {}, txt(m.subject) || '(ohne Betreff)'), h('p', { className: 'mut' }, `${txt(m.fromName)} · ${String(m.timeSent || '').slice(0, 16)}`),
        h('div', { className: 'rich' }, richText(m.text)),
        h('div', { className: 'wrap' }, (m.attachments || m.submissions || []).map(s => { const nm = txt(s.originalName) || txt(s.name) || txt(s.fileName) || txt(s.filename) || 'anhang'; return h('button', { className: 'pill', style: 'border:0;cursor:pointer', onclick: safe(async () => { status('Lade Anhang …', true); const p = await invoke('download_attachment', { messageId: m.id, submissionId: s.id, name: nm }); toast('Gespeichert: ' + p); status('Fertig'); }) }, '📎 ' + nm); })),
        h('div', { className: 'wrap', style: 'margin-top:10px' }, m.showReply && h('button', { className: 'btn', onclick: replyModal }, 'Antworten'),
          m.archiveMessageEnabled ? h('button', { className: 'btn tonal', onclick: safe(async () => { await api('archive_message', { messageId: m.id, archiveType: arch ? 2 : 1 }); selMsg = null; go('msg'); }) }, arch ? 'Zurückholen' : 'Archivieren') : null));
    });
    const fill = () => {
      const q = msgQ.trim().toLowerCase(), rows = msgs.filter(x => (!q || x.s.includes(q)) && (msgF === 'all' || (msgF === 'unread' && !x.m.timeRead) || (msgF === 'att' && x.att)));
      list.replaceChildren(...(rows.length ? rows.map(({ m }) => h('div', { className: 'item' + (m.timeRead ? '' : ' unread'), style: 'cursor:pointer', onclick: e => { e.currentTarget.classList.remove('unread'); open(m); } },
        h('div', {}, h('b', {}, txt(m.subject) || '(ohne Betreff)'), h('div', { className: 'mut' }, txt(m.fromName)), h('div', { className: 'mut' }, plainPreview(m.text, 70))))) : [h('p', { className: 'mut' }, 'Keine Treffer')]));
    };
    const search = h('input', { type: 'search', placeholder: 'Suchen …', value: msgQ, oninput: e => { msgQ = e.target.value; fill(); } });
    const segF = h('div', { className: 'seg' }, [['all', 'Alle'], ['unread', 'Ungelesen'], ['att', 'Mit Anhang']].map(([v, l]) => h('button', { className: msgF === v ? 'on' : '', onclick: e => { msgF = v; [...segF.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); fill(); } }, l)));
    fill(); detail.append(h('p', { className: 'mut' }, 'Nachricht auswählen'));
    const cur = msgs.find(x => x.m.id === selMsg); if (cur) open(cur.m);
    md.append(list, detail); return [T('Post'), h('div', { style: 'margin-bottom:12px' }, search, segF), md];
  }
};

// ---------- Absenzen ----------
V.abs = {
  title: 'Absenzen', msg: 'Lade Absenzen …', req: () => ({ a: ['absences'] }),
  render: D => {
    const a = D.a || {}, s = a.statistics || {}, can = !!a.canEdit; let f = null;
    if (can) {
      f = h('form', { className: 'card' }, h('h2', {}, 'Zukünftige Absenz melden'), h('input', { name: 'startDate', type: 'date', required: true }), h('input', { name: 'endDate', type: 'date', required: true }), h('input', { name: 'startTime', type: 'number', min: 1, value: 1 }), h('input', { name: 'reason', placeholder: 'Grund' }), h('button', { className: 'btn' }, 'Melden'));
      f.onsubmit = safe(async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); d.startTime = +d.startTime; await api('absence_future', d); go('abs'); });
    }
    return [T('Absenzen'), h('div', { className: 'wrap', style: 'margin-bottom:14px' }, h('span', { className: 'pill' }, `Gesamt ${s.counter ?? '–'}`), h('span', { className: 'pill' }, `Verspätungen ${s.delayed ?? '–'}`), h('span', { className: 'pill p' }, `entschuldigt ${s.justified ?? '–'}`), h('span', { className: 'pill tc' }, `offen ${s.notJustified ?? '–'}`), h('span', { className: 'pill' }, `${s.percentage ?? '–'} %`)), f,
      (a.futureAbsences || []).length ? h('div', { className: 'card' }, h('h2', {}, 'Geplant'), a.futureAbsences.map(x => h('div', { className: 'item' }, h('span', {}, `${txt(x.startDate)} – ${txt(x.endDate)} ${txt(x.note)}`), can && h('button', { className: 'btn ghost', onclick: safe(async () => { await api('remove_absence_future', { futureAbsence: x }); go('abs'); }) }, 'Zurücknehmen')))) : null,
      h('div', { className: 'card' }, h('h2', {}, 'Fehlzeiten'), (a.absences || []).length ? a.absences.map(g => h('div', { className: 'item' }, h('div', {}, h('b', {}, txt(g.startDate) || txt(g.date)), h('div', { className: 'mut' }, txt(g.reason) || 'nicht entschuldigt')),
        !g.reason && can && h('button', { className: 'btn tonal', onclick: safe(async () => { const r = prompt('Begründung:'); if (!r) return; await api('absence_reason', { absenceGroup: { ...g, reason: r } }); go('abs'); }) }, 'Begründen'))) : h('p', { className: 'mut' }, 'Keine Fehlzeiten'))];
  }
};

// ---------- Einstellungen ----------
V.set = {
  title: 'Optionen', render: () => {
    const field = (l, el) => h('label', { className: 'mut', style: 'display:block;margin-top:8px' }, l, el), num = (k, st) => h('input', { type: 'number', step: st, value: S[k], oninput: e => { S[k] = e.target.value; saveS(); } });
    const sel = (k, opts) => h('select', { onchange: e => { S[k] = +e.target.value; saveS(); setupSync(); } }, opts.map(([v, l]) => h('option', { value: v, selected: S[k] === v }, l)));
    const fSub = h('input', { placeholder: 'Fach (z. B. Wirtschaft)' }), fCode = h('input', { placeholder: 'Kürzel', maxLength: 6 });
    const verEl = h('span', { className: 'mut' }, 'Version …');
    invoke('app_version').then(v => { const base = String(v).split('-')[0]; verEl.textContent = 'Version ' + (String(v).includes('-') ? base + ' · Nightly' : v); }).catch(() => { verEl.textContent = 'Version unbekannt'; });
    const android = /Android/i.test(navigator.userAgent);
    return [T('Optionen'),
      h('div', { className: 'card' }, h('h2', {}, 'Design'), h('div', { className: 'wrap' }, Object.entries(THEMES).map(([k, [n, c]]) => h('button', { className: 'sw' + (S.theme === k ? ' on' : ''), title: n, style: `background:${c}`, onclick: () => { S.theme = k; saveS(); go('set'); } }))), h('div', { className: 'row', style: 'margin-top:12px' }, h('span', {}, 'Dunkler Modus'), h('input', { type: 'checkbox', checked: S.mode === 'dark', onchange: e => { S.mode = e.target.checked ? 'dark' : 'light'; saveS(); } }))),
      h('div', { className: 'card' }, h('h2', {}, 'Noten'), field('Rot-Grenze (Schnitt darunter = rot)', num('red', '0.05')), field('Plus-Wert (+)', num('plus', '0.05')), field('Minus-Wert (−)', num('minus', '0.05')), field('Rundung', h('select', { onchange: e => { S.round = e.target.value; saveS(); } }, [['none', 'keine'], ['half', 'auf 0,5'], ['int', 'ganze Note']].map(([v, l]) => h('option', { value: v, selected: S.round === v }, l))))),
      h('div', { className: 'card' }, h('h2', {}, 'Fach-Kürzel'), h('p', { className: 'mut' }, 'Eigene Kürzel überschreiben die automatischen.'),
        Object.entries(S.abbr || {}).map(([k, v]) => h('div', { className: 'item' }, h('span', {}, `${k} → ${v}`), h('button', { className: 'btn ghost', onclick: () => { delete S.abbr[k]; saveS(); go('set'); } }, '✕'))),
        fSub, fCode, h('button', { className: 'btn tonal', style: 'margin-top:8px', onclick: () => { const k = fSub.value.trim().toLowerCase(), c = fCode.value.trim().toUpperCase(); if (!k || !c) return; (S.abbr ||= {})[k] = c; saveS(); go('set'); } }, 'Kürzel speichern')),
      h('div', { className: 'card' }, h('h2', {}, 'Account & Sync'), h('p', { className: 'mut' }, `Schule: ${S.school}.digitalesregister.it`),
        field('Auto-Aktualisierung der Ansicht', sel('refresh', [[0, 'Aus'], [5, 'alle 5 Min'], [15, 'alle 15 Min'], [30, 'alle 30 Min']])), field('Benachrichtigungen prüfen', sel('sync', [[0, 'Aus'], [5, 'alle 5 Min'], [15, 'alle 15 Min'], [30, 'alle 30 Min']])),
        h('button', { className: 'btn tonal', style: 'margin-top:12px;width:100%', onclick: async () => { await invoke('logout'); $('shell').hidden = true; $('login').hidden = false; } }, android ? 'Abmelden' : 'Abmelden & gespeicherte Logindaten löschen'),
        h('p', { className: 'mut' }, android ? 'Gespeicherte Logindaten werden auf diesem Gerät nicht im Systemtresor abgelegt.' : 'Gespeicherte Logindaten liegen verschlüsselt im Windows-Tresor; das Passwort sieht nur das Rust-Backend.'),
        h('button', { className: 'btn ghost', style: 'margin-top:8px;width:100%', onclick: () => { Object.keys(localStorage).filter(k => k.startsWith('si.c.')).forEach(k => localStorage.removeItem(k)); toast('Zwischenspeicher geleert'); } }, 'Zwischenspeicher leeren')),
      accountSecurityCard(),
      h('div', { className: 'card' }, h('h2', {}, 'Gefahrenzone'), h('button', { className: 'btn danger', style: 'width:100%', onclick: () => sheet(h('h2', {}, 'Alles löschen?'), h('p', {}, 'Löscht Login, Zwischenspeicher, Einstellungen und alle lokalen App-Daten unwiderruflich.'), h('button', { className: 'btn danger', style: 'width:100%', onclick: wipeAll }, 'Ja, alles löschen')) }, 'Alles von der App löschen')),
      h('div', { className: 'card' },
        h('h2', {}, 'Updates'),
        h('div', { className: 'item' }, h('span', {}, 'StudyIt'), verEl),
        h('div', { className: 'upd-choice' + ((S.channel || 'stable') !== 'nightly' ? ' on' : ''), onclick: () => setChannel('stable') },
          h('div', { className: 'upd-main' },
            h('div', { className: 'upd-title' }, h('b', {}, 'Stable'), h('span', { className: 'pill p' }, 'Empfohlen')),
            h('div', { className: 'mut' }, 'Getestete Version – sicher für den Alltag.')),
          h('span', { className: 'upd-mark' }, (S.channel || 'stable') !== 'nightly' ? '●' : '')),
        h('div', { className: 'upd-choice' + (S.channel === 'nightly' ? ' on' : ''), onclick: () => setChannel('nightly') },
          h('div', { className: 'upd-main' },
            h('div', { className: 'upd-title' }, h('b', {}, 'Nightly'), h('span', { className: 'pill tc' }, 'Beta')),
            h('div', { className: 'mut' }, 'Tägliche Builds – neueste Funktionen, kann instabil sein.')),
          h('span', { className: 'upd-mark' }, S.channel === 'nightly' ? '●' : '')),
        h('button', { className: 'btn', style: 'width:100%;margin-top:10px', onclick: () => checkUpdate(true) }, 'Nach Updates suchen'))];
  }
};
async function wipeAll() {
  try { await invoke('wipe'); } catch { }
  try { localStorage.clear(); sessionStorage.clear(); } catch { }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { }
  try { for (const d of (await indexedDB.databases?.()) || []) indexedDB.deleteDatabase(d.name); } catch { }
  location.reload();
}
$('login').hidden = false;
$('btn-bell').onclick = openBell;
$('btn-changelog').onclick = showChangelog;
$('btn-changelog').prepend(picon('news', 20));
$('btn-bell').prepend(picon('bell', 20));
bellRender();
(async () => {
  try {
    if (await invoke('vault_available')) $('remwrap').hidden = false;
    if (await invoke('whoami')) return start();
    if (await invoke('has_saved')) { status('Melde an …', true); await invoke('auto_login'); status('Angemeldet'); start(); }
  } catch (e) {
    if (hasCache() && (!navigator.onLine || /error sending request|dns|connect|timed out|network/i.test(txt(e)))) { offlineMode = true; status('Offline – zeige Zwischenspeicher'); return start(); }
    status('Auto-Login fehlgeschlagen'); $('err').textContent = txt(e);
  }
})();
