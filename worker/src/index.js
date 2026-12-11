// StudyIt AI-Proxy: prüft Firebase-Login, begrenzt Tokens pro Nutzer und
// spricht mit DeepSeek. Der API-Key liegt ausschließlich als Worker-Secret vor.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400'
};

const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let keyCache = { keys: null, expires: 0 };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS }
  });
}

function fail(status, code, message) {
  return json({ error: code, message }, status);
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

  const key = await crypto.subtle.importKey(
    'jwk', jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['verify']
  );
  const ok = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    b64urlBytes(parts[2]),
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

  return payload.sub;
}

async function quota(env, uid) {
  const limit = Math.max(1, parseInt(env.TOKEN_LIMIT || '80000', 10));
  const row = await env.DB.prepare('SELECT tokens FROM usage WHERE uid = ?').bind(uid).first();
  const used = Math.max(0, Number(row && row.tokens) || 0);
  const remaining = Math.max(0, limit - used);
  const percent = Math.min(100, Math.round((used / limit) * 1000) / 10);
  return { used, limit, remaining, percent };
}

async function chat(request, env) {
  const uid = await verifyFirebase(request, env);
  const before = await quota(env, uid);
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
    await env.DB.prepare(
      `INSERT INTO usage (uid, tokens, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET tokens = tokens + excluded.tokens, updated_at = excluded.updated_at`
    ).bind(uid, usedTokens, Date.now()).run();
  }

  const after = await quota(env, uid);
  return json({
    content: data.choices?.[0]?.message?.content || '',
    usage: {
      prompt_tokens: Number(usage.prompt_tokens) || 0,
      completion_tokens: Number(usage.completion_tokens) || 0,
      total_tokens: usedTokens
    },
    quota: after
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    try {
      if (url.pathname === '/health') {
        return json({ ok: true, limit: Number(env.TOKEN_LIMIT || 80000), project: env.FIREBASE_PROJECT_ID || null });
      }
      if (url.pathname === '/ai/usage' && request.method === 'GET') {
        const uid = await verifyFirebase(request, env);
        return json({ ...(await quota(env, uid)) });
      }
      if (url.pathname === '/ai/chat' && request.method === 'POST') {
        return await chat(request, env);
      }
      return fail(404, 'not_found', 'Nicht gefunden.');
    } catch (e) {
      return fail(e.status || 500, e.code || 'server', String(e.message || e));
    }
  }
};
