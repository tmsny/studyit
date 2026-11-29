const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids.flat(2)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const api = (cmd, body) => invoke(cmd, body === undefined ? {} : { body });
let toastT, stT;
const toast = m => { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => t.style.display = 'none', 3000); };
const status = (m, busy) => { const s = $('status'); clearTimeout(stT); s.textContent = (busy ? '⏳ ' : '✓ ') + m; s.classList.add('show'); if (!busy) stT = setTimeout(() => s.classList.remove('show'), 1600); };
const sheet = (...n) => { $('sheet').replaceChildren(...n, h('button', { className: 'btn ghost', style: 'margin-top:12px;width:100%', onclick: () => $('sheet').close() }, 'Schließen')); if (!$('sheet').open) $('sheet').showModal(); };
const safe = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(String(e)); } };
const dt = s => { const t = String(s || '').replace(' ', 'T'); return new Date(t.length === 10 ? t + 'T08:00' : t); };
const skel = (n = 3) => Array.from({ length: n }, () => h('div', { className: 'card' }, h('div', { className: 'sk', style: 'width:45%;height:22px' }), h('div', { className: 'sk', style: 'width:90%;height:14px;margin-top:12px' }), h('div', { className: 'sk', style: 'width:70%;height:14px;margin-top:8px' })));
const T = t => h('h1', { className: 'display' }, t);

// ---------- Login ----------
$('school').value = S.school;
const hasCache = () => Object.keys(localStorage).some(k => k.startsWith('si.c.'));
if (hasCache()) $('login').append(h('button', { type: 'button', className: 'btn tonal', style: 'width:100%;margin-top:8px', onclick: () => start() }, 'Zwischengespeicherte Daten ansehen'));
$('login').onsubmit = async e => {
  e.preventDefault(); $('err').textContent = ''; status('Authentifiziere …', true);
  try {
    await invoke('login', { school: $('school').value, user: $('user').value, pass: $('pass').value, tfa: $('tfa').value });
    S.school = $('school').value; saveS(); $('pass').value = ''; status('Angemeldet'); start();
  } catch (x) { $('err').textContent = String(x); status('Login fehlgeschlagen'); }
};
const NAV = [['home', '⌂', 'Start'], ['grades', '★', 'Noten'], ['cal', '▦', 'Kalender'], ['hw', '✓', 'Aufgaben'], ['msg', '✉', 'Post'], ['abs', '⚑', 'Absenzen'], ['study', '⏱', 'Lernen'], ['set', '⚙', 'Optionen']];
let view = 'home', week = monday(new Date()), calMode = 'week', calDay = iso(new Date()), hwFuture = true, syncT, lastUnread = null, selMsg = null, seq = 0;
function start() {
  $('login').hidden = true; $('shell').hidden = false;
  $('nav').replaceChildren(...NAV.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l))));
  go('home'); setupSync();
}
function setupSync() {
  clearInterval(syncT); if (!S.sync) return;
  syncT = setInterval(async () => { try { const r = await api('unread'), n = Array.isArray(r) ? r.length : (r?.notifications?.length ?? 0); if (lastUnread !== null && n > lastUnread) toast(`${n - lastUnread} neue Benachrichtigung(en)`); lastUnread = n; } catch { } }, S.sync * 60000);
}

// ---------- Router: Cache zuerst, dann parallel nachladen ----------
async function go(v) {
  const my = ++seq; view = v;
  [...$('nav').children].forEach(b => b.classList.toggle('on', b.id === 'n-' + v));
  const def = V[v], paint = n => { if (my === seq) $('main').replaceChildren(...n); };
  const reqs = def.req ? def.req() : null;
  if (!reqs) return paint(def.render({}));
  const names = Object.keys(reqs), key = 'si.c.' + v + ':' + (def.key ? def.key() : ''), cached = ls(key, null);
  paint(cached ? def.render(cached) : [T(def.title), ...skel()]);
  status(def.msg, true);
  const res = await Promise.allSettled(names.map(n => api(...reqs[n])));
  if (my !== seq) return;
  const data = {}; let ok = 0, err = '';
  res.forEach((r, i) => { if (r.status === 'fulfilled') { data[names[i]] = r.value; ok++; } else { err = String(r.reason); data[names[i]] = cached?.[names[i]]; } });
  if (!ok) {
    if (cached) return status('Offline – zeige Zwischenspeicher');
    paint([T(def.title), h('div', { className: 'card err' }, err, h('div', {}, h('button', { className: 'btn', style: 'margin-top:10px', onclick: () => go(v) }, 'Erneut versuchen')))]); return status('Fehler');
  }
  if (JSON.stringify(data) !== JSON.stringify(cached)) { save(key, data); paint(def.render(data)); }
  status('Fertig');
}

