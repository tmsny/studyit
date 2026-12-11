// StudyIt AI-Proxy + Admin-Panel.
// Prüft Firebase-Login, begrenzt Tokens pro Nutzer und spricht mit DeepSeek.
// Der API-Key liegt ausschließlich als Worker-Secret vor.

import ADMIN_HTML from './admin.html';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Max-Age': '86400'
};

const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let keyCache = { keys: null, expires: 0 };

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...headers }
  });
}

function fail(status, code, message) {
  return json({ error: code, message }, status);
}

function textResponse(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...headers } });
}

function b64urlBytes(value) {
  value = String(value).replace(/-/g, '+').replace(/_/g, '/');
  value += '='.repeat((4 - value.length % 4) % 4);
  const bin = atob(value);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function b64urlJson(value) {
  return JSON.parse(new TextDecoder().decode(b64urlBytes(value)));
}

function b64urlEncode(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlEncodeStr(value) {
  return b64urlEncode(new TextEncoder().encode(value));
}

async function sha256hex(value) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(data)));
  return b64urlEncode(new Uint8Array(sig));
}

function cookieValue(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

// ---------- Firebase-ID-Token ----------
async function googleKeys() {
  if (keyCache.keys && Date.now() < keyCache.expires) return keyCache.keys;
  const res = await fetch(JWK_URL);
  if (!res.ok) throw Object.assign(new Error('Google-Schlüssel nicht erreichbar.'), { status: 502 });
  const data = await res.json();
  const keys = new Map();
  for (const key of data.keys || []) if (key.kid) keys.set(key.kid, key);
  const cc = res.headers.get('cache-control') || '';
  const age = Number((cc.match(/max-age=(\d+)/) || [])[1] || 3600);
  keyCache = { keys, expires: Date.now() + Math.min(Math.max(age, 60), 21600) * 1000 };
  return keys;
}

async function verifyFirebase(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw Object.assign(new Error('Bitte anmelden.'), { status: 401, code: 'unauthorized' });
  const parts = token.split('.');
  if (parts.length !== 3) throw Object.assign(new Error('Ungültiges Token.'), { status: 401, code: 'unauthorized' });

  let header, payload;
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch {
    throw Object.assign(new Error('Ungültiges Token.'), { status: 401, code: 'unauthorized' });
  }
  if (header.alg !== 'RS256' || !header.kid) {
    throw Object.assign(new Error('Ungültiges Token.'), { status: 401, code: 'unauthorized' });
  }

  const keys = await googleKeys();
  const jwk = keys.get(header.kid);
  if (!jwk) throw Object.assign(new Error('Token-Schlüssel unbekannt.'), { status: 401, code: 'unauthorized' });

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' }, key, b64urlBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if (!ok) throw Object.assign(new Error('Token-Signatur ungültig.'), { status: 401, code: 'unauthorized' });

  const now = Math.floor(Date.now() / 1000);
  const project = env.FIREBASE_PROJECT_ID;
  if (!project) throw Object.assign(new Error('Server nicht konfiguriert.'), { status: 500, code: 'config' });
  if (payload.aud !== project) throw Object.assign(new Error('Token für anderes Projekt.'), { status: 401, code: 'unauthorized' });
  if (payload.iss !== `https://securetoken.google.com/${project}`) throw Object.assign(new Error('Token-Aussteller ungültig.'), { status: 401, code: 'unauthorized' });
  if (!payload.sub || typeof payload.sub !== 'string') throw Object.assign(new Error('Token ohne Nutzer.'), { status: 401, code: 'unauthorized' });
  if (!(payload.exp > now) || !(payload.iat <= now + 60)) throw Object.assign(new Error('Token abgelaufen.'), { status: 401, code: 'unauthorized' });

  return { uid: payload.sub, email: payload.email || null };
}

// ---------- Einstellungen / Nutzer ----------
async function getSettings(env) {
  const rows = await env.DB.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const row of rows.results || []) map[row.key] = row.value;
  return {
    ai_enabled: map.ai_enabled !== '0',
    maintenance: map.maintenance === '1',
    maintenance_message: map.maintenance_message || '',
    default_limit: Math.max(1, parseInt(map.default_limit || '80000', 10)),
    announcement: map.announcement || ''
  };
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind(key, String(value)).run();
}

