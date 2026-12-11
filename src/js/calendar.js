// Kompakter Wochen-/Tageskalender: Kürzel + Raum + Badges (Schularbeit, Hausaufgabe, Supplierung)
const CAL = { start: 7.5 * 60, ppm: 1.15 };
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monday = d => { const m = new Date(d); m.setHours(0, 0, 0, 0); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
const hm = m => `${pad(Math.floor(m / 60))}:${pad(Math.round(m % 60))}`;
const toMin = v => {
  if (typeof v === 'number') return v < 86400 ? v / 60 : (d => d.getHours() * 60 + d.getMinutes())(new Date(v < 1e12 ? v * 1000 : v));
  const m = String(v ?? '').match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null;
};
const SUBST = /suppl|vertret|substit|entfall|sostitu/i;
const isHw = x => x.homework != null && x.homework !== false && x.homework != 0;
function parseLessons(data) {
  const out = [];
  for (const date of Object.keys(data || {})) {
    const hours = data[date]?.['1']?.['1'] || {};
    for (const k of Object.keys(hours).sort((a, b) => a - b)) {
      const l = hours[k]?.lesson || {};
      const title = txt(l.subject) || txt(l.label); if (!title) continue;          // leere Stunden weglassen
      const period = +(l.hour ?? k) || +k || 1;
      let s = toMin(l.timeStart ?? l.timeStartObject), e = toMin(l.timeEnd ?? l.timeToEnd ?? l.timeEndObject);
      if (s == null) s = CAL.start + (period - 1) * 50; if (e == null || e <= s) e = s + 50;
      const he = (Array.isArray(l.homeworkExams) ? l.homeworkExams : []).filter(Boolean);
      const hw = he.filter(isHw), exams = he.filter(x => !isHw(x));
      out.push({ type: exams.length ? 'exam' : 'lesson', date, start: s, end: e, period, title, code: abbr(l.subject ?? title), room: txt(l.rooms ?? l.room), teacher: txt(l.teachers ?? l.teacher),
        hw, exams, contents: (Array.isArray(l.lessonContents) ? l.lessonContents : []).map(c => ({ label: txt(c?.typeName), raw: c?.name ?? c })),
        note: txt(l.note) || txt(l.description), kind: txt(l.lessonTypeName), sub: SUBST.test(txt(l.lessonTypeName)) });
    }
  }
  return out;
}
function renderCalendar({ week, events, mode, day, filter, onPick }) {
  const sat = new Date(week); sat.setDate(sat.getDate() + 5);
  let days = [0, 1, 2, 3, 4].map(i => { const d = new Date(week); d.setDate(d.getDate() + i); return iso(d); });
  if (events.some(e => e.date === iso(sat))) days.push(iso(sat));
  if (mode === 'day') days = [day];
  const keep = e => e.type === 'study' ? true : filter === 'tests' ? e.exams.length : filter === 'hw' ? e.hw.length : true;
  const shown = events.filter(e => days.includes(e.date) && keep(e));
  const lo = shown.length ? Math.floor(Math.min(...shown.map(e => e.start)) / 30) * 30 : CAL.start, hi = shown.length ? Math.ceil(Math.max(...shown.map(e => e.end)) / 30) * 30 : 13 * 60;
  const H = (hi - lo) * CAL.ppm, today = iso(new Date());
  const wrap = document.createElement('div'); wrap.className = 'cal'; wrap.style.setProperty('--n', days.length);
  const mk = (cls, t) => Object.assign(document.createElement('div'), { className: cls, textContent: t ?? '' });
  wrap.append(mk('head'), ...days.map(d => mk('head' + (d === today ? ' today' : ''), new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric' }))));
  const tcol = mk('t'); tcol.style.height = H + 'px'; const lines = [];
  for (let m = Math.ceil(lo / 60) * 60; m <= hi; m += 60) { const y = (m - lo) * CAL.ppm; const s = mk('', hm(m)); Object.assign(s.style, { top: y + 'px', position: 'absolute', right: '6px', transform: 'translateY(-50%)' }); tcol.append(s); lines.push(y); }
  wrap.append(tcol);
  for (const d of days) {
    const col = mk('col'); col.style.height = H + 'px';
    for (const y of lines) { const l = mk('hr'); l.style.top = y + 'px'; col.append(l); }
    for (const e of shown.filter(x => x.date === d)) {
      const b = Object.assign(document.createElement('button'), { className: 'ev ' + e.type });
      b.style.top = Math.max(0, (e.start - lo) * CAL.ppm) + 'px'; b.style.height = Math.max(26, (e.end - e.start) * CAL.ppm - 3) + 'px';
      const top = document.createElement('b'); top.textContent = e.code;
      const bad = document.createElement('span'); bad.className = 'bd'; bad.textContent = (e.exams.length ? ' ⚠' : '') + (e.hw.length ? ' 📝' : '') + (e.sub ? ' ↔' : ''); top.append(bad);
      const room = e.room && e.room.length <= 10 ? ' · ' + e.room : '';
      b.append(top, document.createElement('br'), `${e.period}.${room}`);
      if (mode === 'day') b.append(document.createElement('br'), e.title);
      b.onclick = () => onPick(e); col.append(b);
    }
    wrap.append(col);
  }
  return wrap;
}