// ---------- Noten ----------
const gnum = g => { const s = String(g ?? '').trim().replace(',', '.'), m = s.match(/\d+(\.\d+)?/); return m ? parseFloat(m[0]) + (s.endsWith('+') ? +S.plus : 0) - (s.endsWith('-') ? +S.minus : 0) : null; };
function stats(gr) {
  let sum = 0, w = 0; const vals = [];
  for (const g of gr) { if (g.cancelled) continue; const v = gnum(g.grade); if (v === null) continue; const wt = +g.weight > 0 ? g.weight / 100 : 1; sum += v * wt; w += wt; vals.push(v); }
  return { sum, w, avg: w ? sum / w : null, vals };
}
const rnd = x => x == null ? '–' : S.round === 'half' ? (Math.round(x * 2) / 2).toFixed(1) : S.round === 'int' ? String(Math.round(x)) : x.toFixed(2);
const trend = st => { if (st.vals.length < 4) return ''; const l = st.vals.slice(-3).reduce((a, b) => a + b) / 3; return l > st.avg + .2 ? '▲' : l < st.avg - .2 ? '▼' : '►'; };
const V = {};
V.grades = {
  title: 'Noten', msg: 'Lade Noten …', req: () => ({ g: ['grades'] }),
  render: d => [T('Noten'), ...(d.g?.subjects || []).map(s => {
    const gr = s.grades || [], st = stats(gr), inp = h('input', { type: 'number', step: '0.1', placeholder: 'Zielschnitt', value: parseFloat(S.target) || '' }), res = h('div', { className: 'mut' });
    const calc = () => { const t = parseFloat(inp.value); res.textContent = t && st.w ? `Nächster Test (Gewicht 100 %): mind. ${(t * (st.w + 1) - st.sum).toFixed(2)}` : ''; };
    inp.oninput = calc; calc();
    return h('div', { className: 'card' }, h('div', { className: 'row' }, h('div', {}, h('h2', {}, txt(s.subject)), h('span', { className: 'mut' }, `${gr.filter(g => !g.cancelled).length} Noten ${trend(st)}`)), h('div', { className: 'gavg' }, rnd(st.avg))),
      h('div', { className: 'wrap', style: 'margin:10px 0' }, gr.map(g => h('span', { className: 'gc' + (g.cancelled ? ' cancel' : ''), title: `${txt(g.type)} ${g.date || ''}` }, txt(g.grade), h('small', {}, g.weight ? g.weight + ' %' : '100 %')))), inp, res);
  })]
};

