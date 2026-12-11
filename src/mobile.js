// Android: 4 Haupt-Tabs + Extras. Auf Desktop bleibt die normale Navigation.
(() => {
  if (!/Android/i.test(navigator.userAgent)) return;

  // Kein Browser-Gefâ”œâ•hl: keine Langdruck-Menâ”œÃ±s, kein Doppeltipp-Zoom.
  document.addEventListener('contextmenu', e => {
    if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault();
  }, { passive: false });
  document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });

  const MAIN = [
    ['home', picon('home'), 'Start'],
    ['grades', picon('grades'), 'Noten'],
    ['hw', picon('hw'), 'Hausaufgaben'],
    ['plan', picon('plan'), 'Lernplan']
  ];
  const EXTRA = [
    ['learn', picon('learn'), 'Kurse'],
    ['cards', picon('cards'), 'Karten'],
    ['cal', picon('cal'), 'Kalender'],
    ['msg', picon('msg'), 'Post'],
    ['abs', picon('abs'), 'Absenzen'],
    ['set', picon('set'), 'Optionen']
  ];
  const extraIds = EXTRA.map(x => x[0]);

  function mark(v) {
    const nav = $('nav'); if (!nav) return;
    [...nav.children].forEach(b => b.classList.toggle('on', b.id === 'n-' + v || (b.id === 'n-extra' && extraIds.includes(v))));
  }

  function build() {
    const nav = $('nav'); if (!nav) return;
    nav.replaceChildren(
      ...MAIN.map(([id, ic, l]) => h('button', { id: 'n-' + id, title: l, onclick: () => go(id) }, ic, h('span', { className: 'l' }, l))),
      h('button', { id: 'n-extra', title: 'Extras', onclick: openExtras }, picon('extra'), h('span', { className: 'l' }, 'Extras'))
    );
    mark(view);
  }

  function openExtras() {
    mark('extra');
    sheet(
      h('h2', {}, 'Extras'),
      h('p', { className: 'mut', style: 'margin-top:-4px' }, 'Weitere Bereiche'),
      h('div', { className: 'extras-grid' }, EXTRA.map(([id, ic, l]) => h('button', {
        className: 'extras-item',
        onclick: () => { $('sheet').close(); go(id); }
      }, h('span', { className: 'extras-ic' }, ic), h('span', {}, l))))
    );
  }

  // start() baut die Standard-Nav – danach ersetzen.
  const _start = start;
  start = function () { _start.apply(this, arguments); build(); };

  // go() markiert die aktive Ansicht; Extras-Ansichten markieren den Extras-Button.
  const _go = go;
  go = async function (v, cachedOnly) { const r = await _go(v, cachedOnly); mark(v); return r; };

  if (!$('shell').hidden) build();
  window.studyitMobile = { build, openExtras };
})();