async function ensureUser(env, uid, email) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO usage (uid, tokens, updated_at, email, created_at, last_seen, status)
     VALUES (?, 0, ?, ?, ?, ?, 'active')
     ON CONFLICT(uid) DO UPDATE SET
       email = COALESCE(excluded.email, usage.email),
       last_seen = excluded.last_seen`
  ).bind(uid, now, email || null, now, now).run();
}

async function getUser(env, uid) {
  return await env.DB.prepare('SELECT * FROM usage WHERE uid = ?').bind(uid).first();
}

function quotaFor(row, limit) {
  const used = Math.max(0, Number(row && row.tokens) || 0);
  const remaining = Math.max(0, limit - used);
  const percent = Math.min(100, Math.round((used / limit) * 1000) / 10);
  return { used, limit, remaining, percent };
}

function blockReason(settings, user) {
  if (settings.maintenance) {
    return { code: 'maintenance', status: 503, message: settings.maintenance_message || 'StudyIt ist gerade in Wartung. Bitte später erneut versuchen.' };
  }
  if (!settings.ai_enabled) {
    return { code: 'service_off', status: 503, message: 'Die KI-Funktionen sind vorübergehend deaktiviert.' };
  }
  if (user) {
    if (user.status === 'banned') return { code: 'banned', status: 403, message: user.message || 'Dein Konto wurde gesperrt.' };
    if (user.status === 'disabled') return { code: 'disabled', status: 403, message: user.message || 'Dein Konto wurde deaktiviert.' };
    if (user.status === 'deleted') return { code: 'deleted', status: 403, message: user.message || 'Dieses Konto wurde gelöscht.' };
  }
  return null;
}

function servicePayload(settings, user) {
  const blocked = blockReason(settings, user);
  return {
    ai_enabled: settings.ai_enabled,
    maintenance: settings.maintenance,
    maintenance_message: settings.maintenance_message,
    announcement: settings.announcement,
    status: (user && user.status) || 'active',
    blocked: !!blocked,
    code: blocked ? blocked.code : null,
    message: blocked ? blocked.message : ((user && user.message) || '')
  };
}

function userDto(row, defaultLimit) {
  const limit = row.limit_override != null ? Number(row.limit_override) : defaultLimit;
  return {
    uid: row.uid,
    email: row.email || '',
    tokens: Number(row.tokens) || 0,
    limit,
    limit_override: row.limit_override,
    percent: Math.min(100, Math.round(((Number(row.tokens) || 0) / Math.max(1, limit)) * 1000) / 10),
    status: row.status || 'active',
    message: row.message || '',
    note: row.note || '',
    created_at: row.created_at || row.updated_at || 0,
    last_seen: row.last_seen || row.updated_at || 0,
    updated_at: row.updated_at || 0
  };
}

// ---------- KI ----------
async function quotaResponse(env, uid, email) {
  await ensureUser(env, uid, email);
  const settings = await getSettings(env);
  const user = await getUser(env, uid);
  const limit = user.limit_override != null ? Number(user.limit_override) : settings.default_limit;
  return {
    ...quotaFor(user, limit),
    service: servicePayload(settings, user)
  };
}

async function chat(request, env) {
  const { uid, email } = await verifyFirebase(request, env);
  await ensureUser(env, uid, email);
  const settings = await getSettings(env);
  const user = await getUser(env, uid);
  const block = blockReason(settings, user);
  if (block) return fail(block.status, block.code, block.message);

  const limit = user.limit_override != null ? Number(user.limit_override) : settings.default_limit;
  const before = quotaFor(user, limit);
  if (before.remaining <= 0) {
    return json({
      error: 'limit',
      message: `Dein Token-Limit von ${before.limit.toLocaleString('de-DE')} ist erreicht.`,
      quota: before
    }, 429);
  }

  const rawLength = Number(request.headers.get('content-length') || 0);
  if (rawLength > 250000) return fail(413, 'too_large', 'Anfrage zu groß.');

  let body;
  try { body = await request.json(); }
  catch { return fail(400, 'invalid', 'Ungültige Anfrage.'); }
  if (!body || !Array.isArray(body.messages) || !body.messages.length) {
    return fail(400, 'invalid', 'Keine Nachrichten.');
  }

  const messages = body.messages.slice(0, 24).map(m => ({
    role: ['system', 'assistant', 'user'].includes(m && m.role) ? m.role : 'user',
    content: String((m && m.content) || '').slice(0, 30000)
  }));
  const jsonMode = !!body.json_mode;
  if (jsonMode && !messages.some(m => /\bjson\b/i.test(m.content))) {
    messages.push({ role: 'system', content: 'Antworte ausschließlich als gültiges JSON.' });
  }

  const payload = {
    model: env.DEEPSEEK_MODEL || 'deepseek-chat',
    messages,
    temperature: Math.min(2, Math.max(0, Number(body.temperature ?? 0.3))),
    max_tokens: Math.min(8000, Math.max(1, Number(body.max_tokens ?? 7000)))
  };
  if (jsonMode) payload.response_format = { type: 'json_object' };

  const base = String(env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  if (!env.DEEPSEEK_API_KEY) return fail(500, 'config', 'KI ist auf dem Server nicht konfiguriert.');

  const upstream = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.DEEPSEEK_API_KEY}` },
    body: JSON.stringify(payload)
  });
  const text = await upstream.text();
  if (!upstream.ok) {
    let message = text.slice(0, 300);
    try { message = JSON.parse(text).error?.message || message; } catch { }
    return fail(502, 'upstream', `DeepSeek: ${message}`);
  }

  let data;
  try { data = JSON.parse(text); }
  catch { return fail(502, 'upstream', 'Ungültige Antwort von DeepSeek.'); }

  const usage = data.usage || {};
  const usedTokens = Math.max(0,
    Number(usage.total_tokens) ||
    (Number(usage.prompt_tokens) || 0) + (Number(usage.completion_tokens) || 0)
  );

  if (usedTokens > 0) {
    await env.DB.batch([
      env.DB.prepare('UPDATE usage SET tokens = tokens + ?, updated_at = ?, last_seen = ? WHERE uid = ?')
        .bind(usedTokens, Date.now(), Date.now(), uid),
      env.DB.prepare('INSERT INTO usage_log (uid, tokens, ts) VALUES (?, ?, ?)')
        .bind(uid, usedTokens, Date.now())
    ]);
  }

  const after = await quotaResponse(env, uid, email);
  return json({
    content: data.choices?.[0]?.message?.content || '',
    usage: {
      prompt_tokens: Number(usage.prompt_tokens) || 0,
      completion_tokens: Number(usage.completion_tokens) || 0,
      total_tokens: usedTokens
    },
    quota: { used: after.used, limit: after.limit, remaining: after.remaining, percent: after.percent },
    service: after.service
  });
}