// ---------- Dashboard-Helfer ----------
const isExam = i => i.type !== 'homework' && /schularbeit|test|prüfung|arbeit|exam|verifica/i.test(`${txt(i.type)} ${txt(i.title)} ${txt(i.subtitle)}`);
const flat = days => (Array.isArray(days) ? days : []).flatMap(d => (d.items || []).map(i => ({ ...i, date: d.date, label: txt(i.label), title: txt(i.title), subtitle: txt(i.subtitle) })));
function countdown(date) {
  const el = h('div', { className: 'big' }), tick = () => { const ms = date - Date.now(); if (ms <= 0) return el.textContent = 'jetzt'; el.textContent = `${Math.floor(ms / 864e5)}d ${pad(Math.floor(ms / 36e5) % 24)}:${pad(Math.floor(ms / 6e4) % 60)}:${pad(Math.floor(ms / 1e3) % 60)}`; };
  tick(); const t = setInterval(() => el.isConnected ? tick() : clearInterval(t), 1000); return el;
}
function hwRow(i, again) {
  const loc = ls('si.hw', {}), done = i.checkable ? !!i.checked : !!loc[i.id], cb = h('input', { type: 'checkbox', checked: done });
  const row = h('div', { className: 'item' + (done ? ' done' : '') }, h('div', {}, h('b', {}, i.label || i.title), h('div', { className: 'mut' }, i.subtitle)),
    h('div', { className: 'wrap' }, i.deleteable && h('button', { className: 'btn ghost', onclick: safe(async () => { await api('delete_reminder', { id: i.id }); again?.(); }) }, '🗑'), cb));
  cb.onchange = safe(async () => { if (i.checkable) await api('toggle_reminder', { id: i.id, value: cb.checked }); else { loc[i.id] = cb.checked; save('si.hw', loc); } row.classList.toggle('done', cb.checked); });
  return row;
}
function planSheet(pre = {}) {
  const f = h('form', {}, h('h2', {}, 'Lernblock planen'), h('input', { name: 'topic', placeholder: 'Fach / Thema', value: pre.topic || '', required: true }), h('input', { name: 'date', type: 'date', value: pre.date || iso(new Date()), required: true }),
    h('input', { name: 'time', type: 'time', value: '16:00', required: true }), h('input', { name: 'dur', type: 'number', value: 45, min: 5, step: 5 }), h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Eintragen'));
  f.onsubmit = e => { e.preventDefault(); const b = ls('si.blocks', []); b.push({ ...Object.fromEntries(new FormData(f)), id: Date.now() }); save('si.blocks', b); $('sheet').close(); toast('Lernblock gespeichert'); if (view === 'cal' || view === 'study') go(view); };
  sheet(f);
}

V.home = {
  title: 'Hallo', msg: 'Lade Dashboard, Kalender & Post …',
  req: () => ({ d: ['dashboard', { viewFuture: true }], c: ['calendar', { startDate: iso(monday(new Date())) }], m: ['messages'], a: ['absences'] }),
  render: D => {
    const items = flat(D.d), today = iso(new Date());
    const exams = items.filter(isExam).map(i => ({ i, t: dt(i.deadline || i.date) })).filter(x => x.t > Date.now()).sort((a, b) => a.t - b.t);
    const lessons = parseLessons(D.c, []).filter(e => e.date === today).sort((a, b) => a.start - b.start);
    const hw = items.filter(i => i.homework && !i.checked && i.date >= today).slice(0, 6);
    const unread = (Array.isArray(D.m) ? D.m : []).filter(m => !m.timeRead).length, ab = D.a?.statistics?.notJustified;
    const x = exams[0], name = x && (x.i.label || x.i.title);
    const hero = h('div', { className: 'hero wide' }, h('div', { className: 'mut' }, x ? 'Nächste Schularbeit' : 'Entspannt'), h('h1', { className: 'display' }, x ? name : 'Keine Schularbeit in Sicht'),
      x && h('button', { className: 'circle', title: 'Lernen starten', onclick: () => planSheet({ topic: name }) }, '▶'), x && countdown(x.t));
    return [T('Hallo 👋'), h('div', { className: 'bento' }, hero,
      h('div', { className: 'card' }, h('h2', {}, 'Heute'), lessons.length ? lessons.map(l => h('div', { className: 'item' }, h('span', {}, h('span', { className: 'pill p' }, l.code), ' ', l.room), h('span', { className: 'mut' }, `${hm(l.start)}–${hm(l.end)}`))) : h('p', { className: 'mut' }, 'Keine Stunden')),
      h('div', { className: 'card' }, h('h2', {}, 'Hausaufgaben'), hw.length ? hw.map(i => hwRow(i)) : h('p', { className: 'mut' }, 'Alles erledigt 🎉')),
      h('div', { className: 'card' }, h('h2', {}, 'Status'), h('div', { className: 'wrap' }, h('button', { className: 'pill p', style: 'border:0;cursor:pointer', onclick: () => go('msg') }, `✉ ${unread} ungelesen`), h('button', { className: 'pill tc', style: 'border:0;cursor:pointer', onclick: () => go('abs') }, `⚑ ${ab ?? '–'} offene Absenzen`))))];
  }
};

// ---------- Kalender ----------
V.cal = {
  title: 'Kalender', msg: 'Lade Kalender …', key: () => iso(week),
  req: () => ({ c: ['calendar', { startDate: iso(week) }], d: ['dashboard', { viewFuture: true }] }),
  render: D => {
    const items = flat(D.d), exams = items.filter(isExam).map(i => ({ date: i.date, label: i.label, title: i.label || i.title, type: 'exam' }));
    const events = parseLessons(D.c, exams), blocks = ls('si.blocks', []);
    const allday = [...exams, ...items.filter(i => i.homework && !isExam(i)).map(i => ({ date: i.date, title: i.label || i.title, type: 'hw' }))];
    const shift = n => () => { if (calMode === 'day') { const d = new Date(calDay + 'T12:00'); d.setDate(d.getDate() + n); calDay = iso(d); week = monday(d); } else week.setDate(week.getDate() + 7 * n); go('cal'); };
    const bar = h('div', { className: 'row', style: 'margin-bottom:12px;flex-wrap:wrap' }, h('div', { className: 'wrap' }, h('button', { className: 'btn tonal', onclick: shift(-1) }, '‹'), h('button', { className: 'btn tonal', onclick: () => { week = monday(new Date()); calDay = iso(new Date()); go('cal'); } }, 'Heute'), h('button', { className: 'btn tonal', onclick: shift(1) }, '›')),
      h('div', { className: 'seg' }, ['week', 'day'].map(m => h('button', { className: m === calMode ? 'on' : '', onclick: () => { calMode = m; go('cal'); } }, m === 'week' ? 'Woche' : 'Tag'))));
    const onPick = e => {
      const r = e.raw || {};
      sheet(h('h2', {}, e.title), h('p', { className: 'mut' }, `${e.date} · ${hm(e.start)}–${hm(e.end)}`), e.teacher && h('p', {}, '👤 ', e.teacher), e.room && h('p', {}, '🚪 ', e.room), e.topic && h('p', {}, '📝 ', e.topic), e.type === 'exam' && h('span', { className: 'pill tc' }, 'Schularbeit / Test'),
        e.type === 'block' ? h('button', { className: 'btn danger', style: 'margin-top:10px', onclick: () => { save('si.blocks', blocks.filter(b => b.id !== r.id)); $('sheet').close(); go('cal'); } }, 'Lernblock löschen')
          : h('button', { className: 'btn', style: 'margin:10px 0;width:100%', onclick: () => { $('sheet').close(); planSheet({ topic: e.title, date: e.date }); } }, 'Lernblock hierfür planen'),
        e.type !== 'block' && h('details', { className: 'mut' }, h('summary', {}, 'Rohdaten'), h('pre', { style: 'white-space:pre-wrap;font-size:.7rem' }, JSON.stringify(r, null, 1).slice(0, 2500))));
    };
    return [T('Kalender'), bar, renderCalendar({ week, events, allday, blocks, mode: calMode, day: calDay, onPick })];
  }
};

// ---------- Hausaufgaben ----------
V.hw = {
  title: 'Aufgaben', msg: 'Lade Hausaufgaben …', key: () => String(hwFuture), req: () => ({ d: ['dashboard', { viewFuture: hwFuture }] }),
  render: D => {
    const f = h('form', { className: 'card' }, h('h2', {}, 'Erinnerung hinzufügen'), h('input', { name: 'text', placeholder: 'Text', required: true }), h('input', { name: 'date', type: 'date', value: iso(new Date()) }), h('button', { className: 'btn' }, 'Speichern'));
    f.onsubmit = safe(async e => { e.preventDefault(); await api('save_reminder', Object.fromEntries(new FormData(f))); go('hw'); });
    const out = [T('Aufgaben'), h('div', { className: 'seg', style: 'margin-bottom:12px' }, [[true, 'Zukunft'], [false, 'Vergangenheit']].map(([v, l]) => h('button', { className: hwFuture === v ? 'on' : '', onclick: () => { hwFuture = v; go('hw'); } }, l))), f];
    const byDay = {}; for (const i of flat(D.d)) if (i.homework || i.type === 'homework') (byDay[i.date] ||= []).push(i);
    for (const d of Object.keys(byDay).sort()) out.push(h('div', { className: 'card' }, h('h2', {}, d), byDay[d].map(i => hwRow(i, () => go('hw')))));
    return out;
  }
};

// ---------- Mitteilungen ----------
V.msg = {
  title: 'Post', msg: 'Lade Mitteilungen …', req: () => ({ m: ['messages'] }),
  render: D => {
    const msgs = Array.isArray(D.m) ? D.m : [], md = h('div', { className: 'md' + (selMsg != null ? ' open' : '') }), list = h('div', { id: 'list', className: 'card' }), detail = h('div', { id: 'detail', className: 'card' });
    const unread = msgs.filter(m => !m.timeRead).length; setTimeout(() => { $('n-msg')?.querySelector('.badge')?.remove(); if (unread) $('n-msg')?.append(h('span', { className: 'badge' }, unread)); });
    const open = safe(async m => {
      selMsg = m.id; md.classList.add('open');
      if (!m.timeRead) { m.timeRead = 'x'; await api('mark_message_read', { messageId: m.id }); }
      const ta = h('textarea', { rows: 3, placeholder: 'Antwort …' });
      detail.replaceChildren(h('button', { className: 'btn ghost back', onclick: () => { selMsg = null; md.classList.remove('open'); } }, '‹ Zurück'), h('h2', {}, txt(m.subject) || '(ohne Betreff)'), h('p', { className: 'mut' }, `${txt(m.fromName)} · ${(m.timeSent || '').slice(0, 16)}`),
        h('div', { className: 'rich' }, richText(m.text)), h('div', { className: 'wrap' }, (m.submissions || []).map(s => h('span', { className: 'pill' }, '📎 ' + (txt(s.originalName) || txt(s.name) || txt(s.filename) || 'Anhang')))), ta,
        h('div', { className: 'wrap' }, h('button', { className: 'btn', onclick: safe(async () => { await api('reply_message', { messageId: m.id, response: { response: ta.value } }); ta.value = ''; toast('Gesendet'); }) }, 'Antworten'),
          h('button', { className: 'btn tonal', onclick: safe(async () => { await api('archive_message', { messageId: m.id, archiveType: m.label_archived ? 2 : 1 }); selMsg = null; go('msg'); }) }, m.label_archived ? 'Zurückholen' : 'Archivieren')));
    });
    list.append(...msgs.map(m => h('div', { className: 'item' + (m.timeRead ? '' : ' unread'), style: 'cursor:pointer', onclick: e => { e.currentTarget.classList.remove('unread'); open(m); } },
      h('div', {}, h('b', {}, txt(m.subject) || '(ohne Betreff)'), h('div', { className: 'mut' }, txt(m.fromName)), h('div', { className: 'mut' }, plainPreview(m.text, 70))))));
    detail.append(h('p', { className: 'mut' }, 'Nachricht auswählen'));
    const cur = msgs.find(m => m.id === selMsg); if (cur) open(cur);
    md.append(list, detail); return [T('Post'), md];
  }
};

// ---------- Absenzen ----------
V.abs = {
  title: 'Absenzen', msg: 'Lade Absenzen …', req: () => ({ a: ['absences'] }),
  render: D => {
    const a = D.a || {}, s = a.statistics || {};
    const f = h('form', { className: 'card' }, h('h2', {}, 'Zukünftige Absenz melden'), h('input', { name: 'startDate', type: 'date', required: true }), h('input', { name: 'endDate', type: 'date', required: true }), h('input', { name: 'startTime', type: 'number', min: 1, value: 1 }), h('input', { name: 'reason', placeholder: 'Grund' }), h('button', { className: 'btn' }, 'Melden'));
    f.onsubmit = safe(async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); d.startTime = +d.startTime; await api('absence_future', d); go('abs'); });
    return [T('Absenzen'), h('div', { className: 'wrap', style: 'margin-bottom:14px' }, h('span', { className: 'pill' }, `Gesamt ${s.counter ?? '–'}`), h('span', { className: 'pill' }, `Verspätungen ${s.delayed ?? '–'}`), h('span', { className: 'pill p' }, `entschuldigt ${s.justified ?? '–'}`), h('span', { className: 'pill tc' }, `offen ${s.notJustified ?? '–'}`), h('span', { className: 'pill' }, `${s.percentage ?? '–'} %`)), f,
      (a.futureAbsences || []).length ? h('div', { className: 'card' }, h('h2', {}, 'Geplant'), a.futureAbsences.map(x => h('div', { className: 'item' }, h('span', {}, `${x.startDate} – ${x.endDate} ${txt(x.note)}`), h('button', { className: 'btn ghost', onclick: safe(async () => { await api('remove_absence_future', { futureAbsence: x }); go('abs'); }) }, 'Zurücknehmen')))) : null,
      h('div', { className: 'card' }, h('h2', {}, 'Fehlzeiten'), (a.absences || []).map(g => h('div', { className: 'item' }, h('div', {}, h('b', {}, g.startDate || g.date || ''), h('div', { className: 'mut' }, txt(g.reason) || 'nicht entschuldigt')),
        !g.reason && a.canEdit && h('button', { className: 'btn tonal', onclick: safe(async () => { const r = prompt('Begründung:'); if (!r) return; await api('absence_reason', { absenceGroup: { ...g, reason: r } }); go('abs'); }) }, 'Begründen'))))];
  }
};

