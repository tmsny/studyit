// KI-Kurse: Lernpfad aus eigenem Stoff (DeepSeek), Lektionen, Übungen, Tutor, XP/Streak.
// Logik aus dem Studity-Projekt, Oberfläche im StudyIt-Stil.
(() => {
  const AI = window.studyitAI;
  if (!AI) return;
  const CKEY = 'si.courses', PKEY = 'si.learnprog';
  let courses = ls(CKEY, []);
  if (!Array.isArray(courses)) courses = [];
  let P = Object.assign({ xp: 0, streak: 0, last_day: null, done: {} }, ls(PKEY, {}));
  let LV = { mode: 'path', course: courses[0]?.id || null, text: '', n: 3, chat: [], sending: false };
  let R = null;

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

  function startLesson(i) {
    const c = curCourse(); if (!c) return;
    const L = c.lessons[i], cd = L.cards || [];
    const exs = (L.exercises || []).filter(e => ['mc', 'tf', 'cloze'].includes(e.type));
    const items = [];
    if (L.goal) items.push({ k: 'intro', goal: L.goal, title: L.title });
    if (cd[0]) items.push({ k: 'card', ...cd[0] });
    exs.forEach((e, j) => {
      items.push({ k: 'ex', ...e });
      const card = cd[Math.floor((j + 1) / 3)];
      if ((j + 1) % 3 === 0 && card) items.push({ k: 'card', ...card });
    });
    R = { i, items, pos: 0, hearts: 5, xp: 0, mis: 0, done: 0, total: exs.length, sel: null, checked: false };
    overlay().hidden = false;
    step();
  }

  function shell(body, foot) {
    const el = overlay();
    el.replaceChildren(
      h('div', { className: 'ln-top' },
        h('button', { className: 'ln-x', onclick: () => { if (confirm('Lektion abbrechen?')) closeLesson(); } }, '✕'),
        h('div', { className: 'ln-bar' }, h('i', { style: `width:${R.done / Math.max(1, R.total) * 100}%` })),
        h('b', { className: 'ln-hearts' }, `❤ ${R.hearts}`)),
      h('div', { className: 'ln-body' }, body),
      h('div', { className: 'ln-foot', id: 'ln-foot' }, h('div', { className: 'ln-fi' }, foot)));
  }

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
    let body;
    if (it.type === 'mc') {
      it._o = it.options.map((t, i) => ({ t, i })).sort(() => Math.random() - 0.5);
      body = [h('h2', {}, it.question), ...it._o.map((o, n) => h('button', { className: 'ln-opt', 'data-n': n, onclick: () => pick(n) },
        h('span', { className: 'ln-k' }, String(n + 1)), o.t))];
    } else if (it.type === 'tf') {
      body = [h('h2', {}, 'Richtig oder falsch?'), h('p', { className: 'ln-text' }, it.statement),
        ...['Richtig', 'Falsch'].map((t, n) => h('button', { className: 'ln-opt', 'data-n': n, onclick: () => pick(n) }, h('span', { className: 'ln-k' }, String(n + 1)), t))];
    } else {
      const parts = it.text.split('____');
      body = [h('h2', {}, 'Fülle die Lücke'),
        h('p', { className: 'ln-cloze' }, parts[0], h('input', { className: 'ln-gap', id: 'ln-in', autocomplete: 'off' }), parts[1] || '')];
    }
    shell(body, [h('span', { className: 'ln-fm' }), h('button', { className: 'btn', id: 'ln-go', disabled: true, onclick: check }, 'Prüfen')]);
    overlay().querySelectorAll('.ln-opt').forEach(o => { /* click via inline */ });
    const inp = $('ln-in');
    if (inp) { inp.oninput = () => { const b = $('ln-go'); if (b) b.disabled = !inp.value.trim(); }; inp.focus(); }
  }

  function pick(n) {
    if (!R || R.checked) return;
    R.sel = n;
    overlay().querySelectorAll('.ln-opt').forEach((o, i) => o.classList.toggle('sel', i === n));
    const b = $('ln-go'); if (b) b.disabled = false;
  }

  function check() {
    if (!R || R.checked) return;
    const it = R.items[R.pos]; let ok = false, sol = '';
    const v = $('ln-in')?.value || '';
    if (it.type === 'mc') {
      ok = it._o[R.sel]?.i === it.answer; sol = it.options[it.answer];
      overlay().querySelectorAll('.ln-opt').forEach((o, n) => { o.classList.remove('sel'); if (it._o[n].i === it.answer) o.classList.add('ok'); else if (n === R.sel) o.classList.add('no'); });
    } else if (it.type === 'tf') {
      ok = (R.sel === 0) === it.answer; sol = it.answer ? 'Richtig' : 'Falsch';
      overlay().querySelectorAll('.ln-opt').forEach((o, n) => { o.classList.remove('sel'); if ((n === 0) === it.answer) o.classList.add('ok'); else if (n === R.sel) o.classList.add('no'); });
    } else {
      ok = [it.answer, ...(it.alternatives || [])].some(a => close(v, a)); sol = it.answer; const i = $('ln-in'); if (i) i.disabled = true;
    }
    R.checked = true;
    if (ok) { R.xp += 10; R.done++; } else { R.hearts--; R.mis++; if (it.retried) R.done++; else R.items.push({ ...it, retried: true }); }
    const f = $('ln-foot'); f.className = 'ln-foot ' + (ok ? 'ok' : 'no');
    f.replaceChildren(h('div', { className: 'ln-fi' },
      h('div', { className: 'ln-fm' },
        h('b', {}, ok ? '✓ Richtig! +10 XP' : '✗ Nicht ganz'),
        ok ? null : h('div', {}, 'Lösung: ' + sol),
        it.explanation ? h('small', {}, it.explanation) : null),
      h('button', { className: 'btn', onclick: () => { if (R.hearts <= 0) return fail(); R.pos++; step(); } }, 'Weiter')));
    const bar = overlay().querySelector('.ln-bar i'); if (bar) bar.style.width = R.done / Math.max(1, R.total) * 100 + '%';
    const hh = overlay().querySelector('.ln-hearts'); if (hh) hh.textContent = '❤ ' + R.hearts;
  }

  function fail() {
    const el = overlay();
    el.replaceChildren(h('div', { className: 'ln-body ln-big' },
      h('div', { className: 'ln-e' }, '💔'),
      h('h1', {}, 'Keine Herzen mehr'),
      h('p', {}, 'Lies die Karten nochmal und versuch es erneut.'),
      h('button', { className: 'btn', style: 'width:100%;margin-top:14px', onclick: closeLesson }, 'Zurück zum Lernpfad')));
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

  window.studyitLearn = { state: () => ({ courses: courses.length, xp: P.xp, streak: streak() }), startLesson };
})();
