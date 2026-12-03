// Parser: Quill-Delta/HTML -> DOM, sichere Textausgabe, Fach-Kürzel
const URL_RE = /(https?:\/\/[^\s<>"']+)/g;
const SKIP_KEY = /(^id$|Id$|_id$|url|href|token|color|uuid|hash|^type$)/i;
function htmlText(s) {
  const d = new DOMParser().parseFromString(s, 'text/html');
  d.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  d.querySelectorAll('p,div,li,h1,h2,h3,h4,blockquote').forEach(e => e.append('\n'));
  return d.body.textContent;
}
const deltaPlain = ops => (ops || []).map(o => typeof o.insert === 'string' ? o.insert : '').join('');
// Zentrale Funktion: macht aus JEDEM Wert lesbaren Text (Quill-Delta, JSON-String, Objekt, HTML) – nie rohes JSON.
function extractReadableText(raw, depth = 0) {
  if (raw == null || depth > 5) return '';
  let x = raw;
  if (typeof x === 'string') {
    const t = x.trim();
    if (t[0] === '{' || t[0] === '[') { try { x = JSON.parse(t); } catch { return /^(\{"|\[\{)/.test(t) ? t.replace(/[{}\[\]"]/g, '') : t; } }
    else return /<[a-z][\s\S]*>/i.test(x) ? htmlText(x).trim() : x;
  }
  if (typeof x === 'number' || typeof x === 'boolean') return String(x);
  if (Array.isArray(x)) {
    if (x.length && x.every(o => o && typeof o === 'object' && 'insert' in o)) return deltaPlain(x).trim();
    return x.map(v => extractReadableText(v, depth + 1)).filter(Boolean).join(', ');
  }
  if (typeof x === 'object') {
    const ops = x.ops || x.delta?.ops; if (ops) return deltaPlain(ops).trim();
    const fn = [x.firstName, x.lastName].filter(Boolean).join(' '); if (fn) return fn;
    for (const k of ['name', 'label', 'title', 'text', 'content', 'description', 'subject', 'message', 'shortName', 'abbreviation']) {
      if (x[k] != null) { const r = extractReadableText(x[k], depth + 1); if (r) return r; }
    }
    return Object.entries(x).filter(([k]) => !SKIP_KEY.test(k)).map(([, v]) => (typeof v === 'object' || typeof v === 'string') ? extractReadableText(v, depth + 1) : '').filter(Boolean).join(' · ');
  }
  return '';
}
const txt = v => {
  const s = extractReadableText(v).replace(/\s+/g, ' ').trim();
  return s === 'null' || s === 'undefined' ? '' : s;
};
const ABBR = { mathematik: 'MATH', informatik: 'INF', italienisch: 'ITA', deutsch: 'DEU', englisch: 'ENG', geschichte: 'GES', geografie: 'GEO', geographie: 'GEO', physik: 'PHY', chemie: 'CHE', biologie: 'BIO', religion: 'REL', sport: 'SPO', bewegung: 'BEW', latein: 'LAT', französisch: 'FRA', philosophie: 'PHI', kunst: 'KUN', musik: 'MUS', wirtschaft: 'WIR', recht: 'REC' };
function abbr(name) {
  const n = txt(name).trim(); if (!n) return '?';
  const ov = (typeof S !== 'undefined' && S.abbr || {})[n.toLowerCase()]; if (ov) return ov;
  const k = n.toLowerCase().split(/[\s,(\-]/)[0]; if (ABBR[k]) return ABBR[k];
  if (n.length <= 4) return n.toUpperCase();
  const w = n.split(/\s+/).filter(x => x.length > 2);
  return (w.length > 1 ? w.map(x => x[0]).join('') : n.slice(0, 3)).toUpperCase();
}
function linkify(text) {                // Klartext-URLs -> <a>
  const out = []; let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    if (m.index > last) out.push(document.createTextNode(text.slice(last, m.index)));
    const url = m[0].replace(/[.,;:)]+$/, '');
    out.push(Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener', textContent: url }));
    last = m.index + url.length;
  }
  if (last < text.length) out.push(document.createTextNode(text.slice(last)));
  return out;
}
const safeHref = u => /^(https?:|mailto:)/i.test(u || '');

function deltaToNodes(ops) {
  const out = []; let line = [], list = null, listType = null;
  const inline = (text, a = {}) => {
    let n = document.createElement('span'); n.append(...(a.link ? [document.createTextNode(text)] : linkify(text)));
    const wrap = (tag, props) => { const e = Object.assign(document.createElement(tag), props); e.append(n); n = e; };
    if (a.code) wrap('code'); if (a.bold) wrap('strong'); if (a.italic) wrap('em'); if (a.underline) wrap('u'); if (a.strike) wrap('s');
    if (a.link && safeHref(a.link)) wrap('a', { href: a.link, target: '_blank', rel: 'noopener' });
    return n;
  };
  const flush = (a = {}) => {
    if (a.list) {
      const t = a.list === 'ordered' ? 'ol' : 'ul';
      if (!list || listType !== t) { list = document.createElement(t); listType = t; out.push(list); }
      const li = document.createElement('li'); li.append(...line); list.append(li);
    } else {
      list = null;
      const el = document.createElement(a.header ? 'h3' : a.blockquote ? 'blockquote' : 'p');
      if (line.length) el.append(...line); else el.append(document.createElement('br'));
      out.push(el);
    }
    line = [];
  };
  for (const op of ops || []) {
    const a = op.attributes || {};
    if (typeof op.insert === 'string') {
      const parts = op.insert.split('\n');
      parts.forEach((seg, i) => { if (seg) line.push(inline(seg, a)); if (i < parts.length - 1) flush(a); });
    } else if (op.insert) line.push(document.createTextNode('🖼'));
  }
  if (line.length) flush();
  return out;
}

const OK_TAGS = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'P', 'DIV', 'SPAN', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'CODE', 'PRE']);
function htmlToNodes(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const clean = n => {
    if (n.nodeType === 3) return [document.createTextNode(n.textContent)];
    if (n.nodeType !== 1) return [];
    const kids = [...n.childNodes].flatMap(clean);
    if (!OK_TAGS.has(n.tagName)) return n.tagName === 'SCRIPT' || n.tagName === 'STYLE' ? [] : kids;
    const e = document.createElement(n.tagName.toLowerCase());
    if (n.tagName === 'A') { const href = n.getAttribute('href'); if (safeHref(href)) Object.assign(e, { href, target: '_blank', rel: 'noopener' }); }
    e.append(...kids); return [e];
  };
  return [...doc.body.childNodes].flatMap(clean);
}
function richText(v) {                  // Quill-JSON (String/Objekt/Array), HTML oder Klartext
  let x = v;
  if (typeof x === 'string') { const t = x.trim(); if (t[0] === '{' || t[0] === '[') { try { x = JSON.parse(t); } catch { } } }
  if (Array.isArray(x)) x = { ops: x };
  if (x && typeof x === 'object') { const ops = x.ops || x.delta?.ops; return ops ? deltaToNodes(ops) : [Object.assign(document.createElement('p'), { textContent: txt(x) })]; }
  const s = String(x ?? '');
  if (/<[a-z][\s\S]*>/i.test(s)) return htmlToNodes(s);
  return s.split(/\n{2,}/).map(par => { const p = document.createElement('p'); p.append(...linkify(par)); return p; });
}
function plainPreview(v, n = 90) { const d = document.createElement('div'); d.append(...richText(v)); return d.textContent.replace(/\s+/g, ' ').trim().slice(0, n); }
