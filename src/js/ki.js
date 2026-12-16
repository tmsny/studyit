// KI-Kurse über den Cloudflare-Worker: Firebase-Token, 80.000-Token-Limit, kein Key in der App.
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const ENDPOINT = 'https://studyit-ai.tomy-blasbichler.workers.dev';
  const MAX_CHARS = 5000;
  const DEFAULT_LIMIT = 80000;
  let Q = { used: 0, limit: DEFAULT_LIMIT, remaining: DEFAULT_LIMIT, percent: 0, service: null };
  let loaded = false, quotaReq = null;

  const usage = () => ({ ...Q, full: Q.remaining <= 0 });
  const full = () => Q.remaining <= 0;
  const blocked = () => !!(Q.service && Q.service.blocked);
  const quotaLoaded = () => loaded;

  async function token() {
    const FB = window.studyitFirebase;
    if (!FB || typeof FB.getToken !== 'function') throw new Error('Anmeldung ist nicht verfügbar.');
    // Beim App-Start kann Firebase den gespeicherten Nutzer erst kurz danach liefern.
    for (let i = 0; i < 30; i++) {
      try { const t = await FB.getToken(); if (t) return t; } catch { }
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error('Bitte zuerst anmelden.');
  }

  function applyQuota(q) {
    if (!q || typeof q !== 'object') return;
    const limit = Math.max(1, Number(q.limit) || Q.limit || DEFAULT_LIMIT);
    const used = Math.max(0, Number(q.used) || 0);
    Q = {
      used, limit,
      remaining: Math.max(0, limit - used),
      percent: Math.min(100, Math.round((used / limit) * 1000) / 10),
      service: q.service || Q.service || null
    };
    loaded = true;
  }

  async function refreshQuota() {
    if (quotaReq) return quotaReq;
    quotaReq = (async () => {
      const t = await token();
      const q = await invoke('ai_usage', { token: t, endpoint: ENDPOINT });
      applyQuota(q);
      return usage();
    })();
    try { return await quotaReq; }
    finally { quotaReq = null; }
  }

  function stripFence(s) {
    s = String(s || '').trim();
    const m = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return m ? m[1].trim() : s;
  }

  async function chat(messages, opts = {}) {
    if (!invoke) throw new Error('KI ist nur in der App verfügbar.');
    const t = await token();
    if (full()) throw new Error(`Dein Token-Limit von ${Q.limit.toLocaleString('de-DE')} ist erreicht.`);
    if (opts.json && !messages.some(m => /json/i.test(String(m.content || '')))) {
      messages = [...messages, { role: 'system', content: 'Antworte ausschließlich als gültiges JSON.' }];
    }
    let r;
    try {
      r = await invoke('ai_chat', {
        req: {
          token: t,
          endpoint: ENDPOINT,
          messages,
          temperature: opts.temp ?? 0.3,
          max_tokens: opts.max_tokens ?? 7000,
          json_mode: !!opts.json
        }
      });
    } catch (e) {
      const message = String((e && e.message) || e);
      if (/limit/i.test(message)) refreshQuota().catch(() => { });
      throw new Error(message);
    }
    applyQuota(r && r.quota);
    if (r && r.service) Q.service = r.service;
    const content = stripFence(r && r.content);
    if (!opts.json) return content;
    try { return JSON.parse(content); }
    catch { throw new Error('Ungültiges JSON von der KI – bitte erneut versuchen.'); }
  }

  // ---------- Text aufbereiten ----------
  function sample(text, limit = MAX_CHARS) {
    text = String(text || '');
    if (text.length <= limit) return text;
    const size = Math.floor(limit / 6), step = Math.floor((text.length - size) / 5);
    const parts = [];
    for (let i = 0; i < 6; i++) parts.push(text.slice(i * step, i * step + size));
    return parts.join('\n[...]\n');
  }

  // ---------- SVG / Übungen bereinigen ----------
  function cleanSvg(s) {
    if (typeof s !== 'string' || !s.includes('<svg') || !s.includes('</svg>')) return '';
    s = s.slice(s.indexOf('<svg'), s.lastIndexOf('</svg>') + 6);
    s = s.replace(/<(script|foreignObject|iframe|object|embed|image)\b.*?<\/\1>/gis, '');
    s = s.replace(/<(script|foreignObject|iframe|object|embed|image)\b[^>]*\/?>/gi, '');
    s = s.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    s = s.replace(/\s(xlink:)?href\s*=\s*(["'])(?!#).*?\2/gi, '');
    return s.includes('viewBox') ? s : '';
  }
  const S = v => v == null ? '' : String(v).trim();

  function cleanEx(e) {
    try {
      const t = S(e.type), out = { type: t, explanation: S(e.explanation) };
      if (t === 'mc' || t === 'scenario') {
        const opts = (e.options || []).map(S).filter(Boolean).slice(0, 4), a = parseInt(e.answer, 10);
        if (t === 'scenario') {
          if (S(e.situation) && S(e.question) && opts.length >= 2 && a >= 0 && a < opts.length)
            return { ...out, type: 'scenario', situation: S(e.situation).slice(0, 600), question: S(e.question), options: opts, answer: a };
          return null;
        }
        if (S(e.question) && opts.length >= 2 && a >= 0 && a < opts.length) return { ...out, question: S(e.question), options: opts, answer: a };
      } else if (t === 'tf') {
        let a = e.answer;
        if (typeof a === 'string') a = ['true', 'wahr', 'richtig'].includes(a.trim().toLowerCase());
        if (S(e.statement) && typeof a === 'boolean') return { ...out, statement: S(e.statement), answer: a };
      } else if (t === 'cloze') {
        const txt = String(e.text || '').trim().replace(/_{2,}/g, '____');
        if (txt.split('____').length === 2 && S(e.answer)) return { ...out, text: txt, answer: S(e.answer), alternatives: (e.alternatives || []).map(S).filter(Boolean) };
      } else if (t === 'bug') {
        const txt = S(e.text), err = S(e.error), fix = S(e.fix);
        if (txt.length >= 25 && err.length >= 2 && txt.includes(err) && fix) return { ...out, text: txt, error: err, fix: fix.slice(0, 200) };
      } else if (t === 'puzzle') {
        const items = (Array.isArray(e.items) ? e.items : []).map(S).filter(Boolean);
        if (items.length >= 3 && items.length <= 8) return { ...out, items };
      } else if (t === 'swipe') {
        const cards = (Array.isArray(e.cards) ? e.cards : []).map(c => c && { text: S(c.text), answer: c.answer === true || c.answer === 'true' }).filter(c => c && c.text);
        if (cards.length >= 3 && cards.length <= 6 && cards.every(c => typeof c.answer === 'boolean')) return { ...out, cards };
      }
    } catch { }
    return null;
  }

  function asDict(r) {
    if (r && typeof r === 'object') return r.lesson && typeof r.lesson === 'object' ? r.lesson : r;
    if (typeof r === 'string') { try { return asDict(JSON.parse(r)); } catch { return null; } }
    if (Array.isArray(r)) return r.find(x => x && typeof x === 'object') || null;
    return null;
  }

  function cleanLesson(l, fallbackTitle) {
    l = asDict(l);
    if (!l) throw new Error(`Lektion „${fallbackTitle}“ hatte ein unerwartetes Format.`);
    const cards = (l.cards || []).filter(c => c && S(c.title) && S(c.text))
      .map(c => ({ title: S(c.title), text: S(c.text), key: S(c.key), svg: cleanSvg(c.svg) }));
    const exercises = (l.exercises || []).map(cleanEx).filter(Boolean);
    const flashcards = (l.flashcards || []).filter(f => f && S(f.front) && S(f.back))
      .map(f => ({ front: S(f.front).slice(0, 300), back: S(f.back).slice(0, 500) }));
    if (!cards.length || exercises.length < 3) throw new Error(`Lektion „${fallbackTitle}“ war unvollständig.`);
    return { title: S(l.title) || fallbackTitle, goal: S(l.goal), cards, exercises, flashcards };
  }

  const SCHEMA = '{"title":"..","lessons":[{"title":"..","goal":"Das kannst du nach dieser Lektion …",'
    + '"cards":[{"title":"..","text":"2-3 einfache Sätze","key":"Merksatz","svg":".."}],'
    + '"flashcards":[{"front":"Verständnisfrage","back":"kurze Antwort mit Begründung"}],"exercises":['
    + '{"type":"mc","question":"..","options":["..","..","..",".."],"answer":0,"explanation":"warum"},'
    + '{"type":"tf","statement":"..","answer":true,"explanation":"warum"},'
    + '{"type":"cloze","text":"Satz mit ____","answer":"..","alternatives":[],"explanation":"warum"},'
    + '{"type":"scenario","situation":"kurzer Alltags- oder Experimentssituation (2 Sätze)","question":"Was passiert bzw. was tust du?","options":["..","..",".."],"answer":0,"explanation":"warum"},'
    + '{"type":"bug","text":"Rechnung, Formel oder Erklärung mit EINEM klaren Fehler darin","error":"genau die falsche Stelle, wörtlich wie im text","fix":"die korrigierte Stelle","explanation":"warum das falsch ist"},'
    + '{"type":"puzzle","items":["erster Baustein","zweiter Baustein","dritter Baustein"],"explanation":"warum genau diese Reihenfolge stimmt"},'
    + '{"type":"swipe","cards":[{"text":"Aussage","answer":true},{"text":"Aussage","answer":false},{"text":"Aussage","answer":true},{"text":"Aussage","answer":false}],"explanation":"kurze Auflösung"}]}]}';

  const TONE = 'Fragen locker, direkt und herausfordernd formulieren – wie ein schlagkräftiger Coach, '
    + 'nie wie ein trockenes Schulbuch. Kein Lehramts-Deutsch, keine Floskeln wie „Welche der folgenden Aussagen ist korrekt?“. '
    + 'Lieber: „Was stimmt hier?“, „Wo ist der Fehler?“, „Was machst du in dieser Situation?“.';

  const hashId = s => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(36) + s.length.toString(36); };

  async function generateCourse(text, n = 3) {
    text = String(text || '').trim();
    n = Math.min(Math.max(parseInt(n, 10) || 3, 3), 4);
    if (text.length < 200) throw new Error('Zu wenig Stoff (mindestens 200 Zeichen).');
    const sys = `Antworte ausschließlich als json. Du bist ein erfahrener Nachhilfelehrer und Lerncoach. Baue aus dem Stoff einen Lernpfad, der einem Schüler das Thema wirklich erklärt – nicht nur Fakten abfragt. `
      + `Prinzipien: einfach erklären, kurze Sätze, Alltagssprache; Fachbegriffe beim ersten Mal erklären; Ursache → Wirkung zeigen; konkrete Beispiele und Analogien; vom Einfachen zum Schweren; jede Lektion baut auf der vorherigen auf; nur Fakten aus dem Stoff, nichts erfinden. `
      + `Sprache: Deutsch, wenn der Stoff deutsch ist. ${TONE} Schema: ${SCHEMA} `
      + `Genau ${n} Lektionen. Pro Lektion: goal (1 Satz Lernziel), 2–3 Erklärkarten (title, text mit 2–3 einfachen Sätzen, key = Merksatz in einem Satz, svg = sinnvolle Lernskizze), `
      + `5–8 Karteikarten (front = Verständnisfrage, back = kurze Antwort mit Begründung), `
      + `7 Übungen: genau je 1× scenario, 1× bug, 1× puzzle und 1× swipe, dazu 1× mc, 1× cloze und 1× tf. `
      + `bug: eine konkrete Rechnung/Formel/Erklärung aus dem Stoff, in der ein echter, eindeutiger Fehler steckt (auch Einheiten- oder Vorzeichenfehler) – „error“ muss wörtlich im „text“ vorkommen, „fix“ die richtige Stelle. `
      + `puzzle: eine wichtige Formel oder ein Satz aus 3–6 Bausteinen in korrekter Reihenfolge („items“), die Reihenfolge muss stimmen. `
      + `swipe: 3–5 knappe Aussagen zum Überprüfen, gemischt wahr/falsch, jeweils „answer“ true/false. `
      + `scenario: eine kurze Alltags- oder Experimentssituation, in der man das Wissen anwenden muss – keine „Was ist …?“-Frage. `
      + `Bei mc/scenario genau eine richtige Antwort, plausible aber klar falsche Ablenker. Jede Übung hat eine kurze explanation, die erklärt, WARUM die Antwort stimmt. `
      + `Wichtig: keine sinnlosen Fragen, keine Trickfragen, keine bloßen Ja/Nein-Karten. Die Übungen sollen Verstehen prüfen, nicht Auswendiglernen. `
      + `SVG-Regeln: Nur wenn eine Skizze das Konzept wirklich klärt – z. B. ein beschriftetes Diagramm, ein Ablauf mit Pfeilen oder ein Vergleich. `
      + `viewBox="0 0 360 200", höchstens 6–8 Elemente, deutsche Beschriftungen (font-size 14–16), Pfeile für Beziehungen, nichts überlappend, `
      + `Farben #58CC02 #1CB0F6 #4B4B4B, stroke-width 3, kein Script/Bild. Wenn kein sinnvolles Diagramm möglich ist, svg leer lassen.`;
    const r = await chat([{ role: 'system', content: sys }, { role: 'user', content: sample(text) }], { json: true, max_tokens: 8000 });
    const raw = Array.isArray(r?.lessons) ? r.lessons : [];
    const lessons = [];
    raw.slice(0, n).forEach((l, i) => { try { lessons.push(cleanLesson(l, `Lektion ${i + 1}`)); } catch { } });
    if (lessons.length < 2) throw new Error('Lernpfad unbrauchbar – bitte erneut versuchen.');
    const flashcards = lessons.flatMap(l => l.flashcards || []);
    return { id: hashId(`${n}:${text}`), title: S(r.title) || 'Neuer Kurs', created: new Date().toISOString().slice(0, 19), lessons, flashcards, source: text };
  }

  // Karteikarten für einen bestehenden Kurs nachträglich erzeugen.
  async function generateFlashcards(course, count = 20) {
    const text = sample((course && course.source) || '', 6000);
    if (String(text).trim().length < 200) throw new Error('Zu wenig Stoff für Karteikarten.');
    const n = Math.max(10, Math.min(40, count || 20));
    const sys = `Erstelle aus dem Stoff ${n} gute Lernkarten als json {"cards":[{"front":"Frage","back":"Antwort"}]}. `
      + `Die Vorderseite soll Verstehen prüfen (Warum? Was passiert wenn…? Welcher Zusammenhang?), nicht nur einzelne Wörter abfragen. `
      + `Die Rückseite ist kurz (1–2 Sätze) und enthält eine Begründung oder ein Beispiel. Keine Ja/Nein-Fragen, keine sinnlosen Lücken. `
      + `Formuliere locker und direkt, wie ein Coach – nie wie ein trockenes Schulbuch. `
      + `Nur Fakten aus dem Stoff. Sprache des Stoffs.`;
    const r = await chat([{ role: 'system', content: sys }, { role: 'user', content: text }], { json: true, max_tokens: 3000, temp: 0.2 });
    const cards = (Array.isArray(r?.cards) ? r.cards : []).filter(c => c && S(c.front) && S(c.back))
      .map(c => ({ front: S(c.front).slice(0, 300), back: S(c.back).slice(0, 500) }));
    if (!cards.length) throw new Error('Keine Karteikarten erhalten – bitte erneut versuchen.');
    return cards;
  }

  // ---------- Tutor: relevante Textstellen finden ----------
  const STOP = new Set('der die das den dem des ein eine und oder aber auch nicht ist sind war wird mit von für auf aus bei nach über wie was wer wo warum welche dass als wenn the and are was with for from that this what which how why when where'.split(' '));
  const toks = s => (String(s || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(w => !STOP.has(w)).map(w => w.slice(0, 6));
  function chunks(text, size = 500) {
    const out = []; let cur = '';
    for (const para of String(text || '').split(/\n\s*\n/)) {
      const p = para.replace(/\s+/g, ' ').trim(); if (!p) continue;
      const ss = p.length > size ? p.split(/(?<=[.!?])\s+/) : [p];
      for (const s of ss) {
        if (cur && cur.length + s.length > size) { out.push(cur); cur = ''; }
        cur = (cur + ' ' + s).trim();
      }
    }
    if (cur) out.push(cur);
    return out;
  }
  function top(q, cs, k = 2) {
    const qs = new Set(toks(q)), tf = cs.map(c => { const m = new Map(); for (const t of toks(c)) m.set(t, (m.get(t) || 0) + 1); return m; });
    const df = new Map(); for (const m of tf) for (const t of m.keys()) df.set(t, (df.get(t) || 0) + 1);
    const sc = [];
    tf.forEach((m, i) => {
      let s = 0;
      for (const t of qs) if (m.has(t)) s += Math.log(1 + cs.length / df.get(t)) * (1 + Math.log(m.get(t)));
      if (s > 0) sc.push([s, i]);
    });
    sc.sort((a, b) => b[0] - a[0]);
    return sc.slice(0, k).map(x => cs[x[1]]);
  }

  async function askTutor(course, question) {
    const ctx = top(question, chunks(course && course.source || ''));
    if (!ctx.length) return { answer: 'Dazu steht nichts in deinem Stoff.' };
    const sys = 'Du bist ein geduldiger Tutor für Schüler. Erkläre einfach, in kleinen Schritten, mit einem konkreten Beispiel. '
      + 'Antworte als json {"answer":"max. 4 kurze Sätze, nur nach Kontext, sonst „steht nicht im Stoff“","svg":""}. '
      + 'svg nur, wenn der Nutzer ausdrücklich eine Skizze/ein Diagramm will – dann eine beschriftete, korrekte Lernskizze '
      + '(viewBox 0 0 360 200, höchstens 6–8 Elemente, deutsche Labels, Pfeile für Beziehungen, kein Script/Bild), sonst leerer String. '
      + 'Antworte auf Deutsch, wenn die Frage deutsch ist.';
    const r = await chat([{ role: 'system', content: sys }, { role: 'user', content: 'Kontext:\n' + ctx.join('\n--\n') + `\nFrage: ${String(question).slice(0, 300)}` }], { json: true, max_tokens: 900, temp: 0.2 });
    return { answer: S(r.answer), svg: cleanSvg(r.svg) };
  }

  window.studyitAI = {
    usage, full, blocked, quotaLoaded, refreshQuota,
    generateCourse, generateFlashcards, askTutor, MAX_CHARS,
    _test: { sample, cleanSvg, cleanEx, cleanLesson, chunks, top }
  };
})();
