// Lernplan: Lernzeiten pro Wochentag, spontane Tage, Prüfungen aus dem Register, automatische Verteilung der Einheiten.
// Hängt sich in app.js ein (Tab, Kalender-Overlay, Dashboard-Karte) – bestehender Code bleibt unverändert.
(() => {
  const KEY = 'si.lp', PKEY = 'si.lp.plan';                  // nicht 'si.c.*' -> "Zwischenspeicher leeren" löscht den Lernplan nicht
  const PRIO = ['Niedrig', 'Normal', 'Hoch', 'Kritisch'], PW = [0.5, 1, 2, 3.5], DOW = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'], DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  const LP = Object.assign({ week: {}, extra: [], last: { from: '16:00', to: '17:30' }, unit: 45, manual: [], cfg: {}, log: [], open: {}, showInCal: false, hidden: [], hideInfo: {} }, ls(KEY, {}));
  // Übernahme älterer Versionen (slots / days+from+to)
  const mig = (d, from, to) => { if (!LP.week[d]) LP.week[d] = { from, to }; };
  for (const s of LP.slots || []) mig(s.dow, s.from, s.to);
  for (const d of LP.days || []) mig(d, LP.from || '16:00', LP.to || '17:30');
  for (const k of ['slots', 'once', 'blocked', 'days', 'from', 'to']) delete LP[k];
  LP.hidden = Array.isArray(LP.hidden) ? LP.hidden : [];
  LP.hideInfo = LP.hideInfo && typeof LP.hideInfo === 'object' ? LP.hideInfo : {};
  const todayS0 = iso(new Date()); LP.extra = LP.extra.filter(x => x.date >= todayS0);
  LP.log = LP.log.filter(l => l.date >= iso(new Date(Date.now() - 90 * 864e5)));
  const persist = () => save(KEY, LP); persist();

  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
  const dayDiff = ds => Math.round((new Date(ds + 'T00:00') - today0()) / 864e5);
  const inDays = n => n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`;
  const cfgOf = k => Object.assign({ prio: 1, units: 4 }, LP.cfg[k]);
  const doneOf = k => LP.log.filter(l => l.ex === k).length;
  const upcoming = items => items.filter(i => i.date > iso(new Date()) || (i.date === iso(new Date()) && i.end > nowMin()));   // Vergangenes von heute ausblenden
  const win = w => { const f = toMin(w.from), t = toMin(w.to); return f != null && t > f ? { from: f, to: t } : null; };
  function windowFor(ds) {                                    // Lernfenster eines Tages: spontaner Eintrag > Wochenplan
    const ex = LP.extra.find(x => x.date === ds); if (ex) return ex.off ? null : win(ex);
    const d = LP.week[(new Date(ds + 'T12:00').getDay() + 6) % 7]; return d ? win(d) : null;
  }
  function score(e, ds) {                                     // Dringlichkeit × Priorität
    const days = Math.max(1, Math.round((new Date(e.date + 'T00:00') - new Date(ds + 'T00:00')) / 864e5));
    const urg = 1 + 10 / days, w = PW[cfgOf(e.key).prio];
    return { urg, w, s: urg * w };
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
  function removeExam(e) {                                   // Prüfung aus Lernplan entfernen (eigene Ziele löschen, Register-Prüfungen ausblenden)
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

  // ---------- Tab: alles einklappbar ----------
  let lastD = null; const defs = {};
  const refresh = () => { if (view === 'plan' && lastD) $('main').replaceChildren(...V.plan.render(lastD)); };
  const isOpen = id => LP.open[id] ?? defs[id];
  function det(id, def, head, ...body) {                      // einklappbare Karte, Zustand bleibt gespeichert
    defs[id] = def;
    const d = h('details', { className: 'card sub lp-d' }, h('summary', {}, ...head), ...body);
    d.open = isOpen(id); d.ontoggle = () => { if (LP.open[id] !== d.open) { LP.open[id] = d.open; persist(); } };
    return d;
  }
  const dayLabel = ds => { const n = dayDiff(ds); return n === 0 ? 'Heute' : n === 1 ? 'Morgen' : fmtDay(new Date(ds + 'T12:00')); };
  // ---------- Lernkalender: Tag antippen = Lernzeit festlegen ----------
  let sel = iso(new Date()), calWeek = 0;
  const same = (a, b) => !!a && !!b && a.from === b.from && a.to === b.to;
  const timeInputs = (t, commit) => h('div', { className: 'lp-times' },
    h('input', { type: 'time', value: t.from, onchange: e => { if (e.target.value) { t.from = e.target.value; commit(); } } }), h('span', { className: 'mut' }, '–'),
    h('input', { type: 'time', value: t.to, onchange: e => { if (e.target.value) { t.to = e.target.value; commit(); } } }),
    !win(t) && h('span', { className: 'pill tc' }, picon('warn', 14), ' Ende vor Start'));

  function dayPanel(ds, byDay, examDays) {
    const dow = (new Date(ds + 'T12:00').getDay() + 6) % 7, name = DAYS[dow], ex = LP.extra.find(x => x.date === ds), tmpl = LP.week[dow];
    const on = ex ? !ex.off : !!tmpl, cur = (ex && !ex.off ? ex : tmpl) || LP.last, t = { from: cur.from, to: cur.to };
    // Nur dieser Tag: Eintrag nur anlegen, wenn er vom Wochenmuster abweicht
    const set = (o, tt) => { LP.extra = LP.extra.filter(x => x.date !== ds); if (!(tmpl ? (o && same(tmpl, tt)) : !o)) LP.extra.push({ date: ds, from: tt.from, to: tt.to, off: !o }); if (o) LP.last = { from: tt.from, to: tt.to }; persist(); refresh(); };
    const cb = h('input', { type: 'checkbox', checked: on }); cb.onchange = () => set(cb.checked, { ...t });
    const rec = tmpl && on && same(tmpl, t), acts = [];
    if (on && !rec) acts.push(h('button', { className: 'btn tonal', onclick: () => { LP.week[dow] = { from: t.from, to: t.to }; LP.extra = LP.extra.filter(x => x.date !== ds); LP.last = { ...t }; persist(); refresh(); } }, `Jeden ${name} so`));
    if (!on && tmpl) acts.push(h('button', { className: 'btn tonal', onclick: () => { delete LP.week[dow]; LP.extra = LP.extra.filter(x => x.date !== ds); persist(); refresh(); } }, `Jeden ${name} nicht mehr`));
    if (rec) acts.push(h('span', { className: 'pill' }, `wiederholt sich jeden ${name}`));
    const units = byDay[ds] || [], exs = examDays[ds] || [];
    return h('div', { className: 'lp-panel' },
      h('h2', {}, `${name}, ${fmtDay(new Date(ds + 'T12:00')).replace(/^[^,]*, /, '')}`),
      h('div', { className: 'item lp-day' }, h('label', { className: 'lp-dayname' }, cb, 'Lernen'), on && timeInputs(t, () => set(true, { ...t }))),
      acts.length ? h('div', { className: 'wrap', style: 'margin-top:8px' }, acts) : null,
      exs.map(e => h('div', { className: 'item' }, h('div', {}, h('b', {}, `${e.code} · ${e.title}`), e.desc && h('div', { className: 'mut' }, e.desc)), h('span', { className: 'pill tc' }, picon('warn', 14), ' Prüfung'))),
      on ? (units.length ? [h('div', { className: 'mut', style: 'margin-top:10px' }, 'Einheiten'), units.map(unitRow)] : h('p', { className: 'mut' }, ds === iso(new Date()) ? 'Heute keine Einheit mehr offen.' : 'Keine Einheit an diesem Tag.')) : h('p', { className: 'mut' }, 'Schalte „Lernen“ ein, um diesen Tag einzuplanen.'));
  }
  function calendarCard(exams, plan) {
    const todayS = iso(new Date()), m0 = monday(new Date()), byDay = {}, examDays = {};
    for (const it of upcoming(plan.items)) (byDay[it.date] ||= []).push(it);
    for (const e of exams) (examDays[e.date] ||= []).push(e);
    if (sel < todayS) sel = todayS;
    const f = d => d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
    const cell = ds => {
      const d = new Date(ds + 'T12:00'), n = (byDay[ds] || []).length, ex = examDays[ds];
      const cls = ['lp-cell', ds < todayS && 'past', ds === todayS && 'today', ds === sel && 'sel', windowFor(ds) && 'on', ex && 'exam'].filter(Boolean).join(' ');
      return h('button', { className: cls, onclick: () => { sel = ds; refresh(); } },
        h('span', { className: 'n' }, String(d.getDate())),
        h('span', { className: 'm' }, ex ? [picon('warn', 12), ' ' + ex[0].code] : n ? Array.from({ length: Math.min(n, 4) }, () => h('i', { className: 'lp-dot' })) : windowFor(ds) ? h('i', { className: 'lp-ring' }) : ''));
    };
    const mobile = innerWidth < 700;
    let grid, weekbar = null;
    if (mobile) {
      const a = new Date(m0); a.setDate(a.getDate() + 7 * calWeek); const b = new Date(a); b.setDate(b.getDate() + 6);
      const cells = [];
      for (let i = 0; i < 7; i++) { const d = new Date(a); d.setDate(d.getDate() + i); cells.push(cell(iso(d))); }
      grid = h('div', { className: 'lp-grid' }, DOW.map(d => h('div', { className: 'lp-wd' }, d)), ...cells);
      const goWeek = n => { calWeek = Math.max(0, calWeek + n); const w = new Date(m0); w.setDate(w.getDate() + 7 * calWeek); const old = new Date(sel + 'T12:00'); w.setDate(w.getDate() + ((old.getDay() + 6) % 7)); sel = iso(w); refresh(); };
      weekbar = h('div', { className: 'lp-weekbar' },
        h('button', { className: 'lp-nav', onclick: () => goWeek(-1) }, picon('chevron-left', 20)),
        h('span', {}, `${f(a)} – ${f(b)}`),
        h('button', { className: 'lp-nav', onclick: () => goWeek(1) }, picon('chevron-right', 20)),
        h('button', { className: 'lp-today', onclick: () => { calWeek = 0; sel = todayS; refresh(); } }, 'Heute'));
    } else {
      grid = h('div', { className: 'lp-grid' }, DOW.map(d => h('div', { className: 'lp-wd' }, d)));
      for (let w = 0; w < 4; w++) {
        const a = new Date(m0); a.setDate(a.getDate() + 7 * w); const b = new Date(a); b.setDate(b.getDate() + 6);
        grid.append(h('div', { className: 'lp-wk' }, `${f(a)} – ${f(b)}`));
        for (let i = 0; i < 7; i++) { const d = new Date(a); d.setDate(d.getDate() + i); grid.append(cell(iso(d))); }
      }
    }
    const total = upcoming(plan.items).length;
    return det('cal', true, [h('div', {}, h('h2', {}, 'Kalender'), h('span', { className: 'mut' }, total ? `${total} Einheit(en) geplant` : 'Tippe einen Tag zum Einplanen'))],
      weekbar,
      grid, h('div', { className: 'mut lp-legend' }, h('i', { className: 'lp-ring' }), ' Lernzeit · ', h('i', { className: 'lp-dot' }), ' Einheit · ', picon('warn', 13), ' Prüfung'),
      h('div', { className: 'row', style: 'margin:12px 0' }, h('span', { className: 'mut' }, 'Länge einer Einheit'), h('div', { className: 'seg' }, [30, 45, 60].map(m => h('button', { className: LP.unit === m ? 'on' : '', onclick: () => { LP.unit = m; persist(); refresh(); } }, m + ' min')))),
      dayPanel(sel, byDay, examDays));
  }

  function examCard(e, missing) {
    const c = cfgOf(e.key), done = doneOf(e.key), upd = patch => { LP.cfg[e.key] = { ...cfgOf(e.key), ...patch }; persist(); refresh(); };
    return det('e:' + e.key, false, [h('div', {}, h('b', {}, e.code + ' · ' + e.title), h('div', { className: 'mut' }, `${Math.min(done, c.units)} / ${c.units} erledigt · ${fmtDay(new Date(e.date + 'T12:00'))}`)), h('span', { className: 'pill tc' }, inDays(dayDiff(e.date)))],
      e.desc && h('p', { className: 'mut' }, e.desc),
      h('div', { className: 'row', style: 'flex-wrap:wrap' },
        h('div', { className: 'seg' }, h('button', { onclick: () => upd({ prio: Math.max(0, c.prio - 1) }) }, '▼'), h('button', { className: 'on' }, PRIO[c.prio]), h('button', { onclick: () => upd({ prio: Math.min(3, c.prio + 1) }) }, '▲')),
        h('div', { className: 'seg' }, h('button', { onclick: () => upd({ units: Math.max(1, c.units - 1) }) }, '−'), h('button', { className: 'on' }, c.units + ' Einh.'), h('button', { onclick: () => upd({ units: Math.min(30, c.units + 1) }) }, '+'))),
      h('div', { className: 'lp-bar' }, h('div', { style: `width:${Math.min(100, done / c.units * 100)}%` })),
      h('div', { className: 'row', style: 'margin-top:10px' },
        missing > 0 ? h('span', { className: 'pill tc' }, picon('warn', 14), ` ${missing} Einheit(en) ohne Lernzeit`) : h('span', { className: 'mut' }, e.manual ? 'Eigenes Ziel' : 'Aus dem Register'),
        h('button', { className: 'btn ghost', title: 'Aus Lernplan entfernen', onclick: () => removeExam(e) }, 'Entfernen')));
  }
  function addGoal() {
    const f = h('form', {}, h('h2', {}, 'Eigenes Ziel'), h('input', { name: 'subject', placeholder: 'Fach (z. B. Mathematik)', required: true }), h('input', { name: 'title', placeholder: 'Titel (z. B. Referat)', required: true }),
      h('input', { name: 'date', type: 'date', required: true, value: iso(new Date(Date.now() + 7 * 864e5)) }), h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Hinzufügen'));
    f.onsubmit = e => { e.preventDefault(); LP.manual.push({ id: Date.now(), ...Object.fromEntries(new FormData(f)) }); persist(); $('sheet').close(); refresh(); };
    sheet(f);
  }
  function unitRow(it) {
    const cb = h('input', { type: 'checkbox' });
    const del = h('button', { className: 'lp-unit-del', title: 'Einheit entfernen', onclick: ev => { ev.preventDefault(); ev.stopPropagation(); removeUnit(it); } }, picon('x', 16));
    const row = h('div', { className: 'item' },
      h('div', {}, h('b', {}, `${hm(it.start)} · ${it.code}`), h('div', { className: 'mut' }, `Einheit ${it.no}/${it.total} · Test ${inDays(dayDiff(it.examDate))}`)),
      h('div', { className: 'wrap', style: 'align-items:center' }, del, cb));
    cb.onchange = () => { row.classList.add('done'); setTimeout(() => markDone(it), 350); };
    return row;
  }

  V.plan = {
    title: 'Lernplan', msg: 'Lade Prüfungen …',
    req: () => {
      if (!ls('si.c.plan:', null)) save('si.c.plan:', { d: [] });          // Kalender ist sofort bedienbar, auch bevor das Register geantwortet hat
      const m0 = monday(new Date()), r = { d: ['dashboard', { viewFuture: true }] };
      for (let i = 0; i < 4; i++) { const m = new Date(m0); m.setDate(m.getDate() + 7 * i); r['c' + i] = ['calendar', { startDate: iso(m) }]; }
      return r;
    },
    render: D => {
      lastD = D; for (const k in defs) delete defs[k];
      const exams = collectExams(D), plan = computePlan(exams), hasWin = Object.keys(LP.week).length || LP.extra.some(x => !x.off);
      save(PKEY, { items: plan.items, codes: Object.fromEntries(exams.map(e => [e.key, e.code])) });
      const cal = calendarCard(exams, plan), exCards = exams.map(e => examCard(e, hasWin ? plan.missing[e.key] : 0)), anyOpen = Object.keys(defs).some(isOpen);
      return [T('Lernplan'),
        h('div', { className: 'lp-top' }, h('button', { className: 'btn tonal', onclick: () => { for (const id of Object.keys(defs)) LP.open[id] = !anyOpen; persist(); refresh(); } }, anyOpen ? 'Alles einklappen' : 'Alles ausklappen')),
        cal,
        h('div', { className: 'lp-sec' }, h('h2', {}, 'Prüfungen'), h('button', { className: 'btn tonal', onclick: addGoal }, '+ Ziel')),
        ...(exCards.length ? exCards : [h('p', { className: 'mut card' }, 'Keine anstehenden Prüfungen.')]),
        ...hiddenSection()];
    }
  };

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
  if (CHANGELOG[0]?.v !== '0.9.0') CHANGELOG.unshift({ v: '0.9.0', items: [
    'Lernplan-Beta: neuer Tab mit Kalender – Tag antippen, Lernzeit festlegen und als Wochenmuster speichern.',
    'Prüfungen aus dem Register und eigene Ziele, mit Priorität und einstellbaren Lerneinheiten.',
    'Automatische Verteilung der Einheiten, Fortschritt, Kalender-Overlay und Dashboard-Karte.',
    'Prüfungen und einzelne Einheiten lassen sich entfernen und wiederherstellen.',
    'Hinweis: Beta – Funktionen und Darstellung können sich noch ändern.'
  ] });
  window.studyitPlan = { computePlan, collectExams, windowFor, LP };
})();
