// StudyIt Sync-Server (Cloudflare Worker + D1).
// Speichert NUR verschlüsselte Datensätze (Ende-zu-Ende-Verschlüsselung im Client). Der Server kennt weder Passwort noch Schlüssel noch Klartext.
// Konto = SHA-256 des vom Client abgeleiteten Zugangstokens. Neue Konten brauchen (falls gesetzt) den geheimen SETUP_CODE.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type,x-setup-code', 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'access-control-max-age': '86400' };
const MAX_BODY = 512 * 1024, MAX_BATCH = 200, MAX_RECORDS = 3000, MAX_CT = 90000, PAGE = 500;
const enc = new TextEncoder();
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const safeEq = (a, b) => { a = String(a); b = String(b); if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const HID = /^[A-Za-z0-9_-]{43}$/, B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    if (url.pathname === '/v1/health') return json({ ok: true });
    if (url.pathname !== '/v1/sync') return json({ error: 'not found' }, 404);
    const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('authorization') || '');
    if (!m) return json({ error: 'auth' }, 401);
    const db = env.DB, user = await sha256(m[1]);
    const acct = await db.prepare('SELECT rev FROM users WHERE id=?').bind(user).first();

    if (req.method === 'GET') {                                           // Delta-Abruf
      if (!acct) return json({ exists: false, rev: 0, records: [], more: false });
      const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
      const { results } = await db.prepare('SELECT hid, ts, dev, iv, ct, rev FROM records WHERE user=? AND rev>? ORDER BY rev LIMIT ?').bind(user, since, PAGE + 1).all();
      const more = results.length > PAGE, records = results.slice(0, PAGE);
      return json({ exists: true, rev: records.length ? records[records.length - 1].rev : acct.rev, head: acct.rev, records, more });
    }
    if (req.method === 'DELETE') {                                        // Konto + alle Daten löschen
      await db.batch([db.prepare('DELETE FROM records WHERE user=?').bind(user), db.prepare('DELETE FROM users WHERE id=?').bind(user)]);
      return json({ ok: true });
    }
    if (req.method !== 'POST') return json({ error: 'method' }, 405);

    const raw = await req.text();
    if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413);
    let body; try { body = JSON.parse(raw); } catch { return json({ error: 'json' }, 400); }
    const recs = body && body.records;
    if (!Array.isArray(recs) || recs.length > MAX_BATCH) return json({ error: 'records' }, 400);
    for (const r of recs) {
      if (!r || !HID.test(r.hid) || !Number.isSafeInteger(r.ts) || r.ts < 0 || typeof r.dev !== 'string' || r.dev.length > 24 || !/^[A-Za-z0-9]+$/.test(r.dev)
        || typeof r.iv !== 'string' || r.iv.length !== 16 || !B64.test(r.iv) || typeof r.ct !== 'string' || r.ct.length > MAX_CT || !B64.test(r.ct)) return json({ error: 'record' }, 400);
    }
    if (!acct) {                                                          // neues Konto: nur mit Setup-Code (falls konfiguriert)
      if (env.SETUP_CODE && !safeEq(req.headers.get('x-setup-code') || '', env.SETUP_CODE)) return json({ error: 'setup code' }, 403);
      await db.prepare('INSERT OR IGNORE INTO users(id, rev, created) VALUES(?, 0, ?)').bind(user, Date.now()).run();
    }
    const cnt = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE user=?').bind(user).first();
    if (cnt.n + recs.length > MAX_RECORDS + 200) return json({ error: 'quota' }, 413);
    const have = new Map();
    for (let i = 0; i < recs.length; i += 50) {
      const part = recs.slice(i, i + 50), q = part.map(() => '?').join(',');
      const { results } = await db.prepare(`SELECT hid, ts, dev FROM records WHERE user=? AND hid IN (${q})`).bind(user, ...part.map(r => r.hid)).all();
      for (const r of results) have.set(r.hid, r);
    }
    const accepted = [], rejected = [], stmts = [];
    for (const r of recs) {                                               // Last-Writer-Wins (ts, dann dev)
      const o = have.get(r.hid);
      if (o && !(r.ts > o.ts || (r.ts === o.ts && r.dev > o.dev))) { rejected.push(r.hid); continue; }
      accepted.push(r.hid);
      stmts.push(db.prepare('UPDATE users SET rev = rev + 1 WHERE id=?').bind(user));
      stmts.push(db.prepare(`INSERT INTO records(user, hid, ts, dev, iv, ct, rev) VALUES(?,?,?,?,?,?,(SELECT rev FROM users WHERE id=?))
        ON CONFLICT(user, hid) DO UPDATE SET ts=excluded.ts, dev=excluded.dev, iv=excluded.iv, ct=excluded.ct, rev=excluded.rev
        WHERE excluded.ts > records.ts OR (excluded.ts = records.ts AND excluded.dev > records.dev)`).bind(user, r.hid, r.ts, r.dev, r.iv, r.ct, user));
    }
    if (stmts.length) await db.batch(stmts);
    const now = await db.prepare('SELECT rev FROM users WHERE id=?').bind(user).first();
    return json({ ok: true, rev: now.rev, accepted, rejected });
  }
};
