// Lernplan (einfach): Lerntage antippen + eine Uhrzeit, Prüfungen aus dem Register, Einheiten werden automatisch verteilt.
// Hängt sich in app.js ein (Tab, Kalender-Overlay, Dashboard-Karte) – bestehender Code bleibt unverändert.
(() => {
  const KEY = 'si.lp', PKEY = 'si.lp.plan';                  // nicht 'si.c.*' -> "Zwischenspeicher leeren" löscht den Lernplan nicht
  const PRIO = ['Niedrig', 'Normal', 'Hoch', 'Kritisch'], PW = [0.5, 1, 2, 3.5], DOW = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const LP = Object.assign({ days: [], from: '16:00', to: '17:30', unit: 45, manual: [], cfg: {}, log: [], showInCal: false, hidden: [], hideInfo: {} }, ls(KEY, {}));
  if (LP.slots?.length && !LP.days.length) { LP.days = [...new Set(LP.slots.map(s => s.dow))]; LP.from = LP.slots[0].from; LP.to = LP.slots[0].to; }
  delete LP.slots; delete LP.once; delete LP.blocked;
  LP.hidden = Array.isArray(LP.hidden) ? LP.hidden : [];
  LP.hideInfo = LP.hideInfo && typeof LP.hideInfo === 'object' ? LP.hideInfo : {};
  const cutoff = iso(new Date(Date.now() - 90 * 864e5)); LP.log = LP.log.filter(l => l.date >= cutoff);
  const persist = () => save(KEY, LP);

  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
  const dayDiff = ds => Math.round((new Date(ds + 'T00:00') - today0()) / 864e5);
  const inDays = n => n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`;
  const cfgOf = k => Object.assign({ prio: 1, units: 4 }, LP.cfg[k]);
  const doneOf = k => LP.log.filter(l => l.ex === k).length;
  const upcoming = items => items.filter(i => i.date > iso(new Date()) || (i.date === iso(new Date()) && i.end > nowMin()));   // Vergangenes von heute ausblenden
  function score(e, ds) {                                     // Dringlichkeit × Priorität
    const days = Math.max(1, Math.round((new Date(e.date + 'T00:00') - new Date(ds + 'T00:00')) / 864e5));
    const urg = 1 + 10 / days, w = PW[cfgOf(e.key).prio];
    return { urg, w, s: urg * w };
  }
  function windowFor(ds) {                                    // Lernfenster eines Tages (Minuten) oder null
    if (!LP.days.includes((new Date(ds + 'T12:00').getDay() + 6) % 7)) return null;
    const f = toMin(LP.from), t = toMin(LP.to);
    return f != null && t > f ? { from: f, to: t } : null;
  }

  // ---------- Prüfungen: Dashboard + Kalender + eigene Ziele (nur ab morgen) ----------
  function collectExams(D) {
    const todayS = iso(new Date()), map = new Map();
    const add = e => { if (e.date <= todayS) return; if (LP.hidden.includes(e.key)) return; const o = map.get(e.key); if (!o || (e.desc || '').length > (o.desc || '').length) map.set(e.key, { ...o, ...e }); };
    for (const i of flat(D.d).filter(isExam)) {
      const t = dt(i.deadline || i.date); if (isNaN(t)) continue;
      const date = iso(t), code = abbr(i.label || i.title);
      add({ key: `${date}|${code}`, date, code, title: i.title || i.label, desc: i.subtitle || '' });
    }
    for (const k of Object.keys(D).filter(k => /^c\d$/.test(k))) for (const ev of parseLessons(D[k])) for (const x of ev.exams)
      add({ key: `${ev.date}|${ev.code}`, date: ev.date, code: ev.code, title: txt(x.typeName) || 'Test', desc: extractReadableText(x.name).replace(/\s+/g, ' ').trim().slice(0, 160) });
    for (const m of LP.manual) add({ key: 'm' + m.id, date: m.date, code: abbr(m.subject), title: m.title, manual: true, desc: '' });
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  }

  // ---------- Verteilung ----------
  // Tag für Tag (ab jetzt) kommt in das Lernfenster nacheinander die Einheit der Prüfung mit dem höchsten Score
  // (Priorität × Dringlichkeit; mehrere Einheiten desselben Fachs am selben Tag zählen weniger, damit sich die Fächer abwechseln).
  // Einheiten liegen nur vor dem Prüfungstag. Erledigte Einheiten zählen als Fortschritt und bleiben beim Neuberechnen erhalten.
  function computePlan(exams) {
    const todayS = iso(new Date()), need = {}, items = [];
    for (const e of exams) need[e.key] = Math.max(0, cfgOf(e.key).units - doneOf(e.key));
    const last = exams.reduce((m, e) => e.date > m ? e.date : m, todayS);
    for (const d = new Date(todayS + 'T12:00'); iso(d) <= last; d.setDate(d.getDate() + 1)) {
      const ds = iso(d), w = windowFor(ds), placed = {}; if (!w) continue;
      let cur = w.from;
      for (const l of LP.log) if (l.date === ds && l.time >= w.from && l.time < w.to) cur = Math.max(cur, l.time + l.min);
      if (ds === todayS) cur = Math.max(cur, Math.ceil(nowMin() / 5) * 5);
      while (cur + LP.unit <= w.to) {
        let best = null, bs = -1;
        for (const e of exams) {
          if (need[e.key] <= 0 || e.date <= ds) continue;
          const eff = score(e, ds).s / (1 + 0.5 * (placed[e.key] || 0));
          if (eff > bs) { bs = eff; best = e; }
        }
        if (!best) break;
        items.push({ key: best.key, date: ds, start: cur, end: cur + LP.unit, min: LP.unit });
        need[best.key]--; placed[best.key] = (placed[best.key] || 0) + 1; cur += LP.unit + 5;
      }
    }
    const seq = {};
    for (const it of items) {
      const e = exams.find(x => x.key === it.key); seq[it.key] = (seq[it.key] ?? doneOf(it.key)) + 1;
      Object.assign(it, { code: e.code, title: e.title, examDate: e.date, no: seq[it.key], total: cfgOf(it.key).units });
    }
    return { items, missing: need };
  }

  function markDone(it) {                                    // Einheit erledigt -> Fortschritt +1, verschwindet aus allen Listen
    LP.log.push({ ex: it.key, date: it.date, time: it.start, min: it.min }); persist();
    const p = ls(PKEY, { items: [], codes: {} }); p.items = p.items.filter(x => !(x.key === it.key && x.date === it.date && x.start === it.start)); save(PKEY, p);
    if (view === 'plan') refresh();
    else if (view === 'home') go('home');
  }

  function removeUnit(it) {                                  // Einheit löschen -> gewünschte Einheitenzahl um 1 reduzieren
    const done = doneOf(it.key), cur = cfgOf(it.key).units, next = Math.max(done, cur - 1);
    if (next === cur) { toast('Keine offene Einheit zum Entfernen'); return; }
    LP.cfg[it.key] = { ...cfgOf(it.key), units: next };
    persist();
    if (view === 'plan') refresh();
    else if (view === 'home') go('home');
    toast('Einheit entfernt');
  }

  function removeExam(e) {                                   // Prüfung aus dem Lernplan entfernen (eigene Ziele löschen, Register-Prüfungen ausblenden)
    if (e.manual) LP.manual = LP.manual.filter(m => 'm' + m.id !== e.key);
    else {
      if (!LP.hidden.includes(e.key)) LP.hidden.push(e.key);
      LP.hideInfo[e.key] = { code: e.code, title: e.title, date: e.date };
    }
    persist(); refresh();
    toast(e.manual ? 'Ziel gelöscht' : 'Prüfung aus Lernplan entfernt');
  }
  function restoreExam(k) {
    LP.hidden = LP.hidden.filter(x => x !== k);
    delete LP.hideInfo[k];
    persist(); refresh();
  }
  function hiddenSection() {
    if (!LP.hidden.length) return [];
    return [h('details', { className: 'card lp-hidden' },
      h('summary', {}, `Entfernte Prüfungen (${LP.hidden.length})`),
      h('div', { className: 'wrap', style: 'margin-top:8px' }, LP.hidden.map(k => {
        const info = LP.hideInfo[k] || {};
        return h('button', { className: 'pill', style: 'border:0;cursor:pointer', title: 'Wiederherstellen', onclick: () => restoreExam(k) },
          `${info.code || k}${info.title ? ' · ' + info.title : ''} ↩`);
      })))];
  }

  // ---------- Tab ----------
  let lastD = null;
  const refresh = () => { if (view === 'plan' && lastD) $('main').replaceChildren(...V.plan.render(lastD)); };
  const dayLabel = ds => { const n = dayDiff(ds); return n === 0 ? 'Heute' : n === 1 ? 'Morgen' : fmtDay(new Date(ds + 'T12:00')); };

  function timesCard() {
    const days = DOW.map((n, i) => h('button', { className: 'pill' + (LP.days.includes(i) ? ' p' : ''), style: 'border:0;cursor:pointer', onclick: () => { LP.days = LP.days.includes(i) ? LP.days.filter(x => x !== i) : [...LP.days, i]; persist(); refresh(); } }, n));
    const t = (key, label) => h('label', { className: 'mut' }, label, h('input', { type: 'time', value: LP[key], onchange: e => { if (e.target.value) { LP[key] = e.target.value; persist(); refresh(); } } }));
    return h('div', { className: 'card' }, h('h2', {}, 'Lernzeiten'), h('div', { className: 'lp-days' }, days),
      h('div', { className: 'two', style: 'margin-top:10px' }, t('from', 'Von'), t('to', 'Bis')),
      h('div', { className: 'row', style: 'margin-top:10px' }, h('span', { className: 'mut' }, 'Länge einer Einheit'),
        h('div', { className: 'seg' }, [30, 45, 60].map(m => h('button', { className: LP.unit === m ? 'on' : '', onclick: () => { LP.unit = m; persist(); refresh(); } }, m + ' min')))));
  }
  function examCard(e, missing) {
    const c = cfgOf(e.key), done = doneOf(e.key), upd = patch => { LP.cfg[e.key] = { ...cfgOf(e.key), ...patch }; persist(); refresh(); };
    const pct = c.units ? Math.min(100, done / c.units * 100) : 0;
    return h('div', { className: 'card' },
      h('div', { className: 'row' }, h('div', {}, h('b', {}, e.code + ' · ' + e.title), h('div', { className: 'mut' }, fmtDay(new Date(e.date + 'T12:00')) + (e.desc ? ' · ' + e.desc : ''))), h('span', { className: 'pill tc' }, inDays(dayDiff(e.date)))),
      h('div', { className: 'row', style: 'margin-top:10px;flex-wrap:wrap' },
        h('div', { className: 'seg' }, h('button', { onclick: () => upd({ prio: Math.max(0, c.prio - 1) }) }, '▼'), h('button', { className: 'on' }, PRIO[c.prio]), h('button', { onclick: () => upd({ prio: Math.min(3, c.prio + 1) }) }, '▲')),
        h('div', { className: 'seg' }, h('button', { onclick: () => upd({ units: Math.max(0, c.units - 1) }) }, '−'), h('button', { className: 'on' }, c.units + ' Einh.'), h('button', { onclick: () => upd({ units: Math.min(30, c.units + 1) }) }, '+'))),
      h('div', { className: 'lp-bar' }, h('div', { style: `width:${pct}%` })),
      h('div', { className: 'row', style: 'margin-top:6px' }, h('span', { className: 'mut' }, `${Math.min(done, c.units)} / ${c.units} erledigt`),
        missing > 0 && h('span', { className: 'pill tc' }, `⚠ ${missing} ohne Lernzeit`),
        h('button', { className: 'btn ghost', title: 'Aus Lernplan entfernen', onclick: () => removeExam(e) }, 'Entfernen')));
  }
  function addGoal() {
    const f = h('form', {}, h('h2', {}, 'Eigenes Ziel'), h('input', { name: 'subject', placeholder: 'Fach (z. B. Mathematik)', required: true }), h('input', { name: 'title', placeholder: 'Titel (z. B. Referat)', required: true }),
      h('input', { name: 'date', type: 'date', required: true, value: iso(new Date(Date.now() + 7 * 864e5)) }), h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Hinzufügen'));
    f.onsubmit = e => { e.preventDefault(); LP.manual.push({ id: Date.now(), ...Object.fromEntries(new FormData(f)) }); persist(); $('sheet').close(); refresh(); };
    sheet(f);
  }

  V.plan = {
    title: 'Lernplan', msg: 'Lade Prüfungen …',
    req: () => {
      if (!ls('si.c.plan:', null)) save('si.c.plan:', { d: [] });          // Lernzeiten sind sofort bedienbar, auch bevor das Register geantwortet hat
      const m0 = monday(new Date()), r = { d: ['dashboard', { viewFuture: true }] };
      for (let i = 0; i < 4; i++) { const m = new Date(m0); m.setDate(m.getDate() + 7 * i); r['c' + i] = ['calendar', { startDate: iso(m) }]; }
      return r;
    },
    render: D => {
      lastD = D;
      const exams = collectExams(D), plan = computePlan(exams);
      save(PKEY, { items: plan.items, codes: Object.fromEntries(exams.map(e => [e.key, e.code])) });
      const byDay = {}; for (const it of upcoming(plan.items)) if (dayDiff(it.date) < 14) (byDay[it.date] ||= []).push(it);
      const out = [T('Lernplan'), timesCard(),
        h('div', { className: 'lp-sec' }, h('h2', {}, 'Prüfungen'), h('button', { className: 'btn tonal', onclick: addGoal }, '+ Ziel')),
        ...(exams.length ? exams.map(e => examCard(e, LP.days.length ? plan.missing[e.key] : 0)) : [h('p', { className: 'mut card' }, 'Keine anstehenden Prüfungen.')]),
        ...hiddenSection(),
        h('div', { className: 'lp-sec' }, h('h2', {}, 'Dein Plan'))];
      const days = Object.keys(byDay).sort();
      if (!days.length) out.push(h('p', { className: 'mut card' }, LP.days.length ? 'Keine Lerneinheiten mehr offen.' : 'Wähle oben deine Lerntage.'));
      for (const ds of days) out.push(h('div', { className: 'card' }, h('h2', {}, dayLabel(ds)), byDay[ds].map(unitRow)));
      return out;
    }
  };
  function unitRow(it) {
    const cb = h('input', { type: 'checkbox' });
    const del = h('button', { className: 'lp-unit-del', title: 'Einheit entfernen', onclick: ev => { ev.preventDefault(); ev.stopPropagation(); removeUnit(it); } }, '✕');
    const row = h('div', { className: 'item' },
      h('div', {}, h('b', {}, `${hm(it.start)} · ${it.code}`), h('div', { className: 'mut' }, `Einheit ${it.no}/${it.total} · Test ${inDays(dayDiff(it.examDate))}`)),
      h('div', { className: 'wrap', style: 'align-items:center' }, del, cb));
    cb.onchange = () => { row.classList.add('done'); setTimeout(() => markDone(it), 350); };
    return row;
  }

  // ---------- Kalender-Overlay (nur offene, zukünftige Einheiten) ----------
  const _rc = renderCalendar;
  renderCalendar = function (o) {
    if (!LP.showInCal) return _rc(o);
    const dates = o.mode === 'day' ? [o.day] : Array.from({ length: 7 }, (_, i) => { const d = new Date(o.week); d.setDate(d.getDate() + i); return iso(d); });
    const extra = upcoming(ls(PKEY, { items: [] }).items).filter(i => dates.includes(i.date)).map(it => ({ type: 'study', date: it.date, start: it.start, end: it.end, period: '', title: `${it.code} · Einheit ${it.no}/${it.total}`, code: `${it.code} ${it.no}/${it.total}`, room: '', teacher: '', hw: [], exams: [], contents: [], note: '', kind: '', sub: false, lp: it }));
    const node = _rc({ ...o, events: [...o.events, ...extra], onPick: e => e.type === 'study' ? sheet(h('h2', {}, e.title), h('p', { className: 'mut' }, `${e.date} · ${hm(e.start)}–${hm(e.end)}`), h('button', { className: 'btn', style: 'width:100%', onclick: () => { markDone(e.lp); $('sheet').close(); go('cal'); } }, 'Erledigt'),
      h('button', { className: 'btn ghost', style: 'width:100%;margin-top:8px', onclick: () => { removeUnit(e.lp); $('sheet').close(); go('cal'); } }, 'Einheit entfernen')) : o.onPick(e) });
    node.querySelectorAll('.ev.study').forEach(b => b.childNodes.forEach(n => { if (n.nodeType === 3 && n.textContent === '.') n.textContent = ''; }));
    return node;
  };
  const _cr = V.cal.render;
  V.cal.render = D => { const n = _cr(D); n.splice(3, 0, h('label', { className: 'lp-toggle' }, h('input', { type: 'checkbox', checked: LP.showInCal, onchange: e => { LP.showInCal = e.target.checked; persist(); go('cal'); } }), 'Lernplan einblenden')); return n; };

  // ---------- Dashboard-Karte (nur offene Einheiten von heute) ----------
  const _hr = V.home.render;
  V.home.render = D => {
    const n = _hr(D);
    try {
      const bento = n.find(x => x && x.classList && x.classList.contains('bento')), t = iso(new Date());
      const todo = upcoming(ls(PKEY, { items: [] }).items).filter(i => i.date === t);
      if (bento && todo.length) bento.append(h('div', { className: 'card' }, h('div', { className: 'row' }, h('h2', {}, 'Lernplan heute'), h('button', { className: 'btn tonal', onclick: () => go('plan') }, 'Plan')), todo.map(unitRow)));
    } catch { }
    return n;
  };

  // ---------- Navigation & Changelog ----------
  if (!NAV.some(n => n[0] === 'plan')) NAV.splice(4, 0, ['plan', '◔', 'Lernplan']);
  if (!$('shell').hidden) { $('nav').replaceChildren(...NAV.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l)))); [...$('nav').children].forEach(b => b.classList.toggle('on', b.id === 'n-' + view)); }
  if (CHANGELOG[0]?.v !== '0.8.4') CHANGELOG.unshift({ v: '0.8.4', items: ['Prüfungen und einzelne Lerneinheiten lassen sich jetzt aus dem Lernplan entfernen.', 'Entfernte Register-Prüfungen können im Lernplan wiederhergestellt werden.'] }, { v: '0.8.3', items: ['Kalender neu gestaltet: ruhiger, mit Akzentbalken und hervorgehobenem heutigem Tag.', 'Lernplan aufgeräumt: einheitliche Abschnitte und Tag-Auswahl.'] }, { v: '0.8.2', items: ['Lernplan stark vereinfacht: Lerntage antippen, eine Uhrzeit, fertig.', 'Erledigtes und Vergangenes von heute wird ausgeblendet.', 'Neuer Tab „Lernplan“ mit automatischer Verteilung der Lerneinheiten auf deine Prüfungen.'] });
  window.studyitPlan = { computePlan, collectExams, windowFor, LP };
})();