// ---------- Admin-Session ----------
function sessionCookie(token, maxAge = 43200) {
  return `studyit_admin=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

async function createSession(env) {
  const payload = b64urlEncodeStr(JSON.stringify({ exp: Date.now() + 12 * 3600 * 1000, v: 1 }));
  return `${payload}.${await hmac(env.SESSION_SECRET, payload)}`;
}

async function isAdmin(request, env) {
  if (!env.SESSION_SECRET) return false;
  const raw = cookieValue(request, 'studyit_admin');
  if (!raw) return false;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return false;
  const expected = await hmac(env.SESSION_SECRET, payload);
  if (!safeEqual(sig, expected)) return false;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlBytes(payload)));
    return data.exp > Date.now();
  } catch { return false; }
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
}

async function loginLimited(env, ip) {
  const row = await env.DB.prepare('SELECT attempts, ts FROM admin_login WHERE ip = ?').bind(ip).first();
  if (!row) return false;
  return Date.now() - row.ts < 15 * 60 * 1000 && row.attempts >= 8;
}

async function loginFailed(env, ip) {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO admin_login (ip, attempts, ts) VALUES (?, 1, ?)
     ON CONFLICT(ip) DO UPDATE SET
       attempts = CASE WHEN ? - admin_login.ts > 900000 THEN 1 ELSE admin_login.attempts + 1 END,
       ts = excluded.ts`
  ).bind(ip, now, now).run();
}

