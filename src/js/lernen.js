// KI-Kurse: Lernpfad aus eigenem Stoff (DeepSeek), Lektionen, Übungen, Tutor, XP/Streak.
// Logik aus dem Studity-Projekt, Oberfläche im StudyIt-Stil.
(() => {
  const AI = window.studyitAI;
  const G = window.studyitGame;
  if (!AI || !G) return;
  const CKEY = 'si.courses', PKEY = 'si.learnprog';
  let courses = ls(CKEY, []);
  if (!Array.isArray(courses)) courses = [];
  let P = Object.assign({ xp: 0, streak: 0, last_day: null, done: {} }, ls(PKEY, {}));
  let LV = { mode: 'path', course: courses[0]?.id || null, text: '', n: 3, chat: [], sending: false };
  let R = null;
  const EX_TYPES = ['mc', 'tf', 'cloze', 'bug', 'puzzle', 'swipe', 'scenario'];
  const shuffle = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(p => p[1]);

  const saveCourses = () => save(CKEY, courses);
  const saveP = () => save(PKEY, P);
  const day = (d = new Date()) => d.toLocaleDateString('sv');
  const curCourse = () => courses.find(c => c.id === LV.course) || courses[0] || null;
  const streak = () => { const l = P.last_day; return l === day() || l === day(new Date(Date.now() - 864e5)) ? P.streak : 0; };
  const rerender = () => { if (view === 'learn') $('main').replaceChildren(...V.learn.render()); };

  const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  const close = (a, b) => { a = norm(a); b = norm(b); return !!a && (a === b || (b.length >= 5 && lev(a, b) <= Math.floor(b.length * 0.2))); };

  // ---------- Kopf / Statistik ----------
  const fmtN = n => Number(n || 0).toLocaleString('de-DE');

  function quotaBar(u) {
    return h('div', { className: 'ln-quota' },
      h('div', { className: 'row' }, h('b', {}, `${u.percent} %`), h('span', { className: 'mut' }, `${fmtN(u.used)} / ${fmtN(u.limit)} Tokens`)),
      h('div', { className: 'ln-qbar' }, h('i', { style: `width:${u.percent}%` })),
      h('p', { className: 'mut', style: 'margin:6px 0 0' }, u.full
        ? 'Limit erreicht – neue KI-Anfragen werden abgelehnt.'
        : `Noch ${fmtN(u.remaining)} Tokens verfügbar.`));
  }

  function quotaSheet() {
    const u = AI.usage();
    sheet(h('h2', {}, 'KI-Nutzung'), quotaBar(u),
      h('p', { className: 'mut' }, 'Jedes Konto hat 80.000 Tokens. Der API-Key liegt ausschließlich im Cloudflare-Worker, nie in der App.'),
      h('button', { className: 'btn ghost', style: 'width:100%;margin-top:10px', onclick: async () => { try { await AI.refreshQuota(); quotaSheet(); } catch (e) { toast(String(e.message || e)); } } }, 'Aktualisieren'));
  }

  function statsRow() {
    const u = AI.usage();
    return h('div', { className: 'wrap', style: 'margin:2px 0 12px' },
      h('span', { className: 'pill p' }, `⚡ ${P.xp} XP`),
      h('span', { className: 'pill tc' }, `🔥 ${streak()} Tag${streak() === 1 ? '' : 'e'}`),
      h('button', { className: 'pill', style: 'border:0;cursor:pointer', title: 'KI-Nutzung', onclick: quotaSheet }, `🧠 ${u.percent} %`),
      u.full ? h('span', { className: 'pill tc' }, 'KI-Limit') : null);
  }

  function refreshIfNeeded() {
    if (AI.quotaLoaded()) return;
    AI.refreshQuota().then(() => { if (view === 'learn' || view === 'set') rerender(); }).catch(() => { });
  }

  function headRow() {
    return h('div', { className: 'ln-head' },
      h('h1', { className: 'display', style: 'margin:0' }, 'Kurse'),
      h('button', {
        className: 'ln-add', title: LV.mode === 'new' ? 'Zurück' : 'Neuer Kurs',
        onclick: () => { LV.mode = LV.mode === 'new' ? 'path' : 'new'; rerender(); }
      }, LV.mode === 'new' ? '‹' : '+'));
  }

  function segRow() {
    const b = (id, label) => h('button', { className: LV.mode === id ? 'on' : '', onclick: () => { LV.mode = id; rerender(); } }, label);
    return h('div', { className: 'seg', style: 'margin-bottom:14px;flex-wrap:wrap' }, b('path', 'Lernpfad'), b('tutor', 'Tutor'));
  }

  const BLOCK_META = {
    maintenance: { icon: '🛠️', title: 'WARTUNG', msg: 'StudyIt ist gerade in Wartung. Bitte später erneut versuchen.' },
    banned: { icon: '⛔', title: 'GESPERRT', msg: 'Dein Konto wurde gesperrt.' },
    disabled: { icon: '🚫', title: 'DEAKTIVIERT', msg: 'Dein Konto wurde deaktiviert.' },
    deleted: { icon: '🗑️', title: 'GELÖSCHT', msg: 'Dieses Konto wurde gelöscht.' },
    service_off: { icon: '📴', title: 'KI AUS', msg: 'Die KI-Funktionen sind vorübergehend deaktiviert.' }
  };

  function blockMeta(code) {
    return BLOCK_META[code] || { icon: '⛔', title: 'GESPERRT', msg: 'Neue KI-Anfragen sind gerade nicht möglich.' };
  }

  function showBlocked() {
    const s = AI.usage().service;
    if (!s || !s.blocked) return false;
    const meta = blockMeta(s.code);
    let el = $('blocked');
    if (!el) { el = h('div', { id: 'blocked', className: 'blocked-overlay', hidden: true }); document.body.append(el); }
    el.replaceChildren(h('div', { className: 'blocked-card' },
      h('div', { className: 'blocked-icon' }, meta.icon),
      h('div', { className: 'blocked-title' }, meta.title),
      h('p', { className: 'blocked-msg' }, s.message || meta.msg),
      h('button', { className: 'btn', onclick: () => { el.hidden = true; quotaSheet(); } }, 'KI-Nutzung ansehen'),
      h('button', { className: 'btn ghost', onclick: () => { el.hidden = true; } }, 'Schließen')));
    el.onclick = e => { if (e.target === el) el.hidden = true; };
    el.hidden = false;
    return true;
  }

  function serviceNotice() {
    const s = AI.usage().service;
    if (!s || !s.blocked) return null;
    const meta = blockMeta(s.code);
    return h('div', { className: 'card blocked-banner' },
      h('div', { className: 'blocked-icon' }, meta.icon),
      h('h2', {}, meta.title),
      h('p', {}, s.message || meta.msg),
      h('button', { className: 'btn tonal', style: 'margin-top:12px', onclick: showBlocked }, 'Details anzeigen'));
  }

  function viewHead() {
    return [headRow(), statsRow(), segRow(), serviceNotice()].filter(Boolean);
  }

  // KI-Karteikarten in den Karten-Stapel übernehmen.
  async function saveAsCards(course, list) {
    const C = window.studyitCards;
    if (!C || !Array.isArray(list) || !list.length) return 0;
    try { if (!C.ready) await C.whenReady(); } catch { }
    return C.createDeck(course.title, list).count;
  }

  // ---------- Lernpfad ----------
  function pathView() {
    const c = curCourse();
    const out = viewHead();
    if (!courses.length) {
      out.push(h('div', { className: 'card' },
        h('h2', {}, 'Noch kein Kurs'),
        h('p', { className: 'mut' }, 'Lade deinen Stoff hoch oder füge ihn ein – die KI baut daraus einen Lernpfad mit Karten und Übungen.'),
        h('button', { className: 'btn', onclick: () => { LV.mode = 'new'; rerender(); } }, 'Ersten Kurs erstellen')));
      return out;
    }
    const sel = h('select', { className: 'ln-select', onchange: e => { LV.course = e.target.value; LV.chat = []; rerender(); } },
      courses.map(x => h('option', { value: x.id, selected: x.id === c.id }, x.title)));
    out.push(h('div', { className: 'card', style: 'padding:14px' },
      h('div', { className: 'row', style: 'gap:8px;flex-wrap:wrap' }, sel,
        h('button', { className: 'btn ghost', title: 'Kurs löschen', onclick: () => { if (confirm(`Kurs „${c.title}“ löschen?`)) { courses = courses.filter(x => x.id !== c.id); saveCourses(); LV.course = courses[0]?.id || null; rerender(); } } }, '🗑'))));
    const done = P.done[c.id] || {}, off = [0, 42, 62, 42, 0, -42, -62, -42];
    const next = c.lessons.findIndex((_, i) => !(i in done));
    out.push(h('div', { className: 'ln-path' }, c.lessons.map((l, i) => {
      const d = i in done, isCur = i === next, lock = !d && !isCur;
      return h('div', { className: 'ln-step', style: `transform:translateX(${off[i % 8]}px)` },
        h('button', { className: 'ln-node' + (d ? ' done' : lock ? ' lock' : ''), disabled: lock, onclick: () => startLesson(i) },
          isCur ? h('span', { className: 'ln-start' }, 'START') : null,
          d ? '★' : lock ? '🔒' : '▶'),
        d ? h('div', { className: 'ln-stars' }, '⭐'.repeat(done[i])) : null,
        h('div', { className: 'ln-lab' }, l.title));
    })));
    out.push(h('p', { className: 'mut', style: 'text-align:center;margin:6px 0 0' }, `${c.lessons.length} Lektionen · ${Math.round((c.source || '').length / 100) / 10}k Zeichen Stoff`));
    const cardBtn = h('button', { className: 'btn tonal', style: 'width:100%;margin-top:14px' }, '🃏 Karteikarten erzeugen');
    cardBtn.onclick = async () => {
      if (showBlocked()) return;
      cardBtn.disabled = true; const old = cardBtn.textContent; cardBtn.textContent = 'Erzeuge Karteikarten …';
      try {
        let list = c.flashcards;
        if (!Array.isArray(list) || !list.length) { list = await AI.generateFlashcards(c, Math.max(12, (c.lessons.length || 3) * 6)); c.flashcards = list; saveCourses(); }
        const n = await saveAsCards(c, list);
        cardBtn.textContent = n ? `✓ ${n} Karteikarten im Stapel „${c.title}“` : 'Alle Karten sind schon vorhanden';
        if (n) toast(`${n} Karteikarten erstellt`);
      } catch (e) {
        toast(String(e.message || e)); cardBtn.disabled = false; cardBtn.textContent = old;
        AI.refreshQuota().then(() => { if (AI.blocked()) showBlocked(); }).catch(() => { });
      }
    };
    out.push(cardBtn);
    const gameBtn = h('button', { className: 'btn ghost', style: 'width:100%;margin-top:10px' }, '🎮 Begriffe-Catcher üben');
    gameBtn.onclick = () => playCatcher(c, { xp: 10 });
    out.push(gameBtn);
    return out;
  }

  // ---------- Neuer Kurs ----------
  function newView() {
    const out = viewHead();
    const ta = h('textarea', { className: 'ln-ta', rows: 9, placeholder: 'Stoff hier einfügen … (mind. 200 Zeichen)' });
    const cnt = h('span', { className: 'mut' });
    const file = h('input', { type: 'file', accept: '.txt,.md,text/plain', hidden: true });
    const drop = h('div', { className: 'ln-drop', onclick: () => file.click() },
      h('big', {}, '📄'), h('span', {}, 'TXT oder MD wählen'), h('small', { className: 'mut' }, 'PDF/Bild: Text bitte einfügen'));
    const nsel = h('select', { className: 'ln-select', style: 'max-width:90px' }, [3, 4].map(n => h('option', { value: n, selected: n === LV.n }, String(n))));
    const gen = h('button', { className: 'btn', style: 'width:100%;margin-top:12px', disabled: AI.full() }, 'Lernpfad erzeugen');
    const st = h('div', { className: 'mut', style: 'margin-top:8px;white-space:pre-wrap' });
    const upd = () => {
      const n = ta.value.trim().length;
      cnt.textContent = n + ' Zeichen' + (n < 200 ? ' (min. 200)' : n > AI.MAX_CHARS ? ' · Spar-Modus: ~5000 Zeichen' : '');
      gen.disabled = n < 200 || AI.full();
    };
    ta.oninput = upd;
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      try { ta.value = await f.text(); upd(); st.textContent = `✓ „${f.name}“ geladen`; }
      catch (e) { st.textContent = String(e.message || e); }
      file.value = '';
    };
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = async e => {
      e.preventDefault(); drop.classList.remove('over');
      const f = e.dataTransfer.files[0]; if (!f) return;
      try { ta.value = await f.text(); upd(); st.textContent = `✓ „${f.name}“ geladen`; } catch (er) { st.textContent = String(er.message || er); }
    };
    gen.onclick = async () => {
      if (showBlocked()) return;
      if (gen.disabled) return;
      gen.disabled = true; st.textContent = '⏳ Die KI baut deinen Lernpfad mit Skizzen … das dauert ca. 30–90 Sekunden.';
      try {
        const n = +nsel.value;
        st.textContent = '⏳ Die KI baut deinen Lernpfad mit Skizzen … das dauert ca. 30–90 Sekunden.';
        const c = await AI.generateCourse(ta.value, n);
        const i = courses.findIndex(x => x.id === c.id);
        if (i >= 0) courses[i] = c; else courses.unshift(c);
        saveCourses();
        const made = await saveAsCards(c, c.flashcards || []);
        LV.course = c.id; LV.mode = 'path'; LV.chat = [];
        toast(made ? `Lernpfad fertig · ${made} Karteikarten erstellt` : 'Lernpfad fertig');
        rerender();
      } catch (e) {
        st.textContent = '✗ ' + String(e.message || e); upd();
        AI.refreshQuota().then(() => { if (AI.blocked()) showBlocked(); }).catch(() => { });
      }
    };
    upd();
    out.push(h('div', { className: 'card' },
      drop, file,
      h('p', { className: 'mut', style: 'margin:14px 0 6px' }, 'Oder Text direkt einfügen / bearbeiten:'),
      ta,
      h('div', { className: 'row', style: 'margin-top:10px;flex-wrap:wrap;gap:8px' }, cnt, h('div', { className: 'row', style: 'gap:6px' }, nsel, h('span', { className: 'mut' }, 'Lektionen'))),
      gen, st));
    if (AI.full()) out.push(h('div', { className: 'card' }, h('p', { className: 'mut' }, 'Dein Token-Limit ist erreicht – neue KI-Anfragen werden abgelehnt.'), h('button', { className: 'btn ghost', style: 'margin-top:8px', onclick: quotaSheet }, 'KI-Nutzung ansehen')));
    return out;
  }

  // ---------- Tutor ----------
  function tutorView() {
    const c = curCourse();
    const out = viewHead();
    if (!c) {
      out.push(h('div', { className: 'card' }, h('h2', {}, 'Kein Kurs ausgewählt'), h('p', { className: 'mut' }, 'Erstelle zuerst einen Kurs – dann kann der Tutor zu deinem Stoff antworten.')));
      return out;
    }
    const bubbles = h('div', { className: 'ln-chat' });
    if (!LV.chat.length) bubbles.append(h('div', { className: 'ln-bub a' }, `Frag mich etwas zu „${c.title}“ – oder bitte um eine Skizze. ✏️`));
    for (const m of LV.chat) {
      bubbles.append(h('div', { className: 'ln-bub u' }, m.q));
      bubbles.append(m.err ? h('div', { className: 'ln-bub a err' }, m.a) : h('div', { className: 'ln-bub a' }, m.a, m.svg ? h('div', { className: 'ln-svg', innerHTML: m.svg }) : null));
    }
    const q = h('input', { className: 'ln-field', placeholder: 'Deine Frage zum Stoff …', autocomplete: 'off' });
    const send = h('button', { className: 'btn', disabled: LV.sending || AI.full() }, 'Senden');
    const ask = async () => {
      if (showBlocked()) return;
      const text = q.value.trim(); if (!text || LV.sending) return;
      if (AI.full()) { toast('Token-Limit erreicht'); return; }
      q.value = ''; LV.sending = true; LV.chat.push({ q: text, a: 'Denke nach …' }); rerender();
      try { const r = await AI.askTutor(c, text); const last = LV.chat[LV.chat.length - 1]; last.a = r.answer || '-'; last.svg = r.svg; }
      catch (e) {
        const last = LV.chat[LV.chat.length - 1]; last.a = String(e.message || e); last.err = true;
        AI.refreshQuota().then(() => { if (AI.blocked()) showBlocked(); }).catch(() => { });
      }
      LV.sending = false; rerender();
      const box = $('main').querySelector('.ln-chat'); if (box) box.lastElementChild?.scrollIntoView({ block: 'end' });
    };
    send.onclick = ask;
    q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ask(); } };
    out.push(h('div', { className: 'card', style: 'padding:14px' }, h('div', { className: 'row', style: 'gap:8px' }, q, send),
      h('small', { className: 'mut', style: 'display:block;margin-top:8px' }, 'Enter oder „Senden“ – Antworten nur aus deinem Stoff.')));
    out.push(bubbles);
    return out;
  }

  // ---------- Lektion spielen ----------
  function overlay() {
    let el = $('ln');
    if (!el) { el = h('div', { id: 'ln', className: 'ln-overlay', hidden: true }); document.body.append(el); }
    return el;
  }
  function closeLesson() { const el = overlay(); el.hidden = true; el.replaceChildren(); R = null; rerender(); }
  const svgBox = s => s ? h('div', { className: 'ln-svg', innerHTML: s }) : null;

  // ---------- Spielmodi: Altkurse anreichern ----------
  // Kurse, die vor den Game-Modi entstanden sind, bekommen die neuen Typen
  // clientseitig aus vorhandenen Übungen und Karten abgeleitet.
  function bugTargets(text, err) {
    const i = String(text).indexOf(err); if (i < 0) return null;
    const j = i + err.length, out = [];
    const re = /\S+/g; let m;
    while ((m = re.exec(text))) out.push({ t: m[0], bad: m.index < j && m.index + m[0].length > i });
    return out.some(w => w.bad) ? out : null;
  }

  const distractors = exs => exs.filter(e => e.type === 'mc').flatMap(e => e.options || []).filter(o => o);

  function deriveBug(exs) {
    const c = exs.find(e => e.type === 'cloze'); if (!c) return null;
    const wrong = (c.alternatives || []).filter(a => !close(a, c.answer))[0]
      || distractors(exs).filter(o => !close(o, c.answer))[0];
    if (!wrong) return null;
    const text = String(c.text).replace('____', wrong);
    if (!bugTargets(text, wrong)) return null;
    return { type: 'bug', text, error: wrong, fix: c.answer, explanation: c.explanation || `Hier gehört „${c.answer}“ hin.` };
  }

  function deriveSwipe(exs) {
    const cards = [];
    exs.filter(e => e.type === 'tf').slice(0, 2).forEach(t => cards.push({ text: t.statement, answer: !!t.answer }));
    exs.filter(e => e.type === 'cloze').slice(0, 2).forEach(c => {
      cards.push({ text: String(c.text).replace('____', c.answer), answer: true });
      const w = (c.alternatives || []).filter(a => !close(a, c.answer))[0] || distractors(exs).filter(o => !close(o, c.answer))[0];
      if (w) cards.push({ text: String(c.text).replace('____', w), answer: false });
    });
    const uniq = cards.filter((c, i) => c.text && cards.findIndex(x => x.text === c.text) === i);
    if (uniq.length < 3) return null;
    return { type: 'swipe', cards: shuffle(uniq).slice(0, 4), explanation: 'Aussagen schnell einordnen – genau hinschauen lohnt sich.' };
  }

  function derivePuzzle(L) {
    const cands = [];
    (L.cards || []).forEach(c => { if (c.key) cands.push(c.key); if (c.title) cands.push(c.title); });
    for (const s of cands) {
      const items = String(s).replace(/[.!?]+$/, '').split(/\s+/).filter(Boolean);
      if (items.length >= 3 && items.length <= 7) return { type: 'puzzle', items, explanation: 'Genau so ergibt der Satz Sinn.' };
    }
    return null;
  }

  function enrich(exs, L) {
    let out = exs.slice();
    const has = t => out.some(e => e.type === t);
    if (!has('scenario')) {                       // letztes mc wird zum Praxis-Szenario
      const k = out.map((e, i) => e.type === 'mc' ? i : -1).filter(i => i >= 0).pop();
      if (k != null) {
        const m = out[k];
        out[k] = { type: 'scenario', situation: m.question, question: 'Was gilt in dieser Situation?', options: m.options, answer: m.answer, explanation: m.explanation };
      }
    }
    const base = out.filter(e => !['bug', 'swipe', 'puzzle'].includes(e.type));
    const extra = out.filter(e => ['bug', 'swipe', 'puzzle'].includes(e.type));
    for (const [t, fn] of [['bug', () => deriveBug(exs)], ['swipe', () => deriveSwipe(exs)], ['puzzle', () => derivePuzzle(L)]]) {
      if (has(t) || base.length + extra.length >= 9) continue;
      const d = fn(); if (d) extra.push(d);
    }
    if (extra.length) {                            // Neue Modi gleichmäßig einstreuen
      const res = base.slice();
      extra.forEach((e, k) => {
        const at = Math.min(res.length, Math.round((k + 1) * (res.length + 1) / (extra.length + 1)));
        res.splice(at, 0, e);
      });
      return res;
    }
    return out;
  }

  function bossQuestions(exs) {
    const dis = distractors(exs);
    const out = [];
    exs.forEach(e => {
      if ((e.type === 'mc' || e.type === 'scenario') && Array.isArray(e.options) && e.options.length >= 2)
        out.push({ q: e.question, options: e.options, answer: e.answer, explanation: e.explanation });
      else if (e.type === 'tf')
        out.push({ q: e.statement, options: ['Richtig', 'Falsch'], answer: e.answer ? 0 : 1, explanation: e.explanation });
      else if (e.type === 'cloze') {
        const opts = shuffle([e.answer, ...dis.filter(o => !close(o, e.answer))].slice(0, 4));
        if (opts.length >= 2) out.push({ q: 'Lücke füllen: ' + e.text, options: opts, answer: opts.indexOf(e.answer), explanation: e.explanation });
      }
    });
    return shuffle(out).slice(0, 6);
  }

  function startLesson(i) {
    const c = curCourse(); if (!c) return;
    const L = c.lessons[i], cd = L.cards || [];
    const exs = enrich((L.exercises || []).filter(e => EX_TYPES.includes(e.type)), L);
    const items = [];
    if (L.goal) items.push({ k: 'intro', goal: L.goal, title: L.title });
    if (cd[0]) items.push({ k: 'card', ...cd[0] });
    exs.forEach((e, j) => {
      items.push({ k: 'ex', ...e });
      const card = cd[Math.floor((j + 1) / 3)];
      if ((j + 1) % 3 === 0 && card) items.push({ k: 'card', ...card });
    });
    items.push({ k: 'boss' }, { k: 'bonus' });
    R = {
      i, items, pos: 0, hearts: 5, xp: 0, mis: 0, done: 0, total: exs.length, sel: null, checked: false,
      combo: 0, best: 0, mini: false, bossQ: bossQuestions(exs), bossName: '👹 ' + (L.title || 'Boss')
    };
    overlay().hidden = false;
    step();
  }

  function shell(body, foot) {
    const el = overlay();
    el.replaceChildren(
      h('div', { className: 'ln-top' },
        h('button', { className: 'ln-x', onclick: () => { if (confirm('Lektion abbrechen?')) closeLesson(); } }, '✕'),
        h('div', { className: 'ln-bar' }, h('i', { style: `width:${R.done / Math.max(1, R.total) * 100}%` })),
        h('b', { className: 'ln-combo' + (R.combo >= 2 ? ' on' : '') }, R.combo >= 2 ? R.combo + 'x' : ''),
        h('b', { className: 'ln-hearts' }, `❤ ${R.hearts}`),
        h('button', {
          className: 'ln-x', title: 'Ton an/aus',
          onclick: e => { G.setMuted(!G.isMuted()); e.currentTarget.textContent = G.isMuted() ? '🔇' : '🔊'; }
        }, G.isMuted() ? '🔇' : '🔊')),
      h('div', { className: 'ln-body' }, body),
      h('div', { className: 'ln-foot', id: 'ln-foot' }, h('div', { className: 'ln-fi' }, foot)));
  }

  const updCombo = () => {
    const c = overlay().querySelector('.ln-combo'); if (!c) return;
    c.textContent = R.combo >= 2 ? R.combo + 'x' : '';
    c.classList.toggle('on', R.combo >= 2);
  };

  function step() {
    if (R.pos >= R.items.length) return finish();
    const it = R.items[R.pos]; R.sel = null; R.checked = false;
    if (it.k === 'intro') {
      shell([h('div', { className: 'ln-goal' }, h('span', { className: 'mut' }, 'Lernziel'), h('h2', {}, it.goal), h('p', { className: 'ln-text' }, `Lektion: ${it.title}`))],
        [h('span'), h('button', { className: 'btn', onclick: () => { R.pos++; step(); } }, "Los geht's")]);
      return;
    }
    if (it.k === 'card') {
      shell([h('h2', {}, it.title), svgBox(it.svg), h('p', { className: 'ln-text' }, it.text),
        it.key ? h('div', { className: 'ln-key' }, h('b', {}, 'Merksatz'), h('div', {}, it.key)) : null],
        [h('span'), h('button', { className: 'btn', onclick: () => { R.pos++; step(); } }, 'Weiter')]);
      return;
    }
    if (it.k === 'boss') return bossStep();
    if (it.k === 'bonus') return bonusStep();
    let body;
    if (it.type === 'mc' || it.type === 'scenario') {
      it._o = it.options.map((t, i) => ({ t, i })).sort(() => Math.random() - 0.5);
      body = [
        it.type === 'scenario'
          ? h('div', { className: 'ln-scn' }, h('span', { className: 'ln-scn-i' }, '🌍'), h('p', {}, it.situation))
          : null,
        h('h2', {}, it.question),
        ...it._o.map((o, n) => h('button', { className: 'ln-opt', 'data-n': n, onclick: () => pick(n) },
          h('span', { className: 'ln-k' }, String(n + 1)), o.t))];
    } else if (it.type === 'tf') {
      body = [h('h2', {}, 'Richtig oder falsch?'), h('p', { className: 'ln-text' }, it.statement),
        ...['Richtig', 'Falsch'].map((t, n) => h('button', { className: 'ln-opt', 'data-n': n, onclick: () => pick(n) }, h('span', { className: 'ln-k' }, String(n + 1)), t))];
    } else if (it.type === 'bug') {
      body = [h('h2', {}, '🔎 Finde den Fehler'),
        h('p', { className: 'ln-hint' }, 'Wo stimmt etwas nicht? Klicke die falsche Stelle an.'),
        bugView(it)];
    } else if (it.type === 'puzzle') {
      body = [h('h2', {}, '🧩 Formel-Puzzle'),
        h('p', { className: 'ln-hint' }, 'Setze die Bausteine in der richtigen Reihenfolge zusammen.'),
        puzzleView(it)];
    } else if (it.type === 'swipe') {
      shell([h('h2', {}, '⚡ Speed-Swipe'),
        h('p', { className: 'ln-hint' }, '5 Sekunden pro Karte: falsch = nach links, richtig = nach rechts.'),
        h('div', { id: 'ln-swipe' })],
      [h('span', { className: 'ln-fm' }), h('span', { className: 'mut' }, 'Los!')]);
      R.mini = true;
      const st = R;
      runSwipe(it, ok => {
        if (R !== st) return;
        R.mini = false;
        grade(ok, 'Aussagen: ' + it.cards.map(c => c.answer ? '✓' : '✗').join(' '), it.explanation);
      });
      return;
    } else {
      const parts = it.text.split('____');
      body = [h('h2', {}, 'Fülle die Lücke'),
        h('p', { className: 'ln-cloze' }, parts[0], h('input', { className: 'ln-gap', id: 'ln-in', autocomplete: 'off' }), parts[1] || '')];
    }
    shell(body, [h('span', { className: 'ln-fm' }), h('button', { className: 'btn', id: 'ln-go', disabled: true, onclick: check }, 'Prüfen')]);
    const inp = $('ln-in');
    if (inp) { inp.oninput = () => { const b = $('ln-go'); if (b) b.disabled = !inp.value.trim(); }; inp.focus(); }
    if (it.type === 'bug' || it.type === 'puzzle') { const b = $('ln-go'); if (b) b.disabled = true; }
  }

  // ---------- Bug-Hunt ----------
  function bugView(it) {
    const ws = it._w || (it._w = bugTargets(it.text, it.error) || []);
    const wrap = h('div', { className: 'ln-bug' });
    const draw = () => wrap.replaceChildren(...ws.map((w, n) => h('span', {
      className: 'ln-w' + (R && R.sel === n ? ' sel' : ''),
      onclick: () => { if (!R || R.checked) return; R.sel = n; G.sfx('pick'); draw(); const b = $('ln-go'); if (b) b.disabled = false; }
    }, w.t)));
    draw();
    return wrap;
  }

  // ---------- Formel-Puzzle ----------
  function puzzleView(it) {
    const items = it.items;
    if (!it._p) it._p = shuffle(items.map((t, i) => ({ t, i })));
    it._placed = it._placed || [];
    const pool = h('div', { className: 'pz-pool' });
    const seq = h('div', { className: 'pz-seq' });
    const sync = () => { const b = $('ln-go'); if (b) b.disabled = it._placed.length !== items.length; };
    const draw = () => {
      pool.replaceChildren(...it._p.map((pc, n) => it._placed.includes(n) ? null :
        h('button', { className: 'pz-chip', onclick: () => { if (R.checked) return; it._placed.push(n); G.sfx('pick'); draw(); sync(); } }, pc.t)).filter(Boolean));
      if (!pool.children.length) pool.append(h('span', { className: 'mut' }, 'Alles gesetzt ✓'));
      seq.replaceChildren(...it._placed.map((n, k) => h('button', {
        className: 'pz-chip on',
        onclick: () => { if (R.checked) return; it._placed.splice(k, 1); G.sfx('click'); draw(); sync(); }
      }, it._p[n].t)));
      if (!seq.children.length) seq.append(h('span', { className: 'mut' }, 'In Reihenfolge antippen …'));
    };
    draw(); sync();
    return h('div', { className: 'pz' },
      h('div', { className: 'pz-lab' }, 'Bausteine'), pool,
      h('div', { className: 'pz-lab' }, 'Deine Reihenfolge'), seq);
  }

  // ---------- Speed-Swipe ----------
  function runSwipe(it, done) {
    const host = $('ln-swipe'); if (!host) return done(false);
    const cards = it._cards || (it._cards = shuffle(it.cards));
    let i = 0, right = 0, card = null, raf = 0, to = 0;
    const score = h('div', { className: 'sw-score' });
    const draw = () => {
      cancelAnimationFrame(raf); clearTimeout(to);
      const box = $('ln-swipe');
      if (!box) return;                                  // Lektion wurde geschlossen
      if (i >= cards.length) return setTimeout(() => done(right === cards.length), 350);
      const c = cards[i];
      score.textContent = `${i + 1} / ${cards.length}`;
      const bar = h('i', {});
      card = h('div', { className: 'sw-card' }, h('p', {}, c.text), h('div', { className: 'sw-bar' }, bar));
      const bF = h('button', { className: 'sw-btn no', onclick: () => answer(false, card, c) }, '✗ Falsch');
      const bT = h('button', { className: 'sw-btn ok', onclick: () => answer(true, card, c) }, '✓ Richtig');
      box.replaceChildren(score, card, h('div', { className: 'sw-btns' }, bF, bT));
      const t0 = performance.now();
      const tick = t => {
        const p = Math.min(1, (t - t0) / 5000);
        bar.style.width = (100 - p * 100) + '%';
        if (p < 1 && card && !card.classList.contains('gone')) raf = requestAnimationFrame(tick);
        else if (p >= 1) answer(null, card, c);
      };
      raf = requestAnimationFrame(tick);
      it._swipe = { bF, bT };
    };
    function answer(a, el, c) {
      if (!el || el.classList.contains('gone')) return;
      cancelAnimationFrame(raf); clearTimeout(to);
      el.classList.add('gone');
      const ok = a === c.answer;
      if (ok) { right++; G.sfx('ok'); el.classList.add('fly-ok'); G.float(el, '✓', 'fx-crit'); }
      else { G.sfx('bad'); el.classList.add('fly-no'); G.shake(el.parentElement || host, 320, 9); G.float(el, a === null ? '⏱ zu langsam' : '✗', 'fx-miss'); }
      i++;
      setTimeout(draw, 470);
    }
    it._swipeAnswer = answer;
    draw();
  }


  function pick(n) {
    if (!R || R.checked) return;
    R.sel = n;
    G.sfx('pick');
    overlay().querySelectorAll('.ln-opt').forEach((o, i) => o.classList.toggle('sel', i === n));
    const b = $('ln-go'); if (b) b.disabled = false;
  }

  const strip = o => { const c = Object.assign({}, o); Object.keys(c).forEach(k => k[0] === '_' && delete c[k]); return c; };

  // Bewertung – gemeinsam für alle Aufgabentypen, inklusive Combo & Effekten.
  function grade(ok, sol, why) {
    if (!R || R.checked) return;
    const it = R.items[R.pos];
    R.checked = true;
    let msg;
    if (ok) {
      R.combo++; R.best = Math.max(R.best, R.combo);
      const bonus = Math.min(R.combo - 1, 5) * 2;
      R.xp += 10 + bonus; R.done++;
      G.sfx(R.combo >= 3 ? 'good' : 'ok');
      if (R.combo > 0 && R.combo % 5 === 0) G.sfx('level');
      msg = `✓ Richtig! +${10 + bonus} XP`;
      if (R.combo >= 2) msg += ` · 🔥 ${R.combo}x Streak!`;
      G.flash(overlay(), 'ok');
      const b = overlay().querySelector('.ln-body'); if (b && R.combo >= 3) G.float(b, `${R.combo}x STREAK`, 'fx-streak');
    } else {
      R.hearts--; R.mis++; R.combo = 0;
      if (it.retried) R.done++; else R.items.push(strip(Object.assign({}, it, { retried: true })));
      G.sfx('bad');
      G.shake(overlay(), 400, 11);
      msg = '✗ Nicht ganz';
    }
    updCombo();
    const f = $('ln-foot'); f.className = 'ln-foot ' + (ok ? 'ok' : 'no');
    f.replaceChildren(h('div', { className: 'ln-fi' },
      h('div', { className: 'ln-fm' },
        h('b', {}, msg),
        ok ? null : h('div', {}, 'Lösung: ' + sol),
        (why || it.explanation) ? h('small', {}, why || it.explanation) : null),
      h('button', { className: 'btn', onclick: () => { if (R.hearts <= 0) return fail(); R.pos++; step(); } }, 'Weiter')));
    const bar = overlay().querySelector('.ln-bar i'); if (bar) bar.style.width = R.done / Math.max(1, R.total) * 100 + '%';
    const hh = overlay().querySelector('.ln-hearts'); if (hh) hh.textContent = '❤ ' + R.hearts;
  }

  function check() {
    if (!R || R.checked) return;
    const it = R.items[R.pos]; let ok = false, sol = '';
    const v = $('ln-in')?.value || '';
    if (it.type === 'mc' || it.type === 'scenario') {
      ok = it._o[R.sel]?.i === it.answer; sol = it.options[it.answer];
      overlay().querySelectorAll('.ln-opt').forEach((o, n) => { o.classList.remove('sel'); if (it._o[n].i === it.answer) o.classList.add('ok'); else if (n === R.sel) o.classList.add('no'); });
    } else if (it.type === 'tf') {
      ok = (R.sel === 0) === it.answer; sol = it.answer ? 'Richtig' : 'Falsch';
      overlay().querySelectorAll('.ln-opt').forEach((o, n) => { o.classList.remove('sel'); if ((n === 0) === it.answer) o.classList.add('ok'); else if (n === R.sel) o.classList.add('no'); });
    } else if (it.type === 'bug') {
      const w = (it._w || [])[R.sel];
      ok = !!(w && w.bad);
      sol = `„${it.error}“ → ${it.fix}`;
      const spans = overlay().querySelectorAll('.ln-w');
      spans.forEach((s, n) => { s.classList.remove('sel'); if (it._w[n].bad) s.classList.add('ok'); else if (n === R.sel) s.classList.add('no'); });
    } else if (it.type === 'puzzle') {
      ok = (it._placed || []).every((n, k) => it._p[n].i === k);
      sol = it.items.join('  →  ');
      overlay().querySelectorAll('.pz-chip').forEach(c => { c.disabled = true; });
    } else {
      ok = [it.answer, ...(it.alternatives || [])].some(a => close(v, a)); sol = it.answer; const i = $('ln-in'); if (i) i.disabled = true;
    }
    grade(ok, sol, it.explanation);
  }

  function fail() {
    const el = overlay();
    G.sfx('lose');
    el.replaceChildren(h('div', { className: 'ln-body ln-big' },
      h('div', { className: 'ln-e' }, '💔'),
      h('h1', {}, 'Keine Herzen mehr'),
      h('p', {}, 'Lies die Karten nochmal und versuch es erneut.'),
      h('button', { className: 'btn', style: 'width:100%;margin-top:14px', onclick: closeLesson }, 'Zurück zum Lernpfad')));
  }

  // ---------- Boss-Fight (Kapitel-Abschluss) ----------
  function bossStep() {
    if (!R.bossQ || !R.bossQ.length) { R.pos++; return step(); }
    shell([h('div', { id: 'ln-boss' })],
      [h('div', { className: 'ln-fm' },
        h('b', {}, '☠️ Boss-Fight'),
        h('div', { className: 'mut' }, 'Richtige Treffer machen Schaden – Serien verdoppeln ihn.')),
      h('span', { className: 'mut' }, 'Halte durch!')]);
    R.mini = true;
    G.sfx('hurt');
    const st = R;
    G.boss($('ln-boss'), { questions: R.bossQ, maxHearts: 5, name: R.bossName, onCombo: n => { if (R === st) { R.combo = n; updCombo(); } } })
      .then(res => {
        if (R !== st) return;
        R.mini = false;
        if (!res.win) { R.hearts = 0; return fail(); }
        R.xp += 30;
        R.pos++; step();
      });
  }

  // ---------- Bonus-Runde: Begriffe-Catcher ----------
  function mutate(t, src) {
    const forms = [
      s => s.replace(/\d/, m => String((+m + 1) % 10)),
      s => s.replace(/(\w)(\w)/, (m, a, b) => b + a),
      s => s.replace(/(en|ung|heit|keit)$/, 'er'),
      s => s.replace(/e$/, 'er'),
      s => s.replace(/t$/, 'd'),
      s => s + 'ung'
    ];
    for (const f of forms) {
      let n = ''; try { n = f(t); } catch { }
      if (n && n !== t && n.length >= 4 && n.length <= 30 && !src.includes(n.toLowerCase())) return n;
    }
    return null;
  }

  function catcherItems(c) {
    if (!c) return [];
    const src = String(c.source || '').toLowerCase();
    const real = [];
    const push = t => {
      t = String(t || '').trim();
      if (t.length >= 4 && t.length <= 30 && src.includes(t.toLowerCase()) && !real.includes(t)) real.push(t);
    };
    (c.lessons || []).forEach(l => (l.cards || []).forEach(cd => { push(cd.title); push(cd.key); }));
    if (real.length < 8) {
      const freq = new Map();
      (String(c.source).match(/[\p{L}][\p{L}-]{4,}/gu) || []).forEach(w => { const k = w.toLowerCase(); freq.set(k, (freq.get(k) || 0) + 1); });
      [...freq.entries()]
        .filter(([w, n]) => n >= 2 && !/^(dass|nicht|oder|werden|diese|dieser|diesen|zwischen|über|unter|welche|werden|müssen|kann|auch)/.test(w))
        .sort((a, b) => b[1] - a[1]).slice(0, 24).forEach(([w]) => push(w.charAt(0).toUpperCase() + w.slice(1)));
    }
    const reals = shuffle(real).slice(0, 6);
    const fakes = reals.map(t => mutate(t, src)).filter(Boolean);
    return shuffle([...reals.map(t => ({ text: t, real: true })), ...fakes.map(t => ({ text: t, real: false }))]).slice(0, 10);
  }

  function playCatcher(course, opts = {}) {
    const items = catcherItems(course);
    if (!items.length) { toast('Zu wenig Stoff für eine Catcher-Runde.'); return Promise.resolve(null); }
    R = { mini: true, combo: 0, checked: true, done: 0, total: 1, hearts: 5, pos: 0, items: [], i: -1, xp: 0, mis: 0, best: 0 };
    overlay().hidden = false;
    shell([h('h2', {}, '🎮 Begriffe-Catcher'),
      h('p', { className: 'ln-hint' }, 'Begriffe fallen – wähle mit ← → oder Klick die richtige Box: Steht das im Stoff oder ist es erfunden?'),
      h('div', { id: 'ln-ct' })],
    [h('span', { className: 'ln-fm' }), h('button', { className: 'btn ghost', onclick: closeLesson }, 'Fertig')]);
    const st = R;
    return G.catcher($('ln-ct'), { items }).then(res => {
      if (R === st) R.mini = false;
      let gained = 0;
      if (res && opts.xp && res.score >= Math.ceil(res.total * 0.6)) { gained = opts.xp; P.xp += opts.xp; saveP(); }
      if (opts.close !== false && R === st) closeLesson();
      if (res) toast(`${res.score}/${res.total} richtig${gained ? ` · +${gained} XP` : ''}`);
      return res;
    });
  }

  function bonusStep() {
    const c = curCourse();
    shell([h('div', { className: 'ln-goal' },
      h('span', { className: 'mut' }, 'Bonus'),
      h('h2', {}, '🏆 Boss besiegt!'),
      h('p', { className: 'ln-text' }, 'Noch eine Runde? Fang die Begriffe, bevor sie den Boden erreichen.'))],
    [h('button', { className: 'btn ghost', onclick: () => { R.pos++; step(); } }, 'Zur Belohnung'),
    h('button', { className: 'btn', onclick: play }, '🎮 Bonus-Runde (+20 XP)')]);
    function play() {
      const items = catcherItems(c);
      if (!items.length) { R.pos++; step(); return; }
      shell([h('h2', {}, '🎮 Begriffe-Catcher'),
        h('p', { className: 'ln-hint' }, '← → oder 1/2 wählen: Steht das im Stoff oder ist es erfunden?'),
        h('div', { id: 'ln-ct' })],
      [h('span', { className: 'ln-fm' }), h('span', { className: 'mut' }, 'Fange!')]);
      R.mini = true;
      const st = R;
      G.catcher($('ln-ct'), { items }).then(res => {
        if (R !== st) return;
        R.mini = false;
        if (res && res.score >= Math.ceil(res.total * 0.6)) { R.xp += 20; G.sfx('level'); }
        R.pos++; step();
      });
    }
  }

  function finish() {
    const c = curCourse();
    const xp = R.xp + 20 + (R.mis ? 0 : 10), stars = R.mis === 0 ? 3 : R.mis <= 2 ? 2 : 1;
    if (P.last_day !== day()) { P.streak = P.last_day === day(new Date(Date.now() - 864e5)) ? P.streak + 1 : 1; P.last_day = day(); }
    P.xp += xp; P.done[c.id] = P.done[c.id] || {}; P.done[c.id][R.i] = Math.max(stars, P.done[c.id][R.i] || 0);
    saveP();
    const goal = c.lessons[R.i] && c.lessons[R.i].goal;
    const el = overlay();
    el.replaceChildren(h('div', { className: 'ln-body ln-big' },
      h('div', { className: 'ln-e' }, '🎉'),
      h('h1', {}, 'Lektion geschafft!'),
      h('p', { className: 'ln-xp' }, '⭐'.repeat(stars)),
      h('p', {}, `⚡ +${xp} XP · 🔥 ${streak()} Tag${streak() === 1 ? '' : 'e'}`),
      R.best >= 2 ? h('p', { className: 'mut' }, `🔥 Beste Serie: ${R.best}x`) : null,
      goal ? h('p', { className: 'mut', style: 'max-width:420px' }, '🎯 ' + goal) : null,
      h('button', { className: 'btn', style: 'width:100%;margin-top:14px', onclick: closeLesson }, 'Weiter')));
  }

  // ---------- Ansicht ----------
  V.learn = {
    title: 'Kurse',
    render: () => {
      refreshIfNeeded();
      return LV.mode === 'new' ? newView() : LV.mode === 'tutor' ? tutorView() : pathView();
    }
  };

  // Dashboard-Karte
  const _hr = V.home.render;
  V.home.render = D => {
    const n = _hr(D);
    try {
      const c = courses[0]; if (!c) return n;
      const bento = n.find(x => x && x.classList && x.classList.contains('bento'));
      if (!bento) return n;
      const done = P.done[c.id] || {}, next = c.lessons.findIndex((_, i) => !(i in done));
      bento.append(h('div', { className: 'card' },
        h('div', { className: 'row' }, h('h2', {}, 'Kurse'), h('button', { className: 'btn tonal', onclick: () => { LV.mode = 'path'; LV.course = c.id; go('learn'); } }, 'Öffnen')),
        h('p', { className: next < 0 ? 'mut' : '' }, next < 0 ? 'Alle Lektionen geschafft 🎉' : `Weiter mit „${c.lessons[next].title}“`),
        h('span', { className: 'mut' }, `⚡ ${P.xp} XP · 🔥 ${streak()} Tage`)));
    } catch { }
    return n;
  };

  // Navigation
  if (!NAV.some(n => n[0] === 'learn')) {
    const i = NAV.findIndex(n => n[0] === 'plan');
    NAV.splice(i >= 0 ? i + 1 : 4, 0, ['learn', picon('learn'), 'Kurse']);
  }
  if (!$('shell').hidden) { $('nav').replaceChildren(...NAV.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l)))); [...$('nav').children].forEach(b => b.classList.toggle('on', b.id === 'n-' + view)); }

  // Tastatur in Lektionen
  document.addEventListener('keydown', e => {
    if (!R) return;
    if (R.mini) {                                   // Mini-Games: Pfeiltasten & Ziffern
      const it = R.items[R.pos];
      if (it && it.type === 'swipe' && it._swipe) {
        if (e.key === 'ArrowLeft') { it._swipe.bF.click(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { it._swipe.bT.click(); e.preventDefault(); }
      } else if (/^[1-4]$/.test(e.key)) {
        const o = document.querySelectorAll('#ln-boss .ln-opt')[+e.key - 1];
        if (o && !o.disabled) { o.click(); e.preventDefault(); }
      }
      return;
    }
    const it = R.items[R.pos], a = document.activeElement, go1 = $('ln-go');
    if (/^[1-4]$/.test(e.key) && it?.k === 'ex' && !R.checked && a && a.tagName !== 'INPUT' && a.tagName !== 'TEXTAREA' && overlay().querySelectorAll('.ln-opt')[e.key - 1]) return pick(e.key - 1);
    if (e.key === 'Enter' && go1 && !go1.disabled && (a?.tagName !== 'TEXTAREA' || e.ctrlKey)) { e.preventDefault(); go1.click(); }
  });

  // KI-Nutzung zusätzlich eingeklappt in den Optionen
  const _set = V.set.render;
  V.set.render = (...a) => {
    const n = _set(...a);
    try {
      refreshIfNeeded();
      const box = h('details', { className: 'card' },
        h('summary', { style: 'cursor:pointer;font-weight:700' }, 'KI-Nutzung (Kurse)'),
        h('p', { className: 'mut', style: 'margin:8px 0 10px' }, '80.000 Tokens pro Konto. Der API-Key liegt nur im Cloudflare-Worker.'),
        quotaBar(AI.usage()),
        h('button', { className: 'btn ghost', style: 'width:100%;margin-top:10px', onclick: async () => { try { await AI.refreshQuota(); go('set'); } catch (e) { toast(String(e.message || e)); } } }, 'Aktualisieren'));
      const i = n.findIndex(x => x && x.textContent && x.textContent.includes('Gefahrenzone'));
      n.splice(i >= 0 ? i : Math.max(0, n.length - 1), 0, box);
    } catch { }
    return n;
  };

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { const b = $('blocked'); if (b) b.hidden = true; }
  });

  window.studyitLearn = {
    state: () => ({ courses: courses.length, xp: P.xp, streak: streak() }),
    startLesson,
    _test: { get R() { return R; }, jump: n => { if (R) { R.pos = n; step(); } } }
  };
})();
