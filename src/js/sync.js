// Cloud-Sync über Firebase (Anmeldung + Firestore mit Offline-Speicher) + Offline-Anzeige. Hängt sich in app.js/lernplan.js ein.
// Synchronisiert nur eigene Daten (Einstellungen, Hausaufgaben-Häkchen, Lernplan) – NIE Register-Zugangsdaten, Session oder Register-Daten.
// Jeder Nutzer sieht nur seine eigenen Daten (users/{uid}/rec, per Firestore-Regeln). Änderungen offline landen in der Firestore-Warteschlange
// und gehen raus, sobald wieder Internet da ist; bei Konflikten gewinnt die spätere Änderung (ts), durchgesetzt von den Regeln.
(() => {
  const CKEY = 'si.sync', FB = window.studyitFirebase, CFG = window.STUDYIT_FIREBASE || {};
  const st = Object.assign({ dev: '', uid: '', last: 0, db: { recs: {}, hlc: 0 } }, ls(CKEY, {}));
  st.db = st.db || { recs: {}, hlc: 0 };
  const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (!st.dev) st.dev = rnd(6);
  const persist = () => save(CKEY, st);
  const configured = !!(FB && CFG.apiKey && !/^DEIN_/.test(CFG.apiKey));
  const devNum = parseInt(st.dev.slice(0, 3), 16) % 1000;
  const tick = () => (st.db.hlc = Math.max(st.db.hlc + 1, Date.now() * 1000 + devNum));      // eindeutig pro Gerät, nur steigend
  let user = null, unsub = null, state = 'idle', lastErr = '', writes = 0;
  const h32 = s => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(36); };
  const isCardId = id => id[1] === '/' && (id[0] === 'c' || id[0] === 'd');       // Karten/Stapel: Inhalt liegt in IndexedDB, hier nur Prüfsumme
  const CARDS = () => (window.studyitCards && window.studyitCards.ready ? window.studyitCards : null);
  let cardsRev = -1;
  const docId = id => 'r' + btoa(unescape(encodeURIComponent(id))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // ---------- Lokale Daten <-> Datensätze ----------
  const S_KEYS = ['theme', 'mode', 'target', 'wt', 'red', 'round', 'plus', 'minus'];
  const LPo = () => window.studyitPlan && window.studyitPlan.LP;
  function flatten() {
    const P = LPo(); if (!P || typeof S === 'undefined') return null;      // Lernplan noch nicht geladen -> nichts als "gelöscht" melden
    const f = {};
    for (const k of S_KEYS) f['s/' + k] = S[k];
    for (const [n, c] of Object.entries(S.abbr || {})) f['s/abbr/' + n] = c;
    for (const [id, d] of Object.entries(ls('si.hw', {}))) f['hw/' + id] = !!d;
    for (const [d, w] of Object.entries(P.week)) f['lp/week/' + d] = { from: w.from, to: w.to };
    for (const x of P.extra) f['lp/extra/' + x.date] = { from: x.from, to: x.to, off: !!x.off };
    for (const m of P.manual) f['lp/manual/' + m.id] = { subject: m.subject, title: m.title, date: m.date };
    for (const [k, c] of Object.entries(P.cfg)) f['lp/cfg/' + k] = c;
    for (const l of P.log) f['lp/log/' + l.ex + '~' + l.date + '~' + l.time] = { min: l.min };
    f['lp/unit'] = P.unit; f['lp/last'] = P.last;
    return f;
  }
  const T5 = /^\d\d:\d\d$/, isWin = v => v && T5.test(v.from) && T5.test(v.to);
  const valid = (id, v) => {                                               // Plausibilitätsprüfung (Schutz vor kaputten Daten)
    if (isCardId(id)) return !!(window.studyitCards && window.studyitCards.validate(id, v));
    const [a, b] = id.split('/');
    if (a === 's') return b === 'abbr' ? typeof v === 'string' && v.length <= 8 : b === 'theme' ? !!THEMES[v] : b === 'mode' ? v === 'dark' || v === 'light' : b === 'round' ? ['none', 'half', 'int'].includes(v) : (typeof v === 'number' || typeof v === 'string') && String(v).length <= 12;
    if (a === 'hw') return typeof v === 'boolean';
    if (b === 'week') return isWin(v);
    if (b === 'extra') return isWin(v) && /^\d{4}-\d\d-\d\d$/.test(id.split('/')[2]);
    if (b === 'manual') return v && typeof v.subject === 'string' && typeof v.title === 'string' && /^\d{4}-\d\d-\d\d$/.test(v.date) && v.subject.length < 100 && v.title.length < 200;
    if (b === 'cfg') return v && Number.isInteger(v.prio) && v.prio >= 0 && v.prio <= 3 && Number.isInteger(v.units) && v.units >= 1 && v.units <= 30;
    if (b === 'log') return v && Number.isFinite(v.min);
    if (b === 'unit') return [30, 45, 60].includes(v);
    if (b === 'last') return isWin(v);
    return false;
  };
  function applyOne(id, v, del) {                                          // Rückgabe: geänderter Bereich oder null
    const p = id.split('/'), rest = p.slice(2).join('/');
    if (!del && !valid(id, v)) return null;
    if (isCardId(id)) return window.studyitCards ? window.studyitCards.applyRemote(id, v, del) : null;
    if (p[0] === 's') { if (p[1] === 'abbr') { S.abbr ||= {}; if (del) delete S.abbr[rest]; else S.abbr[rest] = v; } else if (!del && S_KEYS.includes(p[1])) S[p[1]] = v; else return null; return 's'; }
    if (p[0] === 'hw') { const loc = ls('si.hw', {}), k = p.slice(1).join('/'); if (del) delete loc[k]; else loc[k] = v; save('si.hw', loc); return 'hw'; }
    const P = LPo(); if (!P || p[0] !== 'lp') return null;
    switch (p[1]) {
      case 'week': if (del) delete P.week[rest]; else P.week[rest] = v; break;
      case 'extra': P.extra = P.extra.filter(x => x.date !== rest); if (!del) P.extra.push({ date: rest, ...v }); P.extra.sort((x, y) => x.date.localeCompare(y.date)); break;
      case 'manual': { const n = Number(rest) || rest; P.manual = P.manual.filter(m => String(m.id) !== rest); if (!del) P.manual.push({ id: n, ...v }); break; }
      case 'cfg': if (del) delete P.cfg[rest]; else P.cfg[rest] = v; break;
      case 'log': { const [ex, date, time] = rest.split('~'); P.log = P.log.filter(l => !(l.ex === ex && l.date === date && String(l.time) === time)); if (!del) P.log.push({ ex, date, time: +time, min: v.min });
        const pl = ls('si.lp.plan', { items: [], codes: {} }); pl.items = pl.items.filter(i => !(i.key === ex && i.date === date && String(i.start) === time)); save('si.lp.plan', pl); break; }
      case 'unit': P.unit = v; break;
      case 'last': P.last = v; break;
      default: return null;
    }
    return 'lp';
  }

  // ---------- Änderungen erkennen / hochladen / empfangen ----------
  function detect() {
    if (!user) return false;
    const f = flatten(); if (!f) return false;
    const recs = st.db.recs; let ch = false;
    for (const [id, v] of Object.entries(f)) { const r = recs[id]; if (!r || r.del || JSON.stringify(r.v) !== JSON.stringify(v)) { recs[id] = { v, ts: tick(), dev: st.dev, dirty: true }; ch = true; } }
    for (const [id, r] of Object.entries(recs)) if (!isCardId(id) && !(id in f) && !r.del) { recs[id] = { v: null, del: true, ts: tick(), dev: st.dev, dirty: true }; ch = true; }
    const C = CARDS();
    if (C && C.rev !== cardsRev) {                                          // Karten nur prüfen, wenn sich etwas geändert hat
      cardsRev = C.rev; const fc = C.flatten();
      for (const [id, v] of Object.entries(fc)) { const hh = h32(JSON.stringify(v)), r = recs[id]; if (!r || r.del || r.h !== hh) { recs[id] = { h: hh, ts: tick(), dev: st.dev, dirty: true }; ch = true; } }
      for (const [id, r] of Object.entries(recs)) if (isCardId(id) && !(id in fc) && !r.del) { recs[id] = { h: '', del: true, ts: tick(), dev: st.dev, dirty: true }; ch = true; }
    }
    if (ch) persist();
    return ch;
  }
  function pushDirty() {
    if (!user) return;
    let sent = 0;
    for (const [id, r] of Object.entries(st.db.recs)) {
      if (!r.dirty) continue;
      delete r.dirty; sent++;
      let val = r.v ?? null, del = !!r.del;
      if (isCardId(id) && !del) { const C = window.studyitCards; val = C ? C.value(id) : null; if (val === null) del = true; }
                                                   // Firestore hält die Warteschlange dauerhaft (auch offline / nach Neustart)
      FB.write(user.uid, docId(id), { id, v: JSON.stringify(val ?? null), del, ts: r.ts, dev: r.dev || st.dev })
        .catch(e => { if (e && e.code !== 'permission-denied') { lastErr = String(e.code || e.message || e); setState('error', lastErr); } });   // permission-denied = Server hat Neueres -> kommt per Listener
    }
    if (!sent) return;
    persist(); writes++; const my = writes; setState('pending');
    FB.flushed().then(() => { if (my === writes) { st.last = Date.now(); persist(); setState('ok'); } }).catch(() => { });
  }
  function ingest(c, kinds) {
    const d = c.data; if (!d || typeof d.id !== 'string' || !Number.isFinite(d.ts) || typeof d.v !== 'string' || c.id !== docId(d.id)) return;
    st.db.hlc = Math.max(st.db.hlc, d.ts);
    const loc = st.db.recs[d.id];
    if (loc && !(d.ts > loc.ts)) return;                                   // lokal gleich oder neuer
    let v = null; try { v = JSON.parse(d.v); } catch { return; }
    let k = null; try { k = applyOne(d.id, v, !!d.del); } catch { }
    if (k === null && !d.del) return;
    if (k) kinds.add(k);
    if (isCardId(d.id)) { const C = window.studyitCards, cur = d.del || !C ? null : C.value(d.id); st.db.recs[d.id] = { h: cur ? h32(JSON.stringify(cur)) : '', del: !!d.del, ts: d.ts, dev: d.dev || '' }; }
    else st.db.recs[d.id] = { v: d.del ? null : v, del: !!d.del, ts: d.ts, dev: d.dev || '' };
  }
  function onSnap(changes, meta) {
    const kinds = new Set();
    for (const c of changes) if (!c.pending) ingest(c, kinds);             // eigene, noch nicht bestätigte Schreibvorgänge überspringen
    persist();
    if (!meta.fromCache) { st.last = Date.now(); persist(); if (state !== 'pending') setState('ok'); } else if (!navigator.onLine) setState('offline');
    refreshUI(kinds);
  }

  // ---------- Anzeige / Zustand ----------
  const relevant = new Set(['plan', 'hw', 'home', 'set', 'grades', 'cal', 'abs', 'msg', 'cards']);
  const typing = () => { const a = document.activeElement; return a && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName); };
  function refreshUI(kinds) {
    if (!kinds.size) return;
    if (kinds.has('s') && typeof applyTheme === 'function') applyTheme();
    if (kinds.has('s')) save('si.settings', S);
    if (kinds.has('lp')) save('si.lp', LPo());
    if (relevant.has(view) && !typing() && !$('sheet').open && !(view === 'cards' && window.studyitCards && window.studyitCards.busy())) go(view);
  }
  function setState(s, e) {
    state = s; lastErr = e || '';
    const n = $('net'); if (n) n.classList.toggle('show', !navigator.onLine);
    if (view === 'set' && !typing() && !$('sheet').open) go('set');
  }

  // ---------- Anmeldung ----------
  function onUser(u) {
    if (unsub) { unsub(); unsub = null; }
    user = u;
    if (!u) { setState('idle'); return; }
    if (st.uid !== u.uid) {                                                // anderes Konto auf diesem Gerät: frisch aufsetzen, Cloud gewinnt bei Konflikten
      st.uid = u.uid; st.db = { recs: {}, hlc: 0 }; cardsRev = -1; persist();
      const seed = () => {                                                 // lokale Daten einspielen (älter als alles in der Cloud -> Cloud gewinnt)
        if (!user || user.uid !== st.uid) return;
        const f = flatten() || {}, C = CARDS(), fc = C ? C.flatten() : {};
        for (const [id, v] of Object.entries(f)) if (!st.db.recs[id]) st.db.recs[id] = { v, ts: 1, dev: st.dev, dirty: true };
        for (const [id, v] of Object.entries(fc)) if (!st.db.recs[id]) st.db.recs[id] = { h: h32(JSON.stringify(v)), ts: 1, dev: st.dev, dirty: true };
        cardsRev = C ? C.rev : -1; persist(); pushDirty();
      };
      if (window.studyitCards && !window.studyitCards.ready) window.studyitCards.whenReady().then(seed); else seed();
    }
    setState('syncing');
    unsub = FB.listen(u.uid, onSnap, e => setState('error', String((e && (e.code || e.message)) || e)));
    pushDirty();
  }
  const MSG = {
    'auth/invalid-credential': 'E-Mail oder Passwort falsch', 'auth/wrong-password': 'E-Mail oder Passwort falsch', 'auth/user-not-found': 'E-Mail oder Passwort falsch',
    'auth/invalid-email': 'Ungültige E-Mail-Adresse', 'auth/email-already-in-use': 'Diese E-Mail ist schon registriert – melde dich an', 'auth/weak-password': 'Das Passwort ist zu schwach (mind. 8 Zeichen)',
    'auth/network-request-failed': 'Keine Verbindung – bist du offline?', 'auth/too-many-requests': 'Zu viele Versuche – bitte kurz warten', 'auth/missing-password': 'Bitte Passwort eingeben', 'auth/user-disabled': 'Dieses Konto ist gesperrt',
    'auth/requires-recent-login': 'Bitte Passwort erneut eingeben', 'auth/operation-not-allowed': 'E-Mail-Anmeldung ist im Firebase-Projekt nicht aktiviert'
  };
  const nice = e => MSG[e && e.code] || String((e && (e.message || e.code)) || e);
  async function signUp(email, pw, pw2) {
    if (pw.length < 8) throw new Error('Das Passwort ist zu kurz (mind. 8 Zeichen)');
    if (pw !== pw2) throw new Error('Die Passwörter stimmen nicht überein');
    try { await FB.signUp(email.trim(), pw); } catch (e) { throw new Error(nice(e)); }
  }
  async function signIn(email, pw) { try { await FB.signIn(email.trim(), pw); } catch (e) { throw new Error(nice(e)); } }
  async function signOutNow() { await FB.signOut(); st.uid = ''; st.db = { recs: {}, hlc: 0 }; persist(); }
  async function deleteAll(pw) {
    try { await FB.wipe(user.uid); await FB.deleteAccount(pw); } catch (e) { throw new Error(nice(e)); }
    st.uid = ''; st.db = { recs: {}, hlc: 0 }; persist();
  }

  // ---------- Einstellungen: Karte "Cloud-Sync" ----------
  const when = t => t ? new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';
  function card() {
    if (!configured) return h('div', { className: 'card' }, h('h2', {}, 'Cloud-Sync'), h('p', { className: 'mut' }, 'Noch nicht eingerichtet: Trage einmal die Firebase-Daten in src/firebase-config.js ein (siehe firebase/README.md). Danach melden sich alle Nutzer einfach mit E-Mail und Passwort an.'));
    if (user) {
      const txtS = state === 'syncing' ? 'Synchronisiere …' : state === 'pending' ? 'Änderungen warten auf Verbindung' : state === 'offline' || !navigator.onLine ? 'Offline – Änderungen werden nachgeholt' : state === 'error' ? '⚠ ' + lastErr : `Zuletzt synchronisiert: ${when(st.last)}`;
      return h('div', { className: 'card' }, h('h2', {}, 'Cloud-Sync'), h('p', { className: 'mut' }, 'Angemeldet als ' + user.email),
        h('div', { className: 'item' }, h('span', {}, txtS), state === 'pending' ? h('span', { className: 'pill tc' }, 'offen') : h('span', { className: 'pill p' }, '✓')),
        h('button', { className: 'btn tonal', style: 'width:100%;margin-top:10px', onclick: () => { detect(); pushDirty(); toast('Synchronisiere …'); } }, 'Jetzt synchronisieren'),
        h('button', { className: 'btn ghost', style: 'width:100%;margin-top:8px', onclick: safe(async () => { await signOutNow(); toast('Abgemeldet'); go('set'); }) }, 'Abmelden'),
        h('button', { className: 'btn danger', style: 'width:100%;margin-top:8px', onclick: () => { const pw = h('input', { type: 'password', placeholder: 'Passwort zur Bestätigung', autocomplete: 'current-password' }), err = h('p', { className: 'err' });
          sheet(h('h2', {}, 'Konto & Cloud-Daten löschen?'), h('p', {}, 'Löscht dein Cloud-Konto und alle synchronisierten Daten. Die Daten auf deinen Geräten bleiben erhalten.'), pw, err,
            h('button', { className: 'btn danger', style: 'width:100%;margin-top:8px', onclick: async () => { try { await deleteAll(pw.value); $('sheet').close(); toast('Konto gelöscht'); go('set'); } catch (e) { err.textContent = String(e.message || e); } } }, 'Ja, endgültig löschen')); } }, 'Konto & Cloud-Daten löschen'));
    }
    let mode = 'in';
    const f = (p, o = {}) => h('input', { placeholder: p, ...o }), email = f('E-Mail', { type: 'email', autocomplete: 'email' }), pw = f('Passwort', { type: 'password', autocomplete: 'current-password' }), pw2 = f('Passwort wiederholen', { type: 'password', autocomplete: 'new-password' });
    const rep = h('div', {}, pw2), err = h('p', { className: 'err' }); rep.hidden = true;
    const seg = h('div', { className: 'seg', style: 'margin:8px 0' }, [['in', 'Anmelden'], ['up', 'Registrieren']].map(([v, l]) => h('button', { className: v === mode ? 'on' : '', onclick: e => { mode = v; rep.hidden = v === 'in'; go2.textContent = v === 'in' ? 'Anmelden' : 'Registrieren'; [...seg.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, l)));
    const go2 = h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: async () => { err.textContent = ''; go2.disabled = true; try { if (mode === 'in') await signIn(email.value, pw.value); else await signUp(email.value, pw.value, pw2.value); toast('Angemeldet'); } catch (e) { err.textContent = String(e.message || e); } finally { go2.disabled = false; } } }, 'Anmelden');
    const forgot = h('button', { className: 'btn ghost', style: 'width:100%;margin-top:8px', onclick: async () => { err.textContent = ''; if (!email.value.trim()) { err.textContent = 'Bitte zuerst deine E-Mail eintragen'; return; } try { await FB.reset(email.value.trim()); toast('E-Mail zum Zurücksetzen gesendet'); } catch (e) { err.textContent = nice(e); } } }, 'Passwort vergessen?');
    return h('div', { className: 'card' }, h('h2', {}, 'Cloud-Sync'), h('p', { className: 'mut' }, 'Melde dich an, um Einstellungen, Hausaufgaben-Häkchen und Lernplan zwischen deinen Geräten abzugleichen. Register-Zugangsdaten werden nie übertragen. Funktioniert auch offline.'), seg, email, pw, rep, err, go2, forgot);
  }
  const _sr = V.set.render;
  V.set.render = (...a) => { const n = _sr(...a), i = n.findIndex(x => x && x.textContent && x.textContent.startsWith('Account & Sync')); n.splice(i >= 0 ? i + 1 : Math.max(0, n.length - 1), 0, card()); return n; };

  // ---------- Offline-Anzeige, Wiederverbinden, Takt ----------
  const net = document.createElement('div'); net.id = 'net'; net.textContent = '⚡ Offline'; document.body.append(net);
  const netState = () => net.classList.toggle('show', !navigator.onLine);
  window.addEventListener('offline', () => { netState(); if (user) setState('offline'); });
  window.addEventListener('online', async () => {
    netState();
    if (typeof offlineMode !== 'undefined' && offlineMode) { try { if (await invoke('has_saved')) { await invoke('auto_login'); offlineMode = false; go(view); } } catch { } }
    if (user) { setState('syncing'); detect(); pushDirty(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { netState(); if (user && detect()) pushDirty(); } });
  setInterval(() => { if (!document.hidden && user && detect()) pushDirty(); }, 2500);
  netState();
  if (configured) { try { FB.init(CFG); FB.onAuth(onUser); } catch (e) { setState('error', String(e.message || e)); } }
  window.studyitSync = { signIn, signUp, signOut: signOutNow, deleteAll, detect, pushDirty, status: () => ({ state, lastErr, user: user && user.email, dirty: Object.values(st.db.recs).filter(r => r.dirty).length, recs: Object.keys(st.db.recs).length, configured }) };
})();