async function loginSucceeded(env, ip) {
  await env.DB.prepare('DELETE FROM admin_login WHERE ip = ?').bind(ip).run();
}

// ---------- Admin-API ----------
async function adminLogin(request, env) {
  const ip = clientIp(request);
  if (await loginLimited(env, ip)) return fail(429, 'rate_limited', 'Zu viele Versuche. Bitte 15 Minuten warten.');
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return fail(500, 'config', 'Admin ist nicht konfiguriert.');
  let body;
  try { body = await request.json(); } catch { return fail(400, 'invalid', 'Ungültige Anfrage.'); }
  const expected = await sha256hex(env.ADMIN_PASSWORD);
  const given = await sha256hex(body && body.password || '');
  if (!safeEqual(expected, given)) {
    await loginFailed(env, ip);
    return fail(401, 'invalid_password', 'Passwort falsch.');
  }
  await loginSucceeded(env, ip);
  const token = await createSession(env);
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(token) });
}

async function adminOverview(env) {
  const settings = await getSettings(env);
  const now = Date.now();
  const stats = await env.DB.prepare(
    `SELECT
       COUNT(*) AS users,
       COALESCE(SUM(tokens), 0) AS tokens,
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN status IN ('banned', 'disabled', 'deleted') THEN 1 ELSE 0 END) AS blocked,
       SUM(CASE WHEN last_seen > ? THEN 1 ELSE 0 END) AS online
     FROM usage`
  ).bind(now - 86400000).first();
  const activity = await env.DB.prepare(
    `SELECT l.uid, l.tokens, l.ts, u.email, u.status
     FROM usage_log l LEFT JOIN usage u ON u.uid = l.uid
     ORDER BY l.ts DESC LIMIT 25`
  ).all();
  return {
    stats: {
      users: Number(stats.users) || 0,
      tokens: Number(stats.tokens) || 0,
      active: Number(stats.active) || 0,
      blocked: Number(stats.blocked) || 0,
      online: Number(stats.online) || 0
    },
    settings,
    activity: activity.results || []
  };
}

