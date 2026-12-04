// Cloud-Sync (Ende-zu-Ende verschlüsselt) + Offline-Anzeige. Hängt sich in app.js/lernplan.js ein.
// Synchronisiert nur eigene Daten (Einstellungen, Hausaufgaben-Häkchen, Lernplan) – NIE Register-Zugangsdaten, Session oder Register-Daten.
// Sicherheit: Name + Passwort -> PBKDF2 (600k) -> HKDF -> AES-256-GCM-Schlüssel, ID-HMAC-Schlüssel und Zugangstoken.
// Der Basisschlüssel liegt als nicht exportierbarer CryptoKey in IndexedDB; Passwort und Rohschlüssel werden nie gespeichert.
(() => {
  const CKEY = 'si.sync', enc = new TextEncoder(), dec = new TextDecoder();
  const st = Object.assign({ cfg: {}, db: { recs: {}, rev: 0, hlc: 0 } }, ls(CKEY, {}));
  st.cfg = st.cfg || {}; st.db = st.db || { recs: {}, rev: 0, hlc: 0 };
  const persist = () => save(CKEY, st);
  let K = null, busy = false, timer = null, state = 'idle', lastErr = '';

  // ---------- Hilfen ----------
  const b64 = buf => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const b64url = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
  const tick = () => (st.db.hlc = Math.max(st.db.hlc + 1, Date.now()));

  // ---------- Schlüssel (IndexedDB, nicht exportierbar) ----------
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('studyit-sync', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const kv = async (mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const tx = d.transaction('k', mode), q = fn(tx.objectStore('k')); tx.oncomplete = () => { d.close(); res(q && q.result); }; tx.onerror = () => rej(tx.error); }); };
  const kget = k => kv('readonly', s => s.get(k)), kset = (k, v) => kv('readwrite', s => s.put(v, k)), kdel = k => kv('readwrite', s => s.delete(k));
  async function baseKey(name, pass) {
    const salt = await crypto.subtle.digest('SHA-256', enc.encode('studyit-sync-v1|' + name.trim().toLowerCase()));
    const pw = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, pw, 256);
    return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  }
  async function subkeys(base) {
    const p = i => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('studyit/' + i) });
    const hm = { name: 'HMAC', hash: 'SHA-256', length: 256 };
    const [aes, mac, auth] = await Promise.all([crypto.subtle.deriveKey(p('enc'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), crypto.subtle.deriveKey(p('id'), base, hm, false, ['sign']), crypto.subtle.deriveKey(p('auth'), base, hm, false, ['sign'])]);
    return { aes, mac, token: hex(await crypto.subtle.sign('HMAC', auth, enc.encode('studyit-auth-v1'))) };
  }
  const hid = async id => b64url(await crypto.subtle.sign('HMAC', K.mac, enc.encode(id)));
  async function seal(h, obj) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(h) }, K.aes, enc.encode(JSON.stringify(obj))); return { iv: b64(iv), ct: b64(ct) }; }
  async function unseal(h, r) { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(r.iv), additionalData: enc.encode(h) }, K.aes, unb64(r.ct)))); }

  // ---------- Netzwerk ----------
  async function req(method, path, body, extra) {
    const r = await fetch(st.cfg.url.replace(/\/+$/, '') + path, { method, headers: { authorization: 'Bearer ' + K.token, ...(body ? { 'content-type': 'application/json' } : {}), ...(extra || {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { }
    if (!r.ok) { const e = new Error(j?.error || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return j;
  }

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

  // ---------- Änderungen erkennen / Pull / Push ----------
  function detect() {
    const f = flatten(); if (!f) return false;
    const recs = st.db.recs; let ch = false;
    for (const [id, v] of Object.entries(f)) { const r = recs[id]; if (!r || r.del || JSON.stringify(r.v) !== JSON.stringify(v)) { recs[id] = { v, ts: tick(), dev: st.cfg.dev, dirty: true }; ch = true; } }
    for (const [id, r] of Object.entries(recs)) if (!(id in f) && !r.del) { recs[id] = { v: null, del: true, ts: tick(), dev: st.cfg.dev, dirty: true }; ch = true; }
    if (ch) persist();
    return ch;
  }
  async function ingest(r, kinds) {
    st.db.hlc = Math.max(st.db.hlc, r.ts);
    let o; try { o = await unseal(r.hid, r); } catch { return; }           // manipulierte oder fremde Daten ignorieren (GCM prüft Integrität)
    if (!o || typeof o.id !== 'string' || (await hid(o.id)) !== r.hid) return;
    const loc = st.db.recs[o.id];
    if (loc && !(r.ts > loc.ts || (r.ts === loc.ts && r.dev > (loc.dev || '')))) return;
    let k = null; try { k = applyOne(o.id, o.v, !!o.del); } catch { }
    if (k === null && !o.del) return;
    if (k) kinds.add(k);
    st.db.recs[o.id] = { v: o.del ? null : o.v, del: !!o.del, ts: r.ts, dev: r.dev };
  }
  async function pull() {
    const kinds = new Set(); let guard = 0;
    for (;;) {
      const j = await req('GET', '/v1/sync?since=' + st.db.rev);
      if (!j.exists) return { exists: false, kinds };
      for (const r of j.records) await ingest(r, kinds);
      st.db.rev = Math.max(st.db.rev, j.rev); persist();
      if (!j.more || ++guard > 100) break;
    }
    return { exists: true, kinds };
  }
  async function push(extra) {
    const dirty = Object.entries(st.db.recs).filter(([, r]) => r.dirty); let rejected = 0;
    for (let i = 0; i < dirty.length; i += 100) {
      const part = dirty.slice(i, i + 100), records = [];
      for (const [id, r] of part) { const h = await hid(id), s = await seal(h, { id, v: r.v, del: !!r.del }); records.push({ hid: h, ts: r.ts, dev: r.dev || st.cfg.dev, iv: s.iv, ct: s.ct }); }
      const j = await req('POST', '/v1/sync', { records }, extra);
      rejected += j.rejected.length;
      for (const [id, r] of part) if (st.db.recs[id] && st.db.recs[id].ts === r.ts) delete st.db.recs[id].dirty;
      persist();
    }
    return rejected;
  }

  // ---------- Ablauf ----------
  const relevant = new Set(['plan', 'hw', 'home', 'set', 'grades', 'cal', 'abs', 'msg']);
  function refreshUI(kinds) {
    if (!kinds.size) return;
    if (kinds.has('s') && typeof applyTheme === 'function') applyTheme();
    if (kinds.has('s')) save('si.settings', S);
    if (kinds.has('lp')) save('si.lp', LPo());
    const a = document.activeElement;
    if (relevant.has(view) && !(a && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName)) && !$('sheet').open) go(view);
  }
  const setState = (s, e) => { state = s; lastErr = e || ''; const n = $('net'); if (n) n.classList.toggle('show', s === 'offline' || !navigator.onLine); if (view === 'set') softRefreshSettings(); };
  function softRefreshSettings() { const a = document.activeElement; if (!(a && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName)) && !$('sheet').open) go('set'); }
  async function syncNow() {
    if (busy || !K || !st.cfg.on) return;
    if (!navigator.onLine) { setState('offline'); return; }
    busy = true; setState('syncing');
    try {
      detect();
      const p = await pull();
      if (!p.exists) throw Object.assign(new Error('Das Cloud-Konto existiert nicht mehr. Bitte Sync trennen und neu einrichten.'), { fatal: true });
      const rej = await push();
      if (rej) { const q = await pull(); q.kinds.forEach(k => p.kinds.add(k)); }
      st.cfg.last = Date.now(); persist(); setState('ok');
      refreshUI(p.kinds);
    } catch (e) {
      if (e instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(String(e))) setState('offline');
      else setState('error', e.status === 401 ? 'Zugang abgelehnt (Name/Passwort geändert?)' : String(e.message || e));
    } finally { busy = false; }
  }
  const schedule = ms => { clearTimeout(timer); timer = setTimeout(syncNow, ms); };

  async function setup({ url, name, pass, pass2, code, mode }) {
    let u; try { u = new URL(url); } catch { throw new Error('Ungültige Server-URL'); }
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('Die Server-URL muss mit https:// beginnen');
    if (name.trim().length < 3) throw new Error('Der Name ist zu kurz (mind. 3 Zeichen)');
    if (pass.length < 10) throw new Error('Das Passwort ist zu kurz (mind. 10 Zeichen – am besten ein Satz)');
    if (mode === 'new' && pass !== pass2) throw new Error('Die Passwörter stimmen nicht überein');
    if (!navigator.onLine) throw new Error('Du bist offline – Einrichten braucht Internet');
    if (!window.isSecureContext || !window.crypto || !crypto.subtle || !window.indexedDB) throw new Error('Verschlüsselung ist in dieser WebView nicht verfügbar');
    let joined = null;
    const base = await baseKey(name, pass), keys = await subkeys(base), old = { K, cfg: st.cfg, db: st.db };
    K = keys; st.cfg = { url: u.origin + u.pathname.replace(/\/+$/, ''), name: name.trim().toLowerCase(), dev: old.cfg.dev || rnd(6), on: false }; st.db = { recs: {}, rev: 0, hlc: 0 };
    try {
      const probe = await req('GET', '/v1/sync?since=0');
      if (mode === 'new' && probe.exists) throw new Error('Unter diesem Namen gibt es schon Daten. Wähle „Gerät verbinden“.');
      if (mode === 'join' && !probe.exists) throw new Error('Keine Daten gefunden – Name oder Passwort falsch?');
      const f = flatten() || {};
      for (const [id, v] of Object.entries(f)) st.db.recs[id] = { v, ts: mode === 'join' ? 1 : tick(), dev: st.cfg.dev, dirty: true };   // beim Verbinden gewinnt die Cloud
      if (mode === 'join') joined = await pull();
      await push(code ? { 'x-setup-code': code } : undefined);
      st.cfg.on = true; st.cfg.last = Date.now(); persist(); await kset('base', base);
    } catch (e) { K = old.K; st.cfg = old.cfg; st.db = old.db; persist(); throw e.status === 403 ? new Error('Einrichtcode falsch oder fehlt') : e; }
    setState('ok'); if (joined) refreshUI(joined.kinds); schedule(500);
  }
  async function disconnect() { await kdel('base'); K = null; st.cfg = { dev: st.cfg.dev }; st.db = { recs: {}, rev: 0, hlc: 0 }; persist(); setState('idle'); }
  async function wipeCloud() { await req('DELETE', '/v1/sync'); await disconnect(); }

  // ---------- Einstellungen: Karte "Cloud-Sync" ----------
  const when = t => t ? new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';
  function card() {
    if (st.cfg.on) {
      const txtS = state === 'syncing' ? 'Synchronisiere …' : state === 'offline' || !navigator.onLine ? 'Offline – Änderungen werden nachgeholt' : state === 'error' ? '⚠ ' + lastErr : `Zuletzt synchronisiert: ${when(st.cfg.last)}`;
      const dirty = Object.values(st.db.recs).filter(r => r.dirty).length;
      return h('div', { className: 'card' }, h('h2', {}, 'Cloud-Sync'), h('p', { className: 'mut' }, 'Ende-zu-Ende verschlüsselt · ' + st.cfg.name),
        h('div', { className: 'item' }, h('span', {}, txtS), dirty ? h('span', { className: 'pill tc' }, `${dirty} offen`) : h('span', { className: 'pill p' }, '✓')),
        h('button', { className: 'btn tonal', style: 'width:100%;margin-top:10px', onclick: () => syncNow() }, 'Jetzt synchronisieren'),
        h('button', { className: 'btn ghost', style: 'width:100%;margin-top:8px', onclick: safe(async () => { await disconnect(); toast('Gerät getrennt'); go('set'); }) }, 'Dieses Gerät trennen'),
        h('button', { className: 'btn danger', style: 'width:100%;margin-top:8px', onclick: () => sheet(h('h2', {}, 'Cloud-Daten löschen?'), h('p', {}, 'Löscht alle synchronisierten Daten auf dem Server und trennt dieses Gerät. Die Daten auf deinen Geräten bleiben erhalten.'), h('button', { className: 'btn danger', style: 'width:100%', onclick: safe(async () => { await wipeCloud(); $('sheet').close(); toast('Cloud-Daten gelöscht'); go('set'); }) }, 'Ja, löschen')) }, 'Cloud-Daten löschen'));
    }
    let mode = 'new';
    const f = (p, o = {}) => h('input', { placeholder: p, autocomplete: 'off', ...o }), url = f('Server-URL (https://…workers.dev)', { value: st.cfg.url || '', inputMode: 'url' }), name = f('Sync-Name (z. B. tomy-studyit)'), pass = f('Sync-Passwort (mind. 10 Zeichen)', { type: 'password' }), pass2 = f('Passwort wiederholen', { type: 'password' }), code = f('Einrichtcode (nur erstes Gerät)', { type: 'password' });
    const first = h('div', {}, pass2, code), err = h('p', { className: 'err' });
    const seg = h('div', { className: 'seg', style: 'margin:8px 0' }, [['new', 'Neu einrichten'], ['join', 'Gerät verbinden']].map(([v, l]) => h('button', { className: v === mode ? 'on' : '', onclick: e => { mode = v; first.hidden = v === 'join'; [...seg.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, l)));
    const go2 = h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: async () => { err.textContent = ''; go2.disabled = true; go2.textContent = 'Richte ein … (kann einen Moment dauern)'; try { await setup({ url: url.value, name: name.value, pass: pass.value, pass2: pass2.value, code: code.value, mode }); toast('Sync eingerichtet'); go('set'); } catch (e) { err.textContent = String(e.message || e); } finally { go2.disabled = false; go2.textContent = 'Einrichten'; } } }, 'Einrichten');
    return h('div', { className: 'card' }, h('h2', {}, 'Cloud-Sync'), h('p', { className: 'mut' }, 'Gleicht Einstellungen, Hausaufgaben-Häkchen und Lernplan zwischen deinen Geräten ab – verschlüsselt, der Server sieht keine Inhalte. Register-Zugangsdaten werden nie übertragen. Funktioniert auch offline.'), seg, url, name, pass, first, err, go2);
  }
  const _sr = V.set.render;
  V.set.render = (...a) => { const n = _sr(...a), i = n.findIndex(x => x && x.textContent && x.textContent.startsWith('Account & Sync')); n.splice(i >= 0 ? i + 1 : Math.max(0, n.length - 1), 0, card()); return n; };

  // ---------- Offline-Anzeige, Wiederverbinden, Takt ----------
  const net = document.createElement('div'); net.id = 'net'; net.textContent = '⚡ Offline'; document.body.append(net);
  const netState = () => net.classList.toggle('show', !navigator.onLine);
  window.addEventListener('offline', () => { netState(); setState('offline'); });
  window.addEventListener('online', async () => {
    netState();
    if (typeof offlineMode !== 'undefined' && offlineMode) { try { if (await invoke('has_saved')) { await invoke('auto_login'); offlineMode = false; go(view); } } catch { } }
    syncNow();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { netState(); syncNow(); } });
  setInterval(() => { if (!document.hidden && st.cfg.on && K) { if (detect()) schedule(2500); } }, 2500);
  setInterval(() => { if (!document.hidden) syncNow(); }, 60000);
  netState();
  (async () => { try { if (st.cfg.on) { const base = await kget('base'); if (base) { K = await subkeys(base); schedule(1500); } else { st.cfg.on = false; persist(); } } } catch { } })();
  if (CHANGELOG[0]?.v !== '0.10.0') CHANGELOG.unshift({ v: '0.10.0', items: ['Cloud-Sync zwischen Windows und Android: Ende-zu-Ende verschlüsselt, Server sieht keine Inhalte.', 'Offline-Betrieb: Änderungen werden nachgeholt, sobald du wieder online bist.', 'Start ohne Internet zeigt automatisch den Zwischenspeicher.'] });
  window.studyitSync = { syncNow, setup, disconnect, wipeCloud, status: () => ({ state, lastErr, cfg: st.cfg, dirty: Object.values(st.db.recs).filter(r => r.dirty).length, recs: Object.keys(st.db.recs).length }) };
})();
