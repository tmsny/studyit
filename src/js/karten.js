// Karteikarten (Spaced Repetition): Stapel, Lernen, Verwalten, Import (CSV/Text/Anki), Export. Offline in IndexedDB, Sync über sync.js.
// Hängt sich in app.js ein (Tab, Dashboard-Karte) – bestehender Code bleibt unverändert.
(() => {
  const KS = Object.assign({ newPerDay: 20 }, ls('si.karten', {}));
  const store = { decks: new Map(), cards: new Map(), loaded: false, rev: 0 };
  const FRONT_MAX = 2000, BACK_MAX = 3000, MAX_IMPORT = 5000;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const ui = { mode: 'list', deck: null, shown: false, last: null, cur: null, q: '', limit: 100, timer: null };

  // ---------- Speicher (IndexedDB, Schreiben gebündelt) ----------
  let dbp = null;
  const openDB = () => dbp ||= new Promise((res, rej) => { const r = indexedDB.open('studyit-cards', 1); r.onupgradeneeded = () => { r.result.createObjectStore('cards', { keyPath: 'id' }); r.result.createObjectStore('decks', { keyPath: 'id' }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const dirtyC = new Set(), dirtyD = new Set(); let flushT = null;
  async function flush() {
    clearTimeout(flushT); flushT = null; if (!dirtyC.size && !dirtyD.size) return;
    const cs = [...dirtyC], ds = [...dirtyD]; dirtyC.clear(); dirtyD.clear();
    try {
      const db = await openDB();
      await new Promise((res, rej) => {
        const t = db.transaction(['cards', 'decks'], 'readwrite'), sc = t.objectStore('cards'), sd = t.objectStore('decks');
        for (const id of cs) { const c = store.cards.get(id); if (c) sc.put(c); else sc.delete(id); }
        for (const id of ds) { const d = store.decks.get(id); if (d) sd.put(d); else sd.delete(id); }
        t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
      });
    } catch (e) { toast('Karten konnten nicht gespeichert werden (' + ((e && e.name) || e) + ')'); }
  }
  const flushSoon = () => { if (!flushT) flushT = setTimeout(flush, 60); };
  addEventListener('pagehide', flush); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  const bump = () => { store.rev++; };
  const saveCards = list => { for (const c of list) { store.cards.set(c.id, c); dirtyC.add(c.id); } bump(); flushSoon(); };
  const removeCards = ids => { for (const id of ids) { store.cards.delete(id); dirtyC.add(id); } bump(); flushSoon(); };
  const saveDeck = d => { store.decks.set(d.id, d); dirtyD.add(d.id); bump(); flushSoon(); };
  const removeDeck = id => { removeCards([...store.cards.values()].filter(c => c.deck === id).map(c => c.id)); store.decks.delete(id); dirtyD.add(id); bump(); flushSoon(); };
  let readyRes; const ready = new Promise(r => readyRes = r);
  (async () => {
    try { const db = await openDB(), get = n => new Promise((res, rej) => { const q = db.transaction(n).objectStore(n).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      for (const d of await get('decks')) store.decks.set(d.id, d); for (const c of await get('cards')) store.cards.set(c.id, c); } catch (e) { toast('Karten konnten nicht geladen werden'); }
    store.loaded = true; bump(); readyRes(); rerender();
  })();

  // ---------- Hilfen ----------
  const lim = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
  const looksHtml = s => /<[a-z][\s\S]*>/i.test(s);
  const clean = s => { s = String(s ?? '').trim(); if (!looksHtml(s)) return s; const d = document.createElement('div'); d.append(...htmlToNodes(s)); return d.innerHTML.trim(); };   // nur sichere Tags
  const CZ = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
  function faces(c) {
    if (c.kind !== 'c') return { q: c.front, a: c.back };
    const q = c.front.replace(CZ, (_, n, a, hint) => +n === c.ord ? `<b>[${hint || '…'}]</b>` : a), a = c.front.replace(CZ, (_, n, a) => +n === c.ord ? `<b>${a}</b>` : a);
    return { q, a: a + (c.back ? '<br><br>' + c.back : '') };
  }
  const plain = s => { const d = document.createElement('div'); d.append(...richText(s)); return d.textContent.replace(/\s+/g, ' ').trim(); };
  const byDeck = id => [...store.cards.values()].filter(c => c.deck === id);
  const groups = () => { const m = new Map(); for (const c of store.cards.values()) { if (!m.has(c.deck)) m.set(c.deck, []); m.get(c.deck).push(c); } return m; };
  const sortedDecks = () => [...store.decks.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const findDeck = name => [...store.decks.values()].find(d => d.name.toLowerCase() === name.toLowerCase());
  const getDeck = name => { let d = findDeck(name); if (!d) { d = { id: 'd' + uid(), name }; saveDeck(d); } return d; };
  const newCard = (deck, f) => ({ id: 'c' + uid() + Math.random().toString(36).slice(2, 4), deck, kind: 'b', front: '', back: '', ord: 0, nid: '', mod: Date.now(), ...SRS.fresh(), ...f });
  const dueText = c => c.type === 0 ? 'Neu' : c.type === 2 ? (c.due < SRS.startOfDay(Date.now()) + SRS.DAY ? 'fällig' : 'in ' + Math.max(1, Math.round((c.due - SRS.startOfDay(Date.now())) / SRS.DAY)) + ' T') : 'lernt';
  const rerender = () => { clearTimeout(ui.timer); if (view === 'cards') $('main').replaceChildren(...V.cards.render()); };
  const totals = () => { let neu = 0, learn = 0, due = 0; for (const [, list] of groups()) { const c = SRS.counts(list, Date.now(), KS.newPerDay); neu += c.neu; learn += c.learn; due += c.due; } return { neu, learn, due, all: neu + learn + due }; };
  const busy = () => ui.mode === 'study' || $('sheet').open;

  // ---------- Übersicht ----------
  function listView() {
    const decks = sortedDecks(), by = groups(), t = totals();
    const out = [T('Karten'), h('div', { className: 'row', style: 'margin-bottom:12px;flex-wrap:wrap;gap:8px' }, h('button', { className: 'btn tonal', onclick: () => importSheet() }, 'Importieren'), h('button', { className: 'btn', onclick: newDeckSheet }, '+ Stapel'))];
    if (!decks.length) { out.push(h('div', { className: 'card' }, h('h2', {}, 'Noch keine Karten'), h('p', { className: 'mut' }, 'Lege einen Stapel an oder importiere Karten aus Anki, CSV oder Text.'), h('button', { className: 'btn', onclick: newDeckSheet }, 'Ersten Stapel anlegen'))); return out; }
    out.push(h('div', { className: 'card' }, h('div', { className: 'row' }, h('div', {}, h('h2', {}, t.all ? `${t.all} Karten heute` : 'Alles erledigt'), h('span', { className: 'mut' }, `Neu ${t.neu} · Lernen ${t.learn} · Fällig ${t.due}`)), h('div', { className: 'gavg' }, String(t.all)))));
    for (const d of decks) {
      const list = by.get(d.id) || [], c = SRS.counts(list, Date.now(), KS.newPerDay), n = c.neu + c.learn + c.due;
      out.push(h('div', { className: 'card' }, h('div', { className: 'row' }, h('div', {}, h('h2', {}, d.name), h('span', { className: 'mut' }, `${list.length} Karten`)),
        h('div', { className: 'wrap' }, h('span', { className: 'pill p' }, `Neu ${c.neu}`), h('span', { className: 'pill' }, `Lernen ${c.learn}`), h('span', { className: 'pill tc' }, `Fällig ${c.due}`))),
        h('div', { className: 'row', style: 'margin-top:12px;gap:8px' }, h('button', { className: 'btn' + (n ? '' : ' tonal'), style: 'flex:1', onclick: () => { ui.mode = 'study'; ui.deck = d.id; ui.shown = false; ui.last = null; rerender(); } }, n ? 'Lernen' : 'Fertig – trotzdem ansehen'),
          h('button', { className: 'btn ghost', onclick: () => { ui.mode = 'manage'; ui.deck = d.id; ui.q = ''; ui.limit = 100; rerender(); } }, 'Verwalten'))));
    }
    out.push(h('div', { className: 'row', style: 'margin:6px 4px' }, h('span', { className: 'mut' }, 'Neue Karten pro Tag'), h('div', { className: 'seg' }, [5, 10, 20, 50].map(n => h('button', { className: KS.newPerDay === n ? 'on' : '', onclick: () => { KS.newPerDay = n; save('si.karten', KS); rerender(); } }, String(n))))));
    return out;
  }
  function newDeckSheet() {
    const f = h('form', {}, h('h2', {}, 'Neuer Stapel'), h('input', { name: 'name', placeholder: 'Name (z. B. Biologie – Zelle)', required: true, maxLength: 60 }), h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Anlegen'));
    f.onsubmit = e => { e.preventDefault(); const name = f.name.value.trim(); if (!name) return; if (findDeck(name)) { toast('Diesen Stapel gibt es schon'); return; } const d = getDeck(name); $('sheet').close(); ui.mode = 'manage'; ui.deck = d.id; ui.q = ''; rerender(); addSheet(d.id); };
    sheet(f);
  }

  // ---------- Lernen ----------
  function studyView() {
    const deck = store.decks.get(ui.deck); if (!deck) { ui.mode = 'list'; return listView(); }
    const list = byDeck(deck.id), now = Date.now(), cnt = SRS.counts(list, now, KS.newPerDay), n = SRS.pickNext(list, now, KS.newPerDay);
    const top = h('div', { className: 'row', style: 'margin-bottom:12px' }, h('button', { className: 'btn ghost', onclick: () => { ui.mode = 'list'; rerender(); } }, '‹ Zurück'),
      h('div', { className: 'wrap' }, h('span', { className: 'pill p' }, `Neu ${cnt.neu}`), h('span', { className: 'pill' }, `Lernen ${cnt.learn}`), h('span', { className: 'pill tc' }, `Fällig ${cnt.due}`)));
    if (!n.card) {
      ui.cur = null;
      const wait = n.nextLearn ? Math.max(1, Math.ceil((n.nextLearn - now) / 6e4)) : 0;
      if (wait) ui.timer = setTimeout(rerender, Math.min(wait * 6e4, 30000));
      return [top, h('div', { className: 'card kc' }, h('h2', {}, wait ? 'Kurze Pause' : 'Geschafft!'), h('p', { className: 'mut' }, wait ? `Die nächste Karte kommt in ${wait} Min.` : `Für „${deck.name}“ ist heute nichts mehr offen.`),
        wait ? h('button', { className: 'btn tonal', onclick: rerender }, 'Aktualisieren') : h('button', { className: 'btn', onclick: () => { ui.mode = 'list'; rerender(); } }, 'Zur Übersicht')),
        ui.last && h('button', { className: 'btn ghost', onclick: undo }, '↶ Letzte Antwort rückgängig')];
    }
    const c = n.card; ui.cur = c.id; const f = faces(c), prev = SRS.preview(c, now);
    const side = (s, cls) => h('div', { className: 'rich ' + (cls || '') }, richText(s));
    const out = [top, h('div', { className: 'card kc' }, side(f.q), ui.shown && h('div', { className: 'ans' }, side(f.a)))];
    if (!ui.shown) out.push(h('button', { className: 'btn kbig', onclick: () => { ui.shown = true; rerender(); } }, 'Antwort zeigen'));
    else out.push(h('div', { className: 'kgrid' }, [['Nochmal', 'k1'], ['Schwer', 'k2'], ['Gut', 'k3'], ['Leicht', 'k4']].map(([l, cls], i) => h('button', { className: cls, onclick: () => rate(i + 1) }, l, h('small', {}, prev[i])))));
    if (ui.last) out.push(h('button', { className: 'btn ghost', style: 'margin-top:10px', onclick: undo }, '↶ Rückgängig'));
    return out;
  }
  function rate(r) {
    const c = store.cards.get(ui.cur); if (!c) return;
    ui.last = { prev: { ...c } }; saveCards([{ ...c, ...SRS.answer(c, r, Date.now()) }]); ui.shown = false; rerender();
  }
  function undo() { if (!ui.last) return; saveCards([ui.last.prev]); ui.last = null; ui.shown = false; rerender(); }
  document.addEventListener('keydown', e => {
    if (view !== 'cards' || ui.mode !== 'study' || $('sheet').open || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) return;
    if ((e.key === ' ' || e.key === 'Enter') && !ui.shown && ui.cur) { e.preventDefault(); ui.shown = true; rerender(); }
    else if (ui.shown && /^[1-4]$/.test(e.key)) rate(+e.key);
    else if (e.key === 'Backspace' || (e.key === 'z' && false)) undo();
  });

  // ---------- Verwalten ----------
  function manageView() {
    const deck = store.decks.get(ui.deck); if (!deck) { ui.mode = 'list'; return listView(); }
    const all = byDeck(deck.id), q = ui.q.trim().toLowerCase();
    const rows = all.filter(c => !q || (plain(c.front) + ' ' + plain(c.back)).toLowerCase().includes(q)).sort((a, b) => a.mod - b.mod || (a.id < b.id ? -1 : 1));
    const search = h('input', { type: 'search', placeholder: 'Karten durchsuchen …', value: ui.q, oninput: e => { ui.q = e.target.value; ui.limit = 100; const pos = e.target.selectionStart; rerender(); const s = $('main').querySelector('input[type=search]'); s.focus(); s.setSelectionRange(pos, pos); } });
    return [h('button', { className: 'btn ghost', style: 'margin-bottom:8px', onclick: () => { ui.mode = 'list'; rerender(); } }, '‹ Stapel'), h('h1', { className: 'display' }, deck.name),
      h('div', { className: 'row', style: 'margin-bottom:12px;flex-wrap:wrap;gap:8px' }, h('button', { className: 'btn', onclick: () => addSheet(deck.id) }, '+ Karte'), h('button', { className: 'btn tonal', onclick: () => importSheet(deck.id) }, 'Importieren'),
        h('button', { className: 'btn tonal', onclick: () => exportSheet(deck) }, 'Exportieren'), h('button', { className: 'btn ghost', onclick: () => deckSheet(deck) }, '⋯')),
      search, h('p', { className: 'mut' }, `${rows.length} von ${all.length} Karten`),
      h('div', { className: 'card' }, rows.length ? rows.slice(0, ui.limit).map(c => h('div', { className: 'item', style: 'cursor:pointer', onclick: () => editSheet(c.id) }, h('div', { style: 'min-width:0' }, h('b', { className: 'kcl' }, plain(faces(c).q) || '—'), h('div', { className: 'mut kcl' }, plain(faces(c).a))), h('span', { className: 'pill' + (c.type === 0 ? ' p' : c.type === 2 && c.due < SRS.startOfDay(Date.now()) + SRS.DAY ? ' tc' : '') }, dueText(c)))) : h('p', { className: 'mut' }, all.length ? 'Keine Treffer' : 'Noch keine Karten – tippe auf „+ Karte“.')),
      rows.length > ui.limit && h('button', { className: 'btn ghost', style: 'width:100%', onclick: () => { ui.limit += 200; rerender(); } }, `Mehr anzeigen (${rows.length - ui.limit})`)];
  }
  function deckSheet(deck) {
    const name = h('input', { value: deck.name, maxLength: 60 });
    sheet(h('h2', {}, 'Stapel'), name, h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: () => { const n = name.value.trim(); if (n) { saveDeck({ ...deck, name: n }); $('sheet').close(); rerender(); } } }, 'Umbenennen'),
      h('button', { className: 'btn ghost', style: 'width:100%;margin-top:8px', onclick: () => { const ids = byDeck(deck.id).map(c => c.id); saveCards(ids.map(id => { const c = store.cards.get(id); return { ...c, ...SRS.fresh() }; })); $('sheet').close(); toast('Lernstand zurückgesetzt'); rerender(); } }, 'Lernstand zurücksetzen'),
      h('button', { className: 'btn danger', style: 'width:100%;margin-top:8px', onclick: () => sheet(h('h2', {}, `„${deck.name}“ löschen?`), h('p', {}, `Der Stapel und seine ${byDeck(deck.id).length} Karten werden gelöscht (auch auf deinen anderen Geräten).`), h('button', { className: 'btn danger', style: 'width:100%', onclick: () => { removeDeck(deck.id); $('sheet').close(); ui.mode = 'list'; rerender(); } }, 'Ja, löschen')) }, 'Stapel löschen'));
  }
  function addSheet(deckId) {
    let mode = 'b', added = 0;
    const front = h('textarea', { rows: 3, placeholder: 'Vorderseite (Frage)', maxLength: FRONT_MAX }), back = h('textarea', { rows: 3, placeholder: 'Rückseite (Antwort)', maxLength: BACK_MAX }), cloze = h('textarea', { rows: 4, placeholder: 'Text mit Lücken: Der {{c1::Zellkern}} enthält die {{c2::DNA}}.', maxLength: FRONT_MAX }), extra = h('textarea', { rows: 2, placeholder: 'Zusatz (optional)', maxLength: BACK_MAX });
    const rev = h('input', { type: 'checkbox' }), info = h('div', { className: 'mut' });
    const bBox = h('div', {}, front, back, h('label', { className: 'mut', style: 'display:flex;gap:10px;align-items:center;margin-top:6px' }, rev, 'Auch umgekehrt (Rückseite → Vorderseite)')), cBox = h('div', {}, cloze, extra, h('button', { type: 'button', className: 'btn tonal', style: 'margin-top:6px', onclick: () => { const s = cloze.selectionStart, e = cloze.selectionEnd; if (s === e) { toast('Markiere zuerst ein Wort im Text'); return; } const n = Math.max(0, ...clozeNums(cloze.value)) + 1; cloze.setRangeText(`{{c${n}::${cloze.value.slice(s, e)}}}`, s, e, 'end'); cloze.focus(); } }, '＋ Lücke aus Markierung')); cBox.hidden = true;
    const seg = h('div', { className: 'seg', style: 'margin:8px 0' }, [['b', 'Frage & Antwort'], ['c', 'Lückentext']].map(([v, l]) => h('button', { type: 'button', className: v === mode ? 'on' : '', onclick: e => { mode = v; bBox.hidden = v === 'c'; cBox.hidden = v === 'b'; [...seg.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, l)));
    const clozeNums = s => [...new Set([...s.matchAll(/\{\{c(\d+)::/g)].map(m => +m[1]))].sort((a, b) => a - b);
    const add = keep => {
      const list = [];
      if (mode === 'b') { const f = clean(front.value), b = clean(back.value); if (!f || !b) { toast('Vorder- und Rückseite ausfüllen'); return false; } list.push(newCard(deckId, { front: lim(f, FRONT_MAX), back: lim(b, BACK_MAX) })); if (rev.checked) list.push(newCard(deckId, { front: lim(b, FRONT_MAX), back: lim(f, BACK_MAX), mod: Date.now() + 1 })); }
      else { const t = clean(cloze.value), nums = clozeNums(t); if (!nums.length) { toast('Mindestens eine Lücke nötig: {{c1::Wort}}'); return false; } const nid = 'n' + uid(); for (const n of nums) list.push(newCard(deckId, { kind: 'c', front: lim(t, FRONT_MAX), back: lim(clean(extra.value), BACK_MAX), ord: n, nid, mod: Date.now() + n })); }
      saveCards(list); added += list.length; front.value = back.value = cloze.value = extra.value = ''; info.textContent = `✓ ${added} Karte(n) hinzugefügt`; (mode === 'b' ? front : cloze).focus(); rerender(); return true;
    };
    sheet(h('h2', {}, 'Karte hinzufügen'), seg, bBox, cBox, info, h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: () => add() }, 'Hinzufügen'));
    front.focus();
  }
  function editSheet(id) {
    const c = store.cards.get(id); if (!c) return;
    const isC = c.kind === 'c', f = h('textarea', { rows: 4, value: c.front, maxLength: FRONT_MAX }), b = h('textarea', { rows: 4, value: c.back, maxLength: BACK_MAX });
    const save1 = () => { const nf = lim(clean(f.value), FRONT_MAX), nb = lim(clean(b.value), BACK_MAX); if (!nf || (!isC && !nb)) { toast('Bitte ausfüllen'); return; } const upd = isC && c.nid ? byDeck(c.deck).filter(x => x.nid === c.nid) : [c]; saveCards(upd.map(x => ({ ...x, front: nf, back: nb }))); $('sheet').close(); rerender(); };
    sheet(h('h2', {}, 'Karte bearbeiten'), h('label', { className: 'mut' }, isC ? 'Text mit Lücken' : 'Vorderseite', f), h('label', { className: 'mut' }, isC ? 'Zusatz' : 'Rückseite', b),
      h('div', { className: 'mut', style: 'margin-top:6px' }, `Status: ${dueText(c)} · ${c.reps} Wiederholungen · ${c.lapses} Fehler`),
      h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: save1 }, 'Speichern'),
      h('button', { className: 'btn danger', style: 'width:100%;margin-top:8px', onclick: () => { removeCards([c.id]); $('sheet').close(); rerender(); } }, 'Karte löschen'));
  }

  // ---------- Import / Export ----------
  const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Konnte ' + src + ' nicht laden')); document.head.append(s); });
  const loadSql = async () => { if (!window.initSqlJs) await loadScript('vendor/sql-wasm.js'); return window.initSqlJs({ locateFile: f => 'vendor/' + f }); };
  function importSheet(deckId) {
    const file = h('input', { type: 'file', accept: '.apkg,.txt,.csv,.tsv,.tab,text/plain,text/csv' }), paste = h('textarea', { rows: 4, placeholder: '… oder Text einfügen (eine Karte pro Zeile): Vorderseite ; Rückseite' });
    const sel = h('select', {}, h('option', { value: '' }, '— Neuer Stapel —'), sortedDecks().map(d => h('option', { value: d.id, selected: d.id === deckId }, d.name))), nname = h('input', { placeholder: 'Name des neuen Stapels' });
    const prog = h('input', { type: 'checkbox', checked: true }), out = h('div', { className: 'mut', style: 'margin-top:8px;white-space:pre-wrap' }), go1 = h('button', { className: 'btn', style: 'width:100%;margin-top:8px' }, 'Importieren');
    file.onchange = () => { if (file.files[0] && !nname.value) nname.value = file.files[0].name.replace(/\.[^.]+$/, ''); };
    go1.onclick = async () => {
      out.textContent = 'Lese Datei …'; go1.disabled = true;
      try {
        const A = window.studyitAnki, fl = file.files[0], base = Date.now(), made = [], skip = { vorhanden: 0, ausgesetzt: 0, doppelt: 0, leer: 0 }; let decksTouched = new Set();
        if (!fl && !paste.value.trim()) throw new Error('Wähle eine Datei oder füge Text ein');
        const buf = fl ? await fl.arrayBuffer() : null; out.textContent = ''; const isZip = buf && new Uint8Array(buf, 0, 2).join() === '80,75';
        if (isZip) {
          let res; try { res = await A.parseApkg(buf, loadSql); } catch (e) { if (e instanceof A.ModernFormatError) throw new Error('Dieses Anki-Paket ist im neuen Format.\nExportiere in Anki erneut mit Haken bei „Ältere Anki-Versionen unterstützen“ – oder als „Notizen als Klartext (.txt)“.'); throw e; }
          skip.ausgesetzt = res.skipped.suspended; skip.leer = res.skipped.empty;
          res.cards.slice(0, MAX_IMPORT).forEach((p, i) => {
            if (store.cards.has(p.id)) { skip.vorhanden++; return; }
            const d = getDeck(p.deck); decksTouched.add(d.id);
            made.push({ ...newCard(d.id, { id: p.id, kind: p.kind, front: lim(clean(p.front), FRONT_MAX), back: lim(clean(p.back), BACK_MAX), ord: p.ord, nid: p.nid, mod: base + i }), ...(prog.checked ? p.sched : {}) });
          });
          if (res.cards.length > MAX_IMPORT) out.textContent = `Hinweis: Es werden nur die ersten ${MAX_IMPORT} Karten importiert.\n`;
        } else {
          const text = fl ? new TextDecoder('utf-8').decode(buf) : paste.value, r = A.parseTextImport(text), notes = A.rowsToNotes(r.rows, r.meta, { skipHeader: 'auto' });
          if (!notes.length) throw new Error('Keine Karten erkannt. Erwartet: Vorderseite und Rückseite getrennt durch Tab, Semikolon oder Komma.');
          const target = sel.value ? store.decks.get(sel.value) : getDeck(nname.value.trim() || 'Import'), seen = new Set(byDeck(target.id).map(c => plain(c.front)));
          notes.slice(0, MAX_IMPORT).forEach((n, i) => {
            const d = n.deck ? getDeck(n.deck) : target, key = d.id + '|' + plain(n.front) + '|' + n.ord; if (seen.has(key) || (d.id === target.id && seen.has(plain(n.front)) && n.kind === 'b')) { skip.doppelt++; return; } seen.add(key); decksTouched.add(d.id);
            made.push(newCard(d.id, { kind: n.kind, front: lim(clean(n.front), FRONT_MAX), back: lim(clean(n.back), BACK_MAX), ord: n.ord, nid: n.kind === 'c' ? 'n' + h32s(n.front) : '', mod: base + i }));
          });
        }
        saveCards(made); await flush(); rerender();
        const parts = Object.entries(skip).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`);
        out.textContent += `✓ ${made.length} Karten in ${decksTouched.size} Stapel importiert.` + (parts.length ? `\nÜbersprungen: ${parts.join(', ')}.` : '') + (isZip ? '\nBilder und Ton aus Anki werden nicht übernommen.' : '');
      } catch (e) { out.textContent = '⚠ ' + (e.message || e); } finally { go1.disabled = false; }
    };
    sheet(h('h2', {}, 'Karten importieren'), h('p', { className: 'mut' }, 'Anki-Paket (.apkg), Anki-Klartext (.txt), CSV oder Text.'), file, paste, h('label', { className: 'mut', style: 'display:block;margin-top:8px' }, 'Ziel (bei Text/CSV)', sel), nname,
      h('label', { className: 'mut', style: 'display:flex;gap:10px;align-items:center;margin-top:10px' }, prog, 'Lernfortschritt aus Anki übernehmen'), go1, out);
  }
  const h32s = s => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(36); };
  function exportSheet(deck) {
    const q = v => /[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v, seen = new Set(), lines = ['#separator:tab', '#html:true'];
    for (const c of byDeck(deck.id).sort((a, b) => a.mod - b.mod)) { if (c.kind === 'c') { if (seen.has(c.nid || c.front)) continue; seen.add(c.nid || c.front); } lines.push(q(c.front) + '\t' + q(c.back)); }
    const txt1 = lines.join('\n'), ta = h('textarea', { rows: 6, readOnly: true, value: txt1 });
    sheet(h('h2', {}, 'Exportieren'), h('p', { className: 'mut' }, 'Tab-getrennt, in Anki über „Datei → Importieren“ lesbar (ohne Lernstand).'), ta,
      h('button', { className: 'btn', style: 'width:100%;margin-top:8px', onclick: async () => { try { await navigator.clipboard.writeText(txt1); toast('In die Zwischenablage kopiert'); } catch { ta.select(); toast('Zum Kopieren: Strg+C'); } } }, 'Kopieren'),
      h('button', { className: 'btn tonal', style: 'width:100%;margin-top:8px', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([txt1], { type: 'text/plain' })), download: deck.name.replace(/[^\w\- ]+/g, '') + '.txt' }); document.body.append(a); a.click(); a.remove(); toast('Falls nichts passiert: „Kopieren“ nutzen'); } }, 'Als Datei speichern'));
  }

  // ---------- Tab, Dashboard-Karte, Navigation ----------
  V.cards = { title: 'Karten', render: () => { if (!store.loaded) return [T('Karten'), ...skel()]; return ui.mode === 'study' ? studyView() : ui.mode === 'manage' ? manageView() : listView(); } };
  const _hr = V.home.render;
  V.home.render = D => {
    const n = _hr(D);
    try { const bento = n.find(x => x && x.classList && x.classList.contains('bento')), t = totals();
      if (bento && store.decks.size) bento.append(h('div', { className: 'card' }, h('div', { className: 'row' }, h('h2', {}, 'Karten'), h('button', { className: 'btn tonal', onclick: () => { ui.mode = 'list'; go('cards'); } }, 'Öffnen')),
        h('p', { className: t.all ? '' : 'mut' }, t.all ? `${t.all} Karten warten auf dich` : 'Heute alles gelernt ✓'), h('span', { className: 'mut' }, `Neu ${t.neu} · Lernen ${t.learn} · Fällig ${t.due}`))); } catch { }
    return n;
  };
  if (!NAV.some(n => n[0] === 'cards')) { const i = NAV.findIndex(n => n[0] === 'plan'); NAV.splice(i >= 0 ? i + 1 : 4, 0, ['cards', picon('cards'), 'Karten']); }
  if (!$('shell').hidden) { $('nav').replaceChildren(...NAV.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l)))); [...$('nav').children].forEach(b => b.classList.toggle('on', b.id === 'n-' + view)); }
  // ---------- Schnittstelle für den Cloud-Sync ----------
  const pack = c => ({ d: c.deck, k: c.kind, f: c.front, b: c.back, o: c.ord, n: c.nid, t: c.type, s: c.step, u: c.due, i: c.ivl, e: c.ease, r: c.reps, l: c.lapses, fs: c.fs, m: c.mod });
  const unpack = (id, v) => ({ id, deck: v.d, kind: v.k, front: v.f, back: v.b, ord: v.o, nid: v.n || '', type: v.t, step: v.s, due: v.u, ivl: v.i, ease: v.e, reps: v.r, lapses: v.l, fs: v.fs || '', mod: v.m });
  window.studyitCards = {
    get ready() { return store.loaded; }, get rev() { return store.rev; }, whenReady: () => ready, busy,
    flatten() { const f = {}; for (const d of store.decks.values()) f['d/' + d.id] = { name: d.name }; for (const c of store.cards.values()) f['c/' + c.id] = pack(c); return f; },
    value(id) { if (id[0] === 'd') { const d = store.decks.get(id.slice(2)); return d ? { name: d.name } : null; } const c = store.cards.get(id.slice(2)); return c ? pack(c) : null; },
    validate(id, v) {
      if (!v || typeof v !== 'object' || id.length > 60) return false;
      if (id[0] === 'd') return typeof v.name === 'string' && v.name.length > 0 && v.name.length <= 60;
      return typeof v.d === 'string' && ['b', 'c'].includes(v.k) && typeof v.f === 'string' && v.f.length <= FRONT_MAX + 50 && typeof v.b === 'string' && v.b.length <= BACK_MAX + 50 && [0, 1, 2, 3].includes(v.t)
        && [v.s, v.u, v.i, v.e, v.r, v.l, v.m, v.o].every(x => Number.isFinite(x)) && (v.n === undefined || typeof v.n === 'string') && (v.fs === undefined || typeof v.fs === 'string');
    },
    applyRemote(id, v, del) {
      const k = id.slice(2);
      if (id[0] === 'd') { if (del) store.decks.delete(k); else store.decks.set(k, { id: k, name: v.name }); dirtyD.add(k); }
      else { if (del) store.cards.delete(k); else store.cards.set(k, unpack(k, v)); dirtyC.add(k); }
      bump(); flushSoon(); return 'cards';
    },
    // Stapel aus einer KI-Kurs-Lektion anlegen (dedupliziert nach Vorder-/Rückseite).
    createDeck(name, cards) {
      const valid = [];
      for (const c of (cards || [])) {
        const front = lim(clean(c && c.front), FRONT_MAX), back = lim(clean(c && c.back), BACK_MAX);
        if (front && back) valid.push({ front, back });
        if (valid.length >= 500) break;
      }
      if (!valid.length) return { deck: null, name: '', count: 0 };
      const d = getDeck(String(name || 'KI-Kurs').slice(0, 60));
      const seen = new Set(byDeck(d.id).map(c => c.front + '\u0000' + c.back));
      const list = [];
      for (const c of valid) {
        const key = c.front + '\u0000' + c.back;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(newCard(d.id, { front: c.front, back: c.back }));
      }
      if (list.length) saveCards(list);
      return { deck: d.id, name: d.name, count: list.length };
    }
  };
})();
