// Kompakter Wochen-/Tageskalender 07:30–17:00 (Kürzel + Raum)
const CAL = { start: 7.5 * 60, end: 17 * 60, ppm: 1.15 };
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monday = d => { const m = new Date(d); m.setHours(0, 0, 0, 0); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
const hm = m => `${pad(Math.floor(m / 60))}:${pad(Math.round(m % 60))}`;
const toMin = v => {
  if (typeof v === 'number') return v < 86400 ? v / 60 : (d => d.getHours() * 60 + d.getMinutes())(new Date(v < 1e12 ? v * 1000 : v));
  const m = String(v ?? '').match(/(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null;
};
function parseLessons(data, exams = []) {
  const out = [];
  for (const date of Object.keys(data || {})) {
    const hours = data[date]?.['1']?.['1'] || {};
    for (const k of Object.keys(hours)) {
      const l = hours[k]?.lesson || {};
      let s = toMin(l.timeStart ?? l.timeStartObject), e = toMin(l.timeEnd ?? l.timeToEnd ?? l.timeEndObject);
      if (s == null) s = CAL.start + ((+k || 1) - 1) * 50;
      if (e == null || e <= s) e = s + 50;
      const title = txt(l.subject) || txt(l.label) || `${k}. Stunde`;
      const isExam = exams.some(x => x.date === date && x.label && title.toLowerCase().includes(String(x.label).toLowerCase()));
      out.push({ type: isExam ? 'exam' : 'lesson', date, start: s, end: e, title, code: abbr(l.subject ?? title), room: txt(l.room),
        teacher: txt(l.teacherName ?? l.teachers ?? l.teacher), topic: txt(l.lessonContents ?? l.topic ?? l.content), raw: l });
    }
  }
  return out;
}
function renderCalendar({ week, events, allday, blocks, mode, day, onPick }) {
  const days = mode === 'day' ? [day] : [0, 1, 2, 3, 4].map(i => { const d = new Date(week); d.setDate(d.getDate() + i); return iso(d); });
  const H = (CAL.end - CAL.start) * CAL.ppm, today = iso(new Date());
  const wrap = document.createElement('div'); wrap.className = 'cal'; wrap.style.setProperty('--n', days.length);
  const mk = (cls, t) => Object.assign(document.createElement('div'), { className: cls, textContent: t ?? '' });
  wrap.append(mk('head'), ...days.map(d => mk('head' + (d === today ? ' today' : ''), new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric' }))), mk('ad'));
  for (const d of days) { const ad = mk('ad'); for (const a of allday.filter(x => x.date === d)) ad.append(mk('pill ' + (a.type === 'exam' ? 'tc' : ''), (a.type === 'exam' ? '⚠ ' : '✓ ') + abbr(a.title))); wrap.append(ad); }
  const tcol = mk('t'); tcol.style.height = H + 'px';
  const lines = [];
  for (let m = Math.ceil(CAL.start / 60) * 60; m <= CAL.end; m += 60) { const y = (m - CAL.start) * CAL.ppm; const s = mk('', hm(m)); Object.assign(s.style, { top: y + 'px', position: 'absolute', right: '6px', transform: 'translateY(-50%)' }); tcol.append(s); lines.push(y); }
  wrap.append(tcol);
  for (const d of days) {
    const col = mk('col'); col.style.height = H + 'px';
    for (const y of lines) { const l = mk('hr'); l.style.top = y + 'px'; col.append(l); }
    const all = [...events.filter(e => e.date === d), ...blocks.filter(b => b.date === d).map(b => { const s = toMin(b.time); return { type: 'block', date: d, start: s, end: s + (+b.dur || 45), title: b.topic, code: '📚', room: '', raw: b }; })];
    for (const e of all) {
      const b = Object.assign(document.createElement('button'), { className: 'ev ' + e.type });
      b.style.top = Math.max(0, (e.start - CAL.start) * CAL.ppm) + 'px'; b.style.height = Math.max(26, (e.end - e.start) * CAL.ppm - 3) + 'px';
      b.append(Object.assign(document.createElement('b'), { textContent: e.code + (e.type === 'exam' ? ' ⚠' : '') }));
      if (e.room) b.append(document.createElement('br'), e.room);
      b.onclick = () => onPick(e); col.append(b);
    }
    wrap.append(col);
  }
  return wrap;
}
