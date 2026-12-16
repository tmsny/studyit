// Spielgefühl für den Lernpfad: Sounds (Web Audio, ohne Dateien), Screen-Shake,
// Combo-Effekte, Boss-Fight am Kapitelende und der Begriffe-Catcher als Mini-Game.
(() => {
  const SFX_KEY = 'si.sfx';
  let muted = ls(SFX_KEY, false) === true;
  let ctx = null, bus = null;

  function audio() {
    if (muted) return null;
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        bus = ctx.createGain();
        bus.gain.value = 0.5;
        bus.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    } catch { return null; }
  }

  // Ein Ton: Tonhöhe, Dauer, Wellenform, Lautstärke, Verzögerung, optionales Glissando.
  function tone(f, dur, opt = {}) {
    const c = audio(); if (!c) return;
    try {
      const t = c.currentTime + (opt.at || 0);
      const o = c.createOscillator(), g = c.createGain();
      o.type = opt.wave || 'triangle';
      o.frequency.setValueAtTime(f, t);
      if (opt.to) o.frequency.exponentialRampToValueAtTime(Math.max(30, opt.to), t + dur);
      const v = opt.vol == null ? 0.18 : opt.vol;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(bus);
      o.start(t); o.stop(t + dur + 0.03);
    } catch { }
  }

  const SFX = {
    click: () => tone(560, 0.06, { wave: 'square', vol: 0.06 }),
    pick: () => tone(760, 0.07, { wave: 'triangle', vol: 0.1 }),
    ok: () => { tone(700, 0.09, { vol: 0.16 }); tone(1050, 0.13, { at: 0.06, vol: 0.14 }); },
    good: () => { tone(660, 0.08, { vol: 0.15 }); tone(880, 0.09, { at: 0.07, vol: 0.15 }); tone(1320, 0.16, { at: 0.14, vol: 0.13 }); },
    bad: () => { tone(200, 0.2, { wave: 'sawtooth', vol: 0.14, to: 120 }); tone(140, 0.24, { at: 0.04, wave: 'square', vol: 0.08, to: 80 }); },
    tick: () => tone(1300, 0.03, { wave: 'square', vol: 0.05 }),
    combo: n => { tone(620 + n * 70, 0.08, { vol: 0.15 }); tone(930 + n * 90, 0.12, { at: 0.06, vol: 0.13 }); },
    level: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.16, { at: i * 0.08, vol: 0.15, wave: 'triangle' })),
    hurt: () => { tone(300, 0.16, { wave: 'sawtooth', vol: 0.16, to: 130 }); },
    hit: () => { tone(150, 0.1, { wave: 'square', vol: 0.16, to: 70 }); tone(820, 0.08, { at: 0.02, vol: 0.12 }); },
    crit: () => { tone(190, 0.12, { wave: 'square', vol: 0.16, to: 80 }); [660, 880, 1180].forEach((f, i) => tone(f, 0.14, { at: 0.05 + i * 0.05, vol: 0.14 })); },
    win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.2, { at: i * 0.1, vol: 0.16, wave: 'triangle' })),
    lose: () => [420, 340, 260, 180].forEach((f, i) => tone(f, 0.26, { at: i * 0.13, vol: 0.15, wave: 'sawtooth' })),
    drop: () => tone(420, 0.1, { vol: 0.12, to: 260 }),
    catch: () => { tone(880, 0.07, { vol: 0.14 }); tone(1320, 0.1, { at: 0.05, vol: 0.12 }); }
  };

  const isMuted = () => muted;
  function setMuted(m) { muted = !!m; save(SFX_KEY, muted); if (!muted) SFX.click(); }
  const sfx = (name, ...a) => { try { const f = SFX[name]; if (f) f(...a); } catch { } };

  // ---------- Juice ----------
  const shake = (el, ms = 320, amp = 8) => {
    if (!el || !el.classList) return;
    el.style.setProperty('--shk', amp + 'px');
    el.classList.remove('shaking');
    void el.offsetWidth;
    el.classList.add('shaking');
    setTimeout(() => el.classList.remove('shaking'), ms);
  };

  const flash = (el, kind = 'ok') => {
    if (!el || !el.classList) return;
    const cls = kind === 'ok' ? 'fx-ok' : 'fx-no';
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 420);
  };

  // Schwebende Punkte-/Combo-Texte ("+18", "3x Streak!").
  function float(el, text, cls = '') {
    if (!el) return;
    const r = h('span', { className: 'fx-float ' + cls }, text);
    el.append(r);
    setTimeout(() => r.remove(), 950);
  }

  // ---------- Boss-Fight ----------
  // host: Container-Element. Gibt { win, hearts, score } zurück.
  function boss(host, opts = {}) {
    const qs = (opts.questions || []).filter(q => q && q.q && Array.isArray(q.options) && q.options.length >= 2);
    if (!qs.length) return Promise.resolve({ win: true, hearts: opts.maxHearts || 5, score: 0 });
    const maxHearts = opts.maxHearts || 5;
    const bossMax = opts.bossHp || Math.max(60, qs.length * 16);
    const bossName = opts.name || '⚠️ WISSENS-FRESSER';
    let hp = bossMax, hearts = maxHearts, combo = 0, best = 0, pool = qs.slice(), qi = 0, dead = false;

    const hpBar = h('i', { style: 'width:100%' });
    const plBar = h('i', { style: 'width:100%' });
    const hpTxt = h('b', {}, `${bossMax}/${bossMax}`);
    const plTxt = h('b', {}, `${maxHearts}/${maxHearts}`);
    const comboEl = h('div', { className: 'bs-combo' }, '');
    const bossSprite = h('div', { className: 'bs-face' }, '👹');
    const qBox = h('div', { className: 'bs-q' });
    const root = h('div', { className: 'boss' },
      h('div', { className: 'bs-bars' },
        h('div', { className: 'bs-side' },
          h('div', { className: 'bs-name' }, 'DU', plTxt),
          h('div', { className: 'bs-hb pl' }, plBar)),
        h('div', { className: 'bs-side r' },
          h('div', { className: 'bs-name' }, h('span', {}, bossName), hpTxt),
          h('div', { className: 'bs-hb bs' }, hpBar))),
      h('div', { className: 'bs-arena' }, bossSprite, comboEl),
      qBox);
    host.replaceChildren(root);

    let resolve;
    const done = win => { if (dead) return; dead = true; if (win) sfx('win'); else sfx('lose'); resolve({ win, hearts, score: combo + best }); };

    function renderQ() {
      if (hp <= 0) return done(true);
      if (hearts <= 0) return done(false);
      if (qi >= pool.length) qi = 0;                    // Fragen wiederholen, bis der Boss fällt
      const q = pool[qi++];
      const optsEls = q.options.map((t, i) => h('button', { className: 'ln-opt', onclick: () => answer(i, optsEls, q) },
        h('span', { className: 'ln-k' }, String(i + 1)), t));
      qBox.replaceChildren(h('h2', {}, q.q), ...optsEls);
      if (opts.onQuestion) opts.onQuestion();
    }

    function answer(i, els, q) {
      if (dead || els._done) return;
      els._done = true;
      const ok = i === q.answer;
      els.forEach((e, n) => { e.classList.remove('sel'); if (n === q.answer) e.classList.add('ok'); else if (n === i) e.classList.add('no'); e.disabled = true; });
      if (ok) {
        combo++; best = Math.max(best, combo);
        const mult = 1 + Math.min(combo - 1, 5) * 0.25;          // Combo-Multiplikator max. 2,5x
        const dmg = Math.round(12 * mult);
        hp = Math.max(0, hp - dmg);
        hpBar.style.width = (hp / bossMax * 100) + '%';
        hpTxt.textContent = `${hp}/${bossMax}`;
        const crit = mult >= 2;
        sfx(crit ? 'crit' : 'hit');
        shake(bossSprite, 380, crit ? 16 : 10);
        flash(bossSprite, 'ok');
        float(bossSprite, `-${dmg}${crit ? ' KRIT!' : ''}`, crit ? 'fx-crit' : '');
        if (combo >= 2) { comboEl.textContent = `${combo}x COMBO`; comboEl.classList.add('on'); sfx('combo', combo); }
        if (combo > 0 && combo % 5 === 0) sfx('level');
        if (opts.onCombo) opts.onCombo(combo);
      } else {
        combo = 0; comboEl.textContent = ''; comboEl.classList.remove('on');
        hearts--;
        plBar.style.width = (hearts / maxHearts * 100) + '%';
        plTxt.textContent = `${hearts}/${maxHearts}`;
        sfx('bad'); shake(document.querySelector('.ln-overlay') || document.body, 420, 12);
        flash(plBar, 'no');
        if (opts.onCombo) opts.onCombo(0);
      }
      if (q.explanation) qBox.append(h('p', { className: 'bs-why' }, (ok ? '✓ ' : '✗ ') + q.explanation));
      qBox.append(h('button', { className: 'btn', style: 'width:100%;margin-top:10px', onclick: () => { if (hp <= 0) return done(true); if (hearts <= 0) return done(false); renderQ(); } },
        hp <= 0 ? '🎉 Boss besiegt' : hearts <= 0 ? 'Weiter' : 'Nächste Runde'));
    }

    renderQ();
    return new Promise(r => { resolve = r; });
  }

  // ---------- Begriffe-Catcher ----------
  // items: [{ text, real }], fallen von oben, Boden = 2 Kategorien.
  function catcher(host, opts = {}) {
    const items = (opts.items || []).slice(0, 14);
    if (!items.length) return Promise.resolve({ score: 0, total: 0 });
    const buckets = opts.buckets || [
      { key: 'real', label: '📌 Steht im Stoff' },
      { key: 'fake', label: '❌ Erfunden' }
    ];
    let sel = 0, score = 0, lives = 3, idx = 0, raf = 0, over = false;

    const stage = h('div', { className: 'ct-stage' });
    const chip = h('div', { className: 'ct-chip' }, '');
    const field = h('div', { className: 'ct-field' }, chip);
    const btns = buckets.map((b, i) => h('button', {
      className: 'ct-box' + (i === 0 ? ' on' : ''), onclick: () => { select(i); },
    }, h('span', { className: 'ct-ic' }, b.icon || (i === 0 ? '📌' : '❌')), h('b', {}, b.label)));
    const livesEl = h('div', { className: 'ct-lives' }, '❤❤❤');
    const scoreEl = h('div', { className: 'ct-score' }, '0');
    const fangEl = h('div', { className: 'ct-score' }, `0/${items.length}`);
    const hint = h('div', { className: 'ct-hint' }, '← → oder 1/2 wählen');
    const root = h('div', { className: 'catcher' },
      h('div', { className: 'ct-top' },
        h('div', {}, h('span', { className: 'ct-lab' }, 'SCORE'), scoreEl),
        h('div', { className: 'ct-mid' }, h('span', { className: 'ct-lab' }, 'BOBEN BLEIBEN'), livesEl),
        h('div', { style: 'text-align:right' }, h('span', { className: 'ct-lab' }, 'FANG'), fangEl)),
      field,
      h('div', { className: 'ct-bots' }, btns),
      hint);
    host.replaceChildren(root);

    let resolve;
    const finish = () => {
      if (over) return; over = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      sfx(score >= Math.ceil(items.length * 0.7) ? 'win' : 'drop');
      root.append(h('div', { className: 'ct-over' },
        h('h2', {}, lives <= 0 ? '💔 Aus' : '🎉 Runde geschafft'),
        h('p', {}, `${score} von ${items.length} richtig gefangen`),
        h('button', { className: 'btn', style: 'width:100%;margin-top:10px', onclick: () => resolve({ score, total: items.length }) }, 'Weiter')));
    };

    function select(i) {
      sel = Math.max(0, Math.min(buckets.length - 1, i));
      btns.forEach((b, n) => b.classList.toggle('on', n === sel));
      sfx('pick');
    }
    function onKey(e) {
      if (over) return;
      if (e.key === 'ArrowLeft' || e.key === 'a') { select(sel - 1); e.preventDefault(); }
      else if (e.key === 'ArrowRight' || e.key === 'd') { select(sel + 1); e.preventDefault(); }
      else if (/^[1-9]$/.test(e.key)) { const i = +e.key - 1; if (i < buckets.length) select(i); }
      else if (e.key === 'Enter' || e.key === ' ') { land(true); e.preventDefault(); }
    }
    document.addEventListener('keydown', onKey);

    let last = 0, y = 0, dur = 4200, current = null;
    function spawn() {
      if (idx >= items.length) return finish();
      current = items[idx];
      chip.textContent = current.text;
      chip.className = 'ct-chip' + (current.real ? ' real' : ' fake');
      chip.style.transform = 'translate(-50%,0)';
      chip.style.opacity = '1';
      y = 0; dur = Math.max(2100, 4200 - score * 160 - idx * 90);
      last = performance.now();
    }
    function land(manual) {
      if (!current || over) return;
      const b = buckets[sel];
      const ok = (b.key === 'real') === !!current.real;
      chip.style.opacity = '0';
      if (ok) { score++; scoreEl.textContent = String(score); sfx('catch'); flash(field, 'ok'); float(field, '✓', 'fx-crit'); }
      else { lives--; livesEl.textContent = '❤'.repeat(Math.max(0, lives)) + '🤍'.repeat(Math.max(0, 3 - lives)); sfx('bad'); shake(field, 340, 9); flash(field, 'no'); }
      current = null;
      idx++;
      fangEl.textContent = `${idx}/${items.length}`;
      if (lives <= 0) return setTimeout(finish, 320);
      if (idx >= items.length) return setTimeout(finish, 320);
      setTimeout(spawn, 420);
    }
    function loop(t) {
      if (over) return;
      const dt = t - last; last = t;
      if (current) {
        y += dt / dur * 100;
        if (y >= 100) { y = 100; land(false); }
        else {
          const fh = field.clientHeight || 300, ch = chip.offsetHeight || 46;
          chip.style.transform = `translate(-50%, ${Math.round((y / 100) * Math.max(0, fh - ch))}px)`;
        }
      }
      raf = requestAnimationFrame(loop);
    }
    spawn();
    raf = requestAnimationFrame(loop);
    return new Promise(r => { resolve = r; });
  }

  window.studyitGame = { sfx, isMuted, setMuted, shake, flash, float, boss, catcher, SFX };
})();