// ---------- Lernblöcke ----------
V.study = {
  title: 'Lernen', render: () => { const b = ls('si.blocks', []).sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time));
    return [T('Lernen'), h('button', { className: 'btn', onclick: () => planSheet() }, '+ Lernblock'), h('div', { className: 'card', style: 'margin-top:14px' }, b.length ? b.map(x => h('div', { className: 'item' }, h('div', {}, h('b', {}, x.topic), h('div', { className: 'mut' }, `${x.date} ${x.time} · ${x.dur} min`)), h('button', { className: 'btn ghost', onclick: () => { save('si.blocks', b.filter(y => y.id !== x.id)); go('study'); } }, '✕'))) : h('p', { className: 'mut' }, 'Noch keine Lernblöcke'))]; }
};

// ---------- Einstellungen ----------
V.set = {
  title: 'Optionen', render: () => {
    const field = (l, el) => h('label', { className: 'mut', style: 'display:block;margin-top:8px' }, l, el), num = (k, st) => h('input', { type: 'number', step: st, value: S[k], oninput: e => { S[k] = e.target.value; saveS(); } });
    return [T('Optionen'),
      h('div', { className: 'card' }, h('h2', {}, 'Design'), h('div', { className: 'wrap' }, Object.entries(THEMES).map(([k, [n, c]]) => h('button', { className: 'sw' + (S.theme === k ? ' on' : ''), title: n, style: `background:${c}`, onclick: () => { S.theme = k; saveS(); go('set'); } }))), h('div', { className: 'row', style: 'margin-top:12px' }, h('span', {}, 'Dunkler Modus'), h('input', { type: 'checkbox', checked: S.mode === 'dark', onchange: e => { S.mode = e.target.checked ? 'dark' : 'light'; saveS(); } }))),
      h('div', { className: 'card' }, h('h2', {}, 'Noten'), field('Ziel-Durchschnitt', num('target', '0.1')), field('Plus-Wert (+)', num('plus', '0.05')), field('Minus-Wert (−)', num('minus', '0.05')), field('Rundung', h('select', { onchange: e => { S.round = e.target.value; saveS(); } }, [['none', 'keine'], ['half', 'auf 0,5'], ['int', 'ganze Note']].map(([v, l]) => h('option', { value: v, selected: S.round === v }, l))))),
      h('div', { className: 'card' }, h('h2', {}, 'Account & Sync'), h('p', { className: 'mut' }, `Schule: ${S.school}.digitalesregister.it`), field('Auto-Sync (Benachrichtigungen)', h('select', { onchange: e => { S.sync = +e.target.value; saveS(); setupSync(); } }, [[0, 'Aus'], [5, 'alle 5 Min'], [15, 'alle 15 Min'], [30, 'alle 30 Min']].map(([v, l]) => h('option', { value: v, selected: S.sync === v }, l)))),
        h('button', { className: 'btn tonal', style: 'margin-top:12px;width:100%', onclick: async () => { await invoke('logout'); $('shell').hidden = true; $('login').hidden = false; } }, 'Abmelden'), h('button', { className: 'btn ghost', style: 'margin-top:8px;width:100%', onclick: () => { Object.keys(localStorage).filter(k => k.startsWith('si.c.')).forEach(k => localStorage.removeItem(k)); toast('Zwischenspeicher geleert'); } }, 'Zwischenspeicher leeren')),
      h('div', { className: 'card' }, h('h2', {}, 'Gefahrenzone'), h('button', { className: 'btn danger', style: 'width:100%', onclick: () => sheet(h('h2', {}, 'Alles löschen?'), h('p', {}, 'Löscht Login, Zwischenspeicher, Lernblöcke, Einstellungen und alle lokalen App-Daten unwiderruflich.'), h('button', { className: 'btn danger', style: 'width:100%', onclick: wipeAll }, 'Ja, alles löschen')) }, 'Alles von der App löschen'))];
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
