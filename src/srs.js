// Spaced Repetition (Anki-ähnlich, SM-2): Lernschritte, Wiederholungsintervalle, Lernstufen.
// type: 0 neu · 1 lernen · 2 wiederholen · 3 neu lernen (nach "Nochmal"). due: Zeitpunkt in ms (Lernen: genau, Wiederholen: Tagesbeginn).
(function (root) {
  const MIN = 6e4, DAY = 864e5;
  const CFG = { steps: [1, 10], relearn: [10], gradIvl: 1, easyIvl: 4, startEase: 2.5, minEase: 1.3, easyBonus: 1.3, hardMult: 1.2, maxIvl: 36500 };
  const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const isoDay = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const clampIvl = n => Math.max(1, Math.min(CFG.maxIvl, Math.round(n)));
  const dueDay = (now, ivl) => startOfDay(now) + ivl * DAY;

  // Neue Karte (Felder, die der Scheduler braucht)
  const fresh = () => ({ type: 0, step: 0, due: 0, ivl: 0, ease: CFG.startEase, reps: 0, lapses: 0, fs: '' });

  // Antwort geben: rating 1 Nochmal · 2 Schwer · 3 Gut · 4 Leicht. Gibt eine NEUE Karte zurück (Eingabe bleibt unverändert).
  function answer(c, rating, now = Date.now()) {
    const o = { ...c, reps: c.reps + 1 };
    if (c.type === 0 && !o.fs) o.fs = isoDay(now);
    if (c.type !== 2) {                                              // Lernphase (neu / lernen / neu lernen)
      const relearn = c.type === 3, steps = relearn ? CFG.relearn : CFG.steps, step = c.type === 0 ? 0 : Math.min(c.step, steps.length - 1);
      const stay = type => { o.type = type; };
      if (rating === 1) { o.type = relearn ? 3 : 1; o.step = 0; o.due = now + steps[0] * MIN; return o; }
      if (rating === 2) { o.type = relearn ? 3 : 1; o.step = step; o.due = now + (step === 0 && steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps[step]) * MIN; return o; }
      if (rating === 3 && step + 1 < steps.length) { o.type = relearn ? 3 : 1; o.step = step + 1; o.due = now + steps[step + 1] * MIN; return o; }
      o.type = 2; o.step = 0;                                        // Abschluss der Lernphase
      o.ivl = relearn ? Math.max(1, c.ivl) : (rating === 4 ? CFG.easyIvl : CFG.gradIvl);
      if (!relearn && !o.ease) o.ease = CFG.startEase;
      o.due = dueDay(now, o.ivl); return o;
    }
    // Wiederholung
    const ease = c.ease || CFG.startEase, ivl = Math.max(1, c.ivl);
    const hard = clampIvl(Math.max(ivl + 1, ivl * CFG.hardMult)), good = clampIvl(Math.max(hard + 1, ivl * ease)), easy = clampIvl(Math.max(good + 1, ivl * ease * CFG.easyBonus));
    if (rating === 1) { o.ease = Math.max(CFG.minEase, ease - 0.2); o.lapses = c.lapses + 1; o.type = 3; o.step = 0; o.ivl = 1; o.due = now + CFG.relearn[0] * MIN; return o; }
    if (rating === 2) { o.ease = Math.max(CFG.minEase, ease - 0.15); o.ivl = hard; }
    else if (rating === 3) { o.ivl = good; }
    else { o.ease = ease + 0.15; o.ivl = easy; }
    o.due = dueDay(now, o.ivl); return o;
  }

  // Kurzer Text für die Wartezeit auf den Knöpfen
  function label(c, now = Date.now()) {
    if (c.type === 1 || c.type === 3) { const m = Math.max(1, Math.round((c.due - now) / MIN)); return m < 60 ? m + ' Min' : Math.round(m / 60) + ' Std'; }
    const d = c.ivl; return d < 30 ? d + ' T' : d < 365 ? (d / 30).toFixed(d < 90 ? 1 : 0).replace(/\.0$/, '') + ' Mon' : (d / 365).toFixed(1).replace(/\.0$/, '') + ' J';
  }
  const preview = (c, now = Date.now()) => [1, 2, 3, 4].map(r => label(answer(c, r, now), now));

  // Zählung und Auswahl der nächsten Karte (cards = Liste der Karten EINES Stapels)
  function counts(cards, now = Date.now(), newPerDay = 20) {
    const eod = startOfDay(now) + DAY, today = isoDay(now);
    let neu = 0, learn = 0, due = 0, seenToday = 0, waiting = 0;
    for (const c of cards) {
      if (c.type === 0) neu++;
      if (c.fs === today) seenToday++;
      if (c.type === 1 || c.type === 3) { if (c.due <= now) learn++; else waiting++; }
      else if (c.type === 2 && c.due < eod) due++;
    }
    return { neu: Math.max(0, Math.min(neu, newPerDay - seenToday)), learn, due, waiting };
  }
  function pickNext(cards, now = Date.now(), newPerDay = 20) {
    const eod = startOfDay(now) + DAY, today = isoDay(now);
    let learn = null, rev = null, neu = null, seen = 0, nextLearn = Infinity;
    for (const c of cards) {
      if (c.fs === today) seen++;
      if (c.type === 1 || c.type === 3) { if (c.due <= now) { if (!learn || c.due < learn.due) learn = c; } else nextLearn = Math.min(nextLearn, c.due); }
      else if (c.type === 2 && c.due < eod) { if (!rev || c.due < rev.due) rev = c; }
      else if (c.type === 0) { if (!neu || (c.mod || 0) < (neu.mod || 0) || ((c.mod || 0) === (neu.mod || 0) && c.id < neu.id)) neu = c; }
    }
    if (learn) return { card: learn, kind: 'learn' };
    if (rev) return { card: rev, kind: 'due' };
    if (neu && seen < newPerDay) return { card: neu, kind: 'new' };
    return { card: null, nextLearn: nextLearn === Infinity ? 0 : nextLearn };
  }
  const api = { CFG, MIN, DAY, fresh, answer, label, preview, counts, pickNext, startOfDay, isoDay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SRS = api;
})(typeof window !== 'undefined' ? window : globalThis);
