// Theme-Engine + Persistenz-Helfer
const ls = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const THEMES = { ocean: ['Dark Ocean', '#415a77'], violet: ['Expressive Violet', '#c8a2ff'], sky: ['Electric Sky', '#00a8ff'], amoled: ['AMOLED Obsidian', '#000000'] };
const S = Object.assign({ theme: 'ocean', target: 6, wt: 100, red: 5.75, refresh: 0, abbr: {}, mode: 'dark', round: 'none', plus: 0.25, minus: 0.25, sync: 5, channel: /Android/i.test(navigator.userAgent) ? 'nightly' : 'stable', school: 'fallmerayer' }, ls('si.settings', {}));
function applyTheme() { document.documentElement.dataset.theme = S.theme; document.documentElement.dataset.mode = S.mode; }
function saveS() { save('si.settings', S); applyTheme(); }
applyTheme();
