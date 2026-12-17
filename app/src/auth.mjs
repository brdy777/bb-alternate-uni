/**
 * GitHub OAuth + HMAC-SHA256 signed session cookies + private allowlist gate.
 * Uses only Web Crypto API (works natively in Cloudflare Workers and Node 20+).
 */

import { ROLES, isValidGitHubLogin, normalizeLogin } from './reducer.mjs';

export const SESSION_COOKIE = 'bb_room_session';
export const STATE_COOKIE = 'bb_oauth_state';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function hasSessionSecret(secret) {
  return typeof secret === 'string' && secret.length >= 16;
}

async function importHmacKey(secret) {
  if (!hasSessionSecret(secret)) {
    throw new Error('SESSION_SECRET must be configured (minimum 16 characters).');
  }
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signToken(payload, secret) {
  const key = await importHmacKey(secret);
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

export async function verifyToken(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!parts || parts[0] !== token) return null;
  const [, body, sigPart] = parts;
  try {
    const key = await importHmacKey(secret);
    const sig = fromBase64Url(sigPart);
    const ok = await crypto.subtle.verify('HMAC', key, sig, encoder.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(body)));
    if (!payload || !Number.isSafeInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader) {
  const map = Object.create(null);
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    map[k] = v;
  }
  return map;
}

export function buildCookie(name, value, { maxAge, secure = true } = {}) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secure) parts.push('Secure');
  if (typeof maxAge === 'number') parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

export function parseAdminLogins(env) {
  const raw = env.ADMIN_GITHUB_LOGINS ?? 'brdy777';
  return new Set(
    raw
      .split(/[,\s]+/)
      .map(normalizeLogin)
      .filter(isValidGitHubLogin),
  );
}

/**
 * Re-checks live membership & role in D1 (plus bootstrapped ADMIN_GITHUB_LOGINS)
 * so revocations and role changes apply immediately on the next request.
 */
export async function resolveMember(env, login) {
  if (typeof login !== 'string' || !isValidGitHubLogin(login)) return null;
  const norm = normalizeLogin(login);
  const admins = parseAdminLogins(env);
  let row = null;
  if (env.DB) {
    row = await env.DB.prepare('SELECT github_login, display_name, role FROM members WHERE github_login = ?')
      .bind(norm)
      .first();
  }
  if (admins.has(norm)) {
    return {
      login: norm,
      display_name: row?.display_name || norm,
      role: 'admin',
      bootstrapped: true,
    };
  }
  if (!row || !ROLES.has(row.role)) return null;
  return {
    login: row.github_login,
    display_name: row.display_name || row.github_login,
    role: row.role,
    bootstrapped: false,
  };
}

export async function getAuthenticatedMember(req, env) {
  const cookies = parseCookies(req.headers.get('Cookie'));
  const raw = cookies[SESSION_COOKIE];
  if (!raw || !env.SESSION_SECRET) return null;
  const session = await verifyToken(raw, env.SESSION_SECRET);
  if (!session?.login) return null;
  const member = await resolveMember(env, session.login);
  if (!member) return null;
  return {
    ...member,
    name: session.name || member.display_name || member.login,
    avatar: session.avatar || '',
  };
}

export async function createSessionCookie(user, env, secure) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const token = await signToken(
    {
      login: normalizeLogin(user.login),
      name: String(user.name || user.login).slice(0, 80),
      avatar: String(user.avatar || '').slice(0, 240),
      exp,
    },
    env.SESSION_SECRET,
  );
  return buildCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS, secure });
}

export function clearSessionCookie(secure) {
  return buildCookie(SESSION_COOKIE, '', { maxAge: 0, secure });
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderGatePage({ title, heading, message, actionHref = '', actionLabel = '', secondary = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #111612; color: #f3f1e9; padding: 1rem; }
  .box { max-width: 26rem; width: 100%; background: #19211b; border: 1px solid #324437; border-radius: 0.6rem; padding: 1.4rem 1.5rem; }
  .badge { display: inline-grid; place-items: center; width: 2rem; height: 2rem; border-radius: 0.35rem;
    background: linear-gradient(135deg, #275a31, #19381f); border: 1px solid #59a867; font-weight: 800; color: #d5f9d3; margin-bottom: 0.7rem; }
  h1 { margin: 0 0 0.45rem; font-size: 1.25rem; }
  p { margin: 0 0 1rem; color: #a6b9aa; font-size: 0.92rem; }
  .btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; padding: 0.58rem 1rem;
    border-radius: 0.42rem; background: #265931; border: 1px solid #5ca86a; color: #eefced;
    font-weight: 600; text-decoration: none; cursor: pointer; box-sizing: border-box; }
  .btn:hover { background: #2f6e3d; color: #fff; }
  .sub { margin-top: 0.85rem; font-size: 0.82rem; color: #a6b9aa; text-align: center; }
  .sub a { color: #9de09a; }
</style>
</head>
<body>
  <main class="box">
    <div class="badge">Bb</div>
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(message)}</p>
    ${actionHref ? `<a class="btn" href="${escapeHtml(actionHref)}">${escapeHtml(actionLabel)}</a>` : ''}
    ${secondary ? `<div class="sub">${secondary}</div>` : ''}
  </main>
</body>
</html>`;
}