async function adminUsers(env, url) {
  const settings = await getSettings(env);
  const q = (url.searchParams.get('q') || '').trim();
  const status = url.searchParams.get('status') || 'all';
  const sortParam = url.searchParams.get('sort') || 'last_seen';
  const dir = (url.searchParams.get('dir') || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const sort = ['last_seen', 'created_at', 'tokens', 'email'].includes(sortParam) ? sortParam : 'last_seen';
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const size = Math.min(100, Math.max(10, parseInt(url.searchParams.get('size') || '50', 10) || 50));
  const where = [], params = [];

  if (status === 'all') where.push("status <> 'deleted'");
  else { where.push('status = ?'); params.push(status); }
  if (q) {
    where.push("(COALESCE(email, '') LIKE ? OR uid LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }
  const sqlWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS c FROM usage ${sqlWhere}`).bind(...params).first();
  const total = Number(totalRow.c) || 0;
  const rows = await env.DB.prepare(
    `SELECT * FROM usage ${sqlWhere} ORDER BY ${sort} ${dir} LIMIT ? OFFSET ?`
  ).bind(...params, size, (page - 1) * size).all();

  return {
    users: (rows.results || []).map(r => userDto(r, settings.default_limit)),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / size)),
    settings
  };
}

async function adminUser(env, uid) {
  const settings = await getSettings(env);
  const row = await getUser(env, uid);
  if (!row) return null;
  return userDto(row, settings.default_limit);
}

async function applyUserUpdate(env, uid, body, settings) {
  const row = await getUser(env, uid);
  if (!row) return null;
  let status = row.status || 'active';
  let message = row.message || '';
  let note = row.note || '';
  let limit = row.limit_override;
  let tokens = Number(row.tokens) || 0;

  if (body.status && ['active', 'disabled', 'banned', 'deleted'].includes(body.status)) status = body.status;
  if (typeof body.message === 'string') message = body.message.slice(0, 500);
  if (typeof body.note === 'string') note = body.note.slice(0, 500);
  if (body.reset === true) tokens = 0;
  if (body.limit_override === null) limit = null;
  else if (body.limit_override != null && Number.isFinite(Number(body.limit_override))) {
    limit = Math.max(0, Math.round(Number(body.limit_override)));
  }
  if (body.add_budget != null && Number.isFinite(Number(body.add_budget))) {
    const base = row.limit_override != null ? Number(row.limit_override) : settings.default_limit;
    limit = Math.max(0, Math.round(base + Number(body.add_budget)));
  }

  await env.DB.prepare(
    `UPDATE usage SET status = ?, message = ?, note = ?, limit_override = ?, tokens = ?, updated_at = ?
     WHERE uid = ?`
  ).bind(status, message, note, limit, tokens, Date.now(), uid).run();
  return adminUser(env, uid);
}

async function adminSettings(request, env) {
  let body;
  try { body = await request.json(); } catch { return fail(400, 'invalid', 'Ungültige Anfrage.'); }
  const current = await getSettings(env);
  if (typeof body.ai_enabled === 'boolean') await setSetting(env, 'ai_enabled', body.ai_enabled ? '1' : '0');
  if (typeof body.maintenance === 'boolean') await setSetting(env, 'maintenance', body.maintenance ? '1' : '0');
  if (typeof body.maintenance_message === 'string') await setSetting(env, 'maintenance_message', body.maintenance_message.slice(0, 500));
  if (typeof body.announcement === 'string') await setSetting(env, 'announcement', body.announcement.slice(0, 500));
  if (body.default_limit != null && Number.isFinite(Number(body.default_limit))) {
    await setSetting(env, 'default_limit', Math.max(1, Math.round(Number(body.default_limit))));
  }
  return json({ settings: await getSettings(env) });
}

async function adminBulk(request, env) {
  let body;
  try { body = await request.json(); } catch { return fail(400, 'invalid', 'Ungültige Anfrage.'); }
  const uids = Array.isArray(body.uids) ? body.uids.filter(x => typeof x === 'string').slice(0, 200) : [];
  if (!uids.length) return fail(400, 'invalid', 'Keine Nutzer ausgewählt.');
  const settings = await getSettings(env);
  const action = body.action;
  let count = 0;
  for (const uid of uids) {
    if (action === 'delete') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM usage WHERE uid = ?').bind(uid),
        env.DB.prepare('DELETE FROM usage_log WHERE uid = ?').bind(uid)
      ]);
      count++;
    } else if (action === 'reset') {
      const r = await applyUserUpdate(env, uid, { reset: true }, settings);
      if (r) count++;
    } else if (action === 'active' || action === 'disabled' || action === 'banned') {
      const r = await applyUserUpdate(env, uid, { status: action }, settings);
      if (r) count++;
    } else if (action === 'add_budget') {
      const r = await applyUserUpdate(env, uid, { add_budget: Number(body.value) || 0 }, settings);
      if (r) count++;
    }
  }
  return json({ updated: count });
}

async function adminExport(env) {
  const rows = await env.DB.prepare('SELECT * FROM usage ORDER BY last_seen DESC').all();
  const settings = await getSettings(env);
  const esc = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = ['uid,email,tokens,limit,percent,status,message,note,created_at,last_seen'];
  for (const row of rows.results || []) {
    const u = userDto(row, settings.default_limit);
    lines.push([u.uid, u.email, u.tokens, u.limit, u.percent, u.status, u.message, u.note,
      new Date(u.created_at).toISOString(), new Date(u.last_seen).toISOString()].map(esc).join(','));
  }
  return new Response(lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="studyit-users.csv"',
      'Cache-Control': 'no-store'
    }
  });
}

// ---------- Router ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    try {
      if (url.pathname === '/health') {
        const settings = await getSettings(env);
        return json({
          ok: true,
          limit: settings.default_limit,
          project: env.FIREBASE_PROJECT_ID || null,
          ai_enabled: settings.ai_enabled,
          maintenance: settings.maintenance
        });
      }

      if (url.pathname === '/ai/usage' && request.method === 'GET') {
        const { uid, email } = await verifyFirebase(request, env);
        return json(await quotaResponse(env, uid, email));
      }
      if (url.pathname === '/ai/chat' && request.method === 'POST') {
        return await chat(request, env);
      }

      if (url.pathname === '/admin' || url.pathname === '/admin/') {
        return new Response(ADMIN_HTML, {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }

      if (url.pathname === '/admin/api/login' && request.method === 'POST') {
        return await adminLogin(request, env);
      }

      if (url.pathname.startsWith('/admin/api/')) {
        if (url.pathname === '/admin/api/logout' && request.method === 'POST') {
          return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
        }
        if (!(await isAdmin(request, env))) return fail(401, 'unauthorized', 'Bitte anmelden.');

        if (url.pathname === '/admin/api/me') return json({ ok: true });
        if (url.pathname === '/admin/api/overview') return json(await adminOverview(env));
        if (url.pathname === '/admin/api/users' && request.method === 'GET') return json(await adminUsers(env, url));
        if (url.pathname === '/admin/api/settings' && request.method === 'POST') return await adminSettings(request, env);
        if (url.pathname === '/admin/api/bulk' && request.method === 'POST') return await adminBulk(request, env);
        if (url.pathname === '/admin/api/export') return await adminExport(env);

        const m = url.pathname.match(/^\/admin\/api\/users\/([^/]+)$/);
        if (m) {
          const uid = decodeURIComponent(m[1]);
          if (request.method === 'GET') {
            const user = await adminUser(env, uid);
            return user ? json({ user }) : fail(404, 'not_found', 'Nutzer nicht gefunden.');
          }
          if (request.method === 'PATCH') {
            let body;
            try { body = await request.json(); } catch { return fail(400, 'invalid', 'Ungültige Anfrage.'); }
            const settings = await getSettings(env);
            const user = await applyUserUpdate(env, uid, body, settings);
            return user ? json({ user }) : fail(404, 'not_found', 'Nutzer nicht gefunden.');
          }
          if (request.method === 'DELETE') {
            await env.DB.batch([
              env.DB.prepare('DELETE FROM usage WHERE uid = ?').bind(uid),
              env.DB.prepare('DELETE FROM usage_log WHERE uid = ?').bind(uid)
            ]);
            return json({ ok: true });
          }
        }
        return fail(404, 'not_found', 'Nicht gefunden.');
      }

      return fail(404, 'not_found', 'Nicht gefunden.');
    } catch (e) {
      return fail(e.status || 500, e.code || 'server', String(e.message || e));
    }
  }
};
