// Lernplan: Lernzeiten, Prioritäten, automatische Verteilung der Lerneinheiten.
// Hängt sich in app.js ein (Tab, Kalender-Overlay, Dashboard-Karte) – bestehender Code bleibt unverändert.
(() => {
  const KEY = 'si.lp', PKEY = 'si.lp.plan';               // bewusst NICHT 'si.c.*' -> "Zwischenspeicher leeren" löscht den Lernplan nicht
  const PRIO = ['Niedrig', 'Normal', 'Hoch', 'Kritisch'], PW = [0.5, 1, 2, 3.5], DOW = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const LP = Object.assign({ slots: [], once: [], blocked: [], manual: [], cfg: {}, log: [], showInCal: false }, ls(KEY, {}));
  const cutoff = iso(new Date(Date.now() - 90 * 864e5)); LP.log = LP.log.filter(l => l.date >= cutoff);
  const persist = () => save(KEY, LP);

  // ---------- Hilfen ----------
  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const dayDiff = ds => Math.round((new Date(ds + 'T00:00') - today0()) / 864e5);
  const inDays = n => n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`;
  const cfgOf = k => Object.assign({ prio: 1, units: 4, unit: 45 }, LP.cfg[k]);       // prio: Index in PRIO (1 = Normal)
  const doneOf = k => LP.log.filter(l => l.ex === k).length;
  function score(e, ds) {                                    // Dringlichkeit × Priorität (relativ zum Tag ds)
    const days = Math.max(1, Math.round((new Date(e.date + 'T00:00') - new Date(ds + 'T00:00')) / 864e5));
    const urg = 1 + 10 / days, w = PW[cfgOf(e.key).prio];
    return { urg, w, s: urg * w };
  }
  function windowsFor(ds) {                                  // freie Lernfenster eines Tages (Minuten ab Mitternacht)
    if (LP.blocked.includes(ds)) return [];
    const dow = (new Date(ds + 'T12:00').getDay() + 6) % 7;
    return [...LP.slots.filter(s => s.dow === dow), ...LP.once.filter(o => o.date === ds)]
      .map(w => ({ from: toMin(w.from), to: toMin(w.to) })).filter(w => w.from != null && w.to > w.from).sort((a, b) => a.from - b.from);
  }

  // ---------- Prüfungen: Dashboard + Kalender + eigene Ziele ----------
  function collectExams(D) {
    const todayS = iso(new Date()), map = new Map();
    const add = e => { if (e.date < todayS) return; const o = map.get(e.key); if (!o || (e.desc || '').length > (o.desc || '').length) map.set(e.key, { ...o, ...e }); };
    for (const i of flat(D.d).filter(isExam)) {
      const t = dt(i.deadline || i.date); if (isNaN(t)) continue;
      const date = iso(t), code = abbr(i.label || i.title);
      add({ key: `${date}|${code}`, date, code, subject: i.label || i.title, title: i.title || i.label, desc: i.subtitle || '' });
    }
    for (const k of Object.keys(D).filter(k => /^c\d$/.test(k))) for (const ev of parseLessons(D[k])) for (const x of ev.exams) {
      add({ key: `${ev.date}|${ev.code}`, date: ev.date, code: ev.code, subject: ev.title, title: txt(x.typeName) || 'Test', desc: extractReadableText(x.name).replace(/\s+/g, ' ').trim().slice(0, 240) });
    }
    for (const m of LP.manual) add({ key: 'm' + m.id, date: m.date, code: abbr(m.subject), subject: m.subject, title: m.title, manual: true, desc: '' });
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  }

  // ---------- Smart Scheduler ----------
  // Geht alle Lernfenster chronologisch durch und vergibt in jedes Fenster nacheinander die Einheit der Prüfung
  // mit dem höchsten Score (Priorität × Dringlichkeit; mehrere Einheiten desselben Fachs am selben Tag werden abgewertet,
  // damit sich die Fächer abwechseln). Einheiten liegen nur vor dem Prüfungstag. Erledigte Einheiten bleiben im Log
  // erhalten, zählen als Fortschritt und belegen ihre Zeit.
  function computePlan(exams) {
    const now = new Date(), todayS = iso(now), nowMin = now.getHours() * 60 + now.getMinutes(), need = {}, items = [];
    for (const e of exams) need[e.key] = Math.max(0, cfgOf(e.key).units - doneOf(e.key));
    const last = exams.reduce((m, e) => e.date > m ? e.date : m, todayS);
    for (const d = new Date(todayS + 'T12:00'); iso(d) <= last; d.setDate(d.getDate() + 1)) {
      const ds = iso(d), placed = {};
      for (const w of windowsFor(ds)) {
        let cur = w.from;
        for (const l of LP.log) if (l.date === ds && l.time >= w.from && l.time < w.to) cur = Math.max(cur, l.time + l.min);
        if (ds === todayS) cur = Math.max(cur, Math.ceil(nowMin / 5) * 5);
        for (;;) {
          let best = null, bs = -1;
          for (const e of exams) {
            if (need[e.key] <= 0 || e.date <= ds) continue;
            if (cur + cfgOf(e.key).unit > w.to) continue;
            const eff = score(e, ds).s / (1 + 0.5 * (placed[e.key] || 0));
            if (eff > bs) { bs = eff; best = e; }
          }
          if (!best) break;
          const u = cfgOf(best.key).unit;
          items.push({ key: best.key, date: ds, start: cur, end: cur + u, min: u });
          need[best.key]--; placed[best.key] = (placed[best.key] || 0) + 1; cur += u + 5;
        }
      }
    }
    const seq = {};
    for (const it of items) {
      const e = exams.find(x => x.key === it.key); seq[it.key] = (seq[it.key] ?? doneOf(it.key)) + 1;
      Object.assign(it, { code: e.code, title: e.title, examDate: e.date, no: seq[it.key], total: cfgOf(it.key).units, done: false });
    }
    return { items, missing: need };
  }

  function toggleUnit(it, on) {
    if (on) LP.log.push({ ex: it.key, date: it.date, time: it.start, min: it.min });
    else LP.log = LP.log.filter(l => !(l.ex === it.key && l.date === it.date && l.time === it.start));
    persist();
    const p = ls(PKEY, { items: [], codes: {} }), f = p.items.find(x => x.key === it.key && x.date === it.date && x.start === it.start);
    if (f) { f.done = on; save(PKEY, p); }
    if (view === 'plan') refresh();
  }

  // ---------- UI ----------
  let lastD = null, showAll = false;
  const refresh = () => { if (view === 'plan' && lastD) $('main').replaceChildren(...V.plan.render(lastD)); };
  const warn = t => h('div', { className: 'lp-warn' }, '⚠', h('div', {}, t));
  const dayLabel = ds => { const n = dayDiff(ds); return n === 0 ? 'Heute' : n === 1 ? 'Morgen' : fmtDay(new Date(ds + 'T12:00')); };

  function examCard(e) {
    const c = cfgOf(e.key), done = doneOf(e.key), sc = score(e, iso(new Date())), n = dayDiff(e.date);
    const upd = patch => { LP.cfg[e.key] = { ...cfgOf(e.key), ...patch }; persist(); refresh(); };
    const nextUnit = c.unit === 30 ? 45 : c.unit === 45 ? 60 : 30;
    return h('div', { className: 'card lp-exam' },
      h('div', { className: 'row' }, h('div', {}, h('span', { className: 'pill p' }, e.code), ' ', h('b', {}, e.title)), h('span', { className: 'pill tc' }, inDays(n))),
      h('div', { className: 'mut' }, fmtDay(new Date(e.date + 'T12:00')) + (e.desc ? ' · ' + e.desc : '')),
      h('div', { className: 'lp-ctl' },
        h('div', { className: 'seg' }, h('button', { onclick: () => upd({ prio: Math.max(0, c.prio - 1) }) }, '▼'), h('button', { className: 'on' }, PRIO[c.prio]), h('button', { onclick: () => upd({ prio: Math.min(3, c.prio + 1) }) }, '▲')),
        h('div', { className: 'seg' }, h('button', { onclick: () => upd({ units: Math.max(1, c.units - 1) }) }, '−'), h('button', { className: 'on' }, c.units + ' Einheiten'), h('button', { onclick: () => upd({ units: Math.min(30, c.units + 1) }) }, '+')),
        h('div', { className: 'seg' }, h('button', { title: 'Dauer ändern', onclick: () => upd({ unit: nextUnit }) }, c.unit + ' min'))),
      h('div', { className: 'lp-bar' }, h('div', { style: `width:${Math.min(100, done / c.units * 100)}%` })),
      h('div', { className: 'mut', style: 'margin-top:6px' }, `${Math.min(done, c.units)} / ${c.units} erledigt`),
      h('details', { className: 'mut lp-det' }, h('summary', {}, 'Berechnung'), h('div', {}, `Score ${sc.s.toFixed(1)} = Dringlichkeit ×${sc.urg.toFixed(1)} · Priorität ×${sc.w}`),
        e.manual && h('button', { className: 'btn ghost', style: 'margin-top:8px', onclick: () => { LP.manual = LP.manual.filter(m => 'm' + m.id !== e.key); persist(); refresh(); } }, 'Ziel löschen')));
  }
  function unitRow(it, label, sub, checked) {
    const cb = h('input', { type: 'checkbox', checked }), row = h('div', { className: 'item' + (checked ? ' done' : '') }, h('div', {}, h('b', {}, label), h('div', { className: 'mut' }, sub)), cb);
    cb.onchange = () => { toggleUnit(it, cb.checked); row.classList.toggle('done', cb.checked); };
    return row;
  }

  V.plan = {
    title: 'Lernplan', msg: 'Lade Prüfungen …',
    req: () => { const m0 = monday(new Date()), r = { d: ['dashboard', { viewFuture: true }] }; for (let i = 0; i < 4; i++) { const m = new Date(m0); m.setDate(m.getDate() + 7 * i); r['c' + i] = ['calendar', { startDate: iso(m) }]; } return r; },
    render: D => {
      lastD = D;
      const exams = collectExams(D), plan = computePlan(exams), todayS = iso(new Date()), hasWin = LP.slots.length || LP.once.length;
      save(PKEY, { items: plan.items, codes: Object.fromEntries(exams.map(e => [e.key, e.code])) });
      const out = [T('Lernplan')];
      if (!hasWin) out.push(h('div', { className: 'card lp-empty' }, h('h2', {}, 'Wann willst du lernen?'), h('p', { className: 'mut' }, 'Wähle deine Lerntage und Uhrzeiten – den Rest verteile ich automatisch auf deine Prüfungen.'), h('button', { className: 'btn', onclick: () => openSlots() }, 'Lernzeiten festlegen')));
      else {
        out.push(h('div', { className: 'lp-top' }, h('button', { className: 'btn tonal', onclick: () => openSlots() }, 'Lernzeiten ändern')));
        for (const e of exams) if (plan.missing[e.key] > 0) out.push(warn(`${e.code}: Es fehlen ${plan.missing[e.key]} Einheit(en) – bis zum Test ist nicht genug Lernzeit frei.`));
      }
      out.push(h('div', { className: 'row lp-h' }, h('h2', {}, 'Prüfungen'), h('button', { className: 'btn tonal', onclick: addGoal }, '+ Ziel')), ...(exams.length ? exams.map(examCard) : [h('p', { className: 'mut card' }, 'Keine anstehenden Prüfungen gefunden. Du kannst eigene Ziele hinzufügen.')]));
      out.push(h('h2', { className: 'lp-h' }, 'Dein Plan'));
      const horizon = showAll ? 28 : 7, byDay = {};
      for (const it of plan.items) if (dayDiff(it.date) < horizon) (byDay[it.date] ||= []).push(it);
      const doneToday = LP.log.filter(l => l.date === todayS);
      if (doneToday.length) byDay[todayS] ||= [];
      const days = Object.keys(byDay).sort();
      if (!days.length) out.push(h('p', { className: 'mut card' }, hasWin ? 'Keine Lerneinheiten in diesem Zeitraum.' : 'Sobald Lernzeiten eingetragen sind, erscheint hier dein Plan.'));
      for (const ds of days) {
        const rows = [];
        for (const l of doneToday.filter(l => l.date === ds)) { const e = exams.find(x => x.key === l.ex); rows.push(unitRow({ key: l.ex, date: l.date, start: l.time, min: l.min }, `${hm(l.time)} – ${e?.code || '?'}`, 'erledigt', true)); }
        for (const it of byDay[ds]) rows.push(unitRow(it, `${hm(it.start)} – ${it.code} (Einheit ${it.no}/${it.total})`, `${it.title || ''} · Test ${inDays(dayDiff(it.examDate))}`, false));
        out.push(h('div', { className: 'card' }, h('h2', {}, dayLabel(ds)), rows));
      }
      out.push(h('button', { className: 'btn ghost', onclick: () => { showAll = !showAll; refresh(); } }, showAll ? 'Nur nächste 7 Tage' : 'Weitere Tage anzeigen'));
      return out;
    }
  };

  // ---------- Lernzeiten-Manager: pro Wochentag ein Schalter + Zeitraum ----------
  const DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  function openSlots(openEx) {
    const rows = DAYS.map((name, i) => {
      const s0 = LP.slots.find(x => x.dow === i);
      const cb = h('input', { type: 'checkbox', checked: !!s0 }), from = h('input', { type: 'time', value: s0?.from || '16:00' }), to = h('input', { type: 'time', value: s0?.to || '17:30' });
      const times = h('div', { className: 'lp-times' }, from, h('span', { className: 'mut' }, '–'), to); times.hidden = !s0;
      const apply = () => { const cur = LP.slots.find(x => x.dow === i); if (cur) { cur.from = from.value; cur.to = to.value; } persist(); refresh(); };
      cb.onchange = () => { if (cb.checked) { if (!LP.slots.some(x => x.dow === i)) LP.slots.push({ dow: i, from: from.value, to: to.value }); } else LP.slots = LP.slots.filter(x => x.dow !== i); times.hidden = !cb.checked; persist(); refresh(); };
      from.onchange = to.onchange = apply;
      return h('div', { className: 'lp-day' }, h('label', { className: 'lp-dayname' }, cb, name), times);
    });
    const redo = () => { persist(); refresh(); openSlots(true); };
    const chip = (t, fn) => h('button', { className: 'pill p', style: 'border:0;cursor:pointer', title: 'Entfernen', onclick: fn }, t + ' ✕');
    const bd = h('input', { type: 'date', value: iso(new Date()) }), od = h('input', { type: 'date', value: iso(new Date()) }), of = h('input', { type: 'time', value: '10:00' }), ot = h('input', { type: 'time', value: '12:00' });
    const ex = h('details', { className: 'lp-ex' }, h('summary', {}, 'Ausnahmen (optional)'),
      h('div', { className: 'lp-ex-row' }, h('span', { className: 'mut' }, 'Tag freihalten'), bd, h('button', { className: 'btn tonal', onclick: () => { if (bd.value && !LP.blocked.includes(bd.value)) { LP.blocked.push(bd.value); redo(); } } }, 'Blockieren'),
        h('div', { className: 'wrap' }, LP.blocked.sort().map(d => chip(d, () => { LP.blocked = LP.blocked.filter(x => x !== d); redo(); })))),
      h('div', { className: 'lp-ex-row' }, h('span', { className: 'mut' }, 'Zusätzliche Lernzeit an einem Tag'), od, h('div', { className: 'lp-times' }, of, h('span', { className: 'mut' }, '–'), ot),
        h('button', { className: 'btn tonal', onclick: () => { if (od.value && of.value < ot.value) { LP.once.push({ date: od.value, from: of.value, to: ot.value }); redo(); } else toast('Ende muss nach dem Start liegen'); } }, 'Hinzufügen'),
        h('div', { className: 'wrap' }, LP.once.sort((a, b) => a.date.localeCompare(b.date)).map(o => chip(`${o.date} ${o.from}–${o.to}`, () => { LP.once = LP.once.filter(x => x !== o); redo(); })))));
    ex.open = !!openEx;
    sheet(h('h2', {}, 'Lernzeiten'), h('p', { className: 'mut' }, 'Hake die Tage an, an denen du lernen willst, und stelle die Uhrzeit ein.'), ...rows, ex);
  }
  function addGoal() {
    const f = h('form', {}, h('h2', {}, 'Eigenes Lernziel'), h('input', { name: 'subject', placeholder: 'Fach (z. B. Mathematik)', required: true }), h('input', { name: 'title', placeholder: 'Titel (z. B. Referat)', required: true }),
      h('input', { name: 'date', type: 'date', required: true, value: iso(new Date(Date.now() + 7 * 864e5)) }), h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Hinzufügen'));
    f.onsubmit = e => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); LP.manual.push({ id: Date.now(), ...d }); persist(); $('sheet').close(); refresh(); };
    sheet(f);
  }

  // ---------- Kalender-Overlay ----------
  const mkEv = (type, date, start, end, code, title, lp) => ({ type, date, start, end, period: '', title, code, room: '', teacher: '', hw: [], exams: [], contents: [], note: '', kind: '', sub: false, lp });
  function lpPick(e) {
    const it = e.lp;
    sheet(h('h2', {}, e.title), h('p', { className: 'mut' }, `${e.date} · ${hm(e.start)}–${hm(e.end)}`),
      it ? h('button', { className: 'btn', style: 'width:100%', onclick: () => { toggleUnit(it, !it.done); $('sheet').close(); go('cal'); } }, it.done ? 'Als offen markieren' : '✓ Erledigt') : h('p', { className: 'mut' }, 'Freies Lernfenster aus deinen Lernzeiten.'));
  }
  const _rc = renderCalendar;
  renderCalendar = function (o) {
    if (!LP.showInCal) return _rc(o);
    const dates = o.mode === 'day' ? [o.day] : Array.from({ length: 7 }, (_, i) => { const d = new Date(o.week); d.setDate(d.getDate() + i); return iso(d); });
    const p = ls(PKEY, { items: [], codes: {} }), extra = [];
    for (const ds of dates) for (const w of windowsFor(ds)) extra.push(mkEv('slot', ds, w.from, w.to, 'Lernzeit', 'Lernzeit', null));
    for (const it of p.items.filter(x => dates.includes(x.date))) extra.push(mkEv('study', it.date, it.start, it.end, `${it.code} ${it.no}/${it.total}`, `${it.code} · Einheit ${it.no}/${it.total}`, it));
    for (const l of LP.log.filter(x => dates.includes(x.date))) { const c = p.codes[l.ex] || '?'; extra.push(mkEv('study done', l.date, l.time, l.time + l.min, `✓ ${c}`, `${c} · erledigt`, { key: l.ex, date: l.date, start: l.time, min: l.min, done: true })); }
    const node = _rc({ ...o, events: [...o.events, ...extra], onPick: e => (e.type === 'slot' || e.type.startsWith('study')) ? lpPick(e) : o.onPick(e) });
    node.querySelectorAll('.ev.study, .ev.slot').forEach(b => b.childNodes.forEach(n => { if (n.nodeType === 3 && n.textContent === '.') n.textContent = ''; }));
    return node;
  };
  const _cr = V.cal.render;
  V.cal.render = D => {
    const n = _cr(D);
    n.splice(3, 0, h('label', { className: 'lp-toggle' }, h('input', { type: 'checkbox', checked: LP.showInCal, onchange: e => { LP.showInCal = e.target.checked; persist(); go('cal'); } }), 'Lernplan einblenden'));
    return n;
  };

  // ---------- Dashboard-Karte ----------
  const _hr = V.home.render;
  V.home.render = D => {
    const n = _hr(D);
    try {
      const bento = n.find(x => x && x.classList && x.classList.contains('bento')), t = iso(new Date()), p = ls(PKEY, { items: [], codes: {} });
      const todo = p.items.filter(i => i.date === t), done = LP.log.filter(l => l.date === t);
      if (bento && (todo.length || done.length || LP.slots.length)) bento.append(h('div', { className: 'card' }, h('div', { className: 'row' }, h('h2', {}, 'Lernplan heute'), h('button', { className: 'btn tonal', onclick: () => go('plan') }, 'Plan')),
        todo.length || done.length ? [
          ...done.map(l => unitRow({ key: l.ex, date: l.date, start: l.time, min: l.min }, `${hm(l.time)} – ${p.codes[l.ex] || '?'}`, 'erledigt', true)),
          ...todo.map(i => unitRow(i, `${hm(i.start)} – ${i.code} (Einheit ${i.no}/${i.total})`, `Test ${inDays(dayDiff(i.examDate))}`, false))
        ] : h('p', { className: 'mut' }, 'Heute keine Lerneinheiten.')));
    } catch { }
    return n;
  };

  // ---------- Navigation & Changelog ----------
  if (!NAV.some(n => n[0] === 'plan')) NAV.splice(4, 0, ['plan', '◔', 'Lernplan']);
  if (!$('shell').hidden) { $('nav').replaceChildren(...NAV.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l)))); [...$('nav').children].forEach(b => b.classList.toggle('on', b.id === 'n-' + view)); }
  if (CHANGELOG[0]?.v !== '0.8.1') CHANGELOG.unshift({ v: '0.8.1', items: ['Lernzeiten viel einfacher: pro Wochentag ein Schalter mit Uhrzeit.', 'Lernplan aufgeräumt und im Icon-Stil der übrigen Navigation.'] }, { v: '0.8.0', items: ['Neuer Tab „Lernplan“: Lernzeiten festlegen, Prüfungen aus dem Register übernehmen, Priorität und Einheiten einstellen.', 'Automatische Verteilung der Lerneinheiten mit Abhaken und Neuberechnung, Warnung bei zu wenig Lernzeit.', 'Lernplan optional im Kalender und als Karte im Dashboard.'] });
  window.studyitPlan = { computePlan, collectExams, windowsFor, openSlots, LP };
})();
