/**
 * Cloudflare Worker for the Private, Invite-Only Breaking Bad AU Writers' Room.
 *
 * Security model:
 * - Every route (including static assets via run_worker_first = true) passes through this Worker.
 * - Unauthenticated users or non-invited GitHub accounts never receive any repo/episode/lore content.
 * - Membership and roles are re-checked in D1 on every request.
 * - Contributors can read and pitch/comment; only Editors & Admins can accept, incorporate, or lock canon.
 * - Only Admins can manage members or trigger manual Git sync.
 */

import {
  ROLES,
  RoomError,
  applyEvent,
  canContribute,
  cleanText,
  isEditor,
  isValidGitHubLogin,
  normalizeLogin,
  replayEvents,
} from './reducer.mjs';
import {
  STATE_COOKIE,
  buildCookie,
  clearSessionCookie,
  createSessionCookie,
  getAuthenticatedMember,
  hasSessionSecret,
  parseAdminLogins,
  parseCookies,
  renderGatePage,
  resolveMember,
} from './auth.mjs';
import { syncEventsToGitHub } from './github_sync.mjs';

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

const json = (body, status = 200, extraHeaders = {}) =>
  Response.json(body, { status, headers: { ...SECURITY_HEADERS, ...extraHeaders } });

const htmlResponse = (html, status = 200, extraHeaders = {}) =>
  new Response(html, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      ...extraHeaders,
    },
  });

async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

async function loadBaseData(env, url) {
  if (env.BASE_ROOM_DATA) {
    return typeof env.BASE_ROOM_DATA === 'string' ? JSON.parse(env.BASE_ROOM_DATA) : env.BASE_ROOM_DATA;
  }
  const assetRes = await env.ASSETS.fetch(new Request(new URL('/base-room.json', url.origin)));
  if (!assetRes.ok) throw new RoomError('Base room snapshot missing from deployment.', 503);
  return assetRes.json();
}

async function loadAllEvents(env) {
  const { results } = await env.DB.prepare(
    'SELECT seq, scope, target_id, action, actor, role, created_at, payload_json, git_commit_sha FROM events ORDER BY seq',
  ).all();
  return results.map(row => ({
    seq: row.seq,
    scope: row.scope,
    target_id: row.target_id,
    action: row.action,
    actor: row.actor,
    role: row.role,
    created_at: row.created_at,
    payload: JSON.parse(row.payload_json),
    git_commit_sha: row.git_commit_sha || null,
  }));
}

function summarizeRecent(events) {
  return events.slice(-15).reverse().map(e => ({
    seq: e.seq,
    scope: e.scope,
    target_id: e.target_id,
    action: e.action,
    actor: e.actor,
    at: e.created_at,
    synced: Boolean(e.git_commit_sha),
  }));
}

async function roomSnapshot(env, member, state, events, lastSeq) {
  const pendingGitSync = events.filter(e => !e.git_commit_sha).length;
  const revision = await sha256Hex(JSON.stringify([lastSeq, state]));
  return {
    user: {
      login: member.login,
      name: member.name,
      role: member.role,
      isEditor: isEditor(member.role),
      isAdmin: member.role === 'admin',
      canContribute: canContribute(member.role),
    },
    seq: lastSeq,
    revision,
    pendingGitSync,
    gitSyncConfigured: Boolean(env.GITHUB_SYNC_TOKEN),
    state,
    recentEvents: summarizeRecent(events),
  };
}

async function buildRoomSnapshot(env, url, member) {
  const [baseData, events] = await Promise.all([loadBaseData(env, url), loadAllEvents(env)]);
  const { state, lastSeq } = replayEvents(baseData, events);
  return roomSnapshot(env, member, state, events, lastSeq);
}

function requireSameOriginJson(req, url) {
  const origin = req.headers.get('Origin');
  const contentType = req.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (origin !== url.origin) {
    throw new RoomError('Cross-origin write rejected. Reload the room.', 403);
  }
  if (contentType !== 'application/json') {
    throw new RoomError('JSON request body required.', 415);
  }
}

async function readJsonObject(
  req,
  url,
  { maxLength = 36_000, tooLargeStatus = 413, tooLargeMessage = 'Entry is too large.' } = {},
) {
  requireSameOriginJson(req, url);

  let text = '';
  if (req.body) {
    // Three UTF-8 bytes per UTF-16 code unit is a safe upper bound for valid text.
    const maxBytes = maxLength * 3;
    let bytes = 0;
    const decoder = new TextDecoder();
    for await (const chunk of req.body) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw new RoomError(tooLargeMessage, tooLargeStatus);
      text += decoder.decode(chunk, { stream: true });
      if (text.length > maxLength) throw new RoomError(tooLargeMessage, tooLargeStatus);
    }
    text += decoder.decode();
    if (text.length > maxLength) throw new RoomError(tooLargeMessage, tooLargeStatus);
  }

  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw new RoomError('Invalid JSON payload.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RoomError('Send a JSON object.');
  }
  return input;
}

async function checkRateLimit(env, actor) {
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const row = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM events WHERE actor = ? AND created_at > ?')
    .bind(actor, cutoff)
    .first();
  if ((row?.cnt || 0) >= 40) {
    throw new RoomError('Too many edits in a minute. Wait a moment before retrying.', 429);
  }
}

function oauthConfigured(env) {
  return env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && hasSessionSecret(env.SESSION_SECRET);
}

function oauthSetupRequired(headers) {
  return htmlResponse(
    renderGatePage({
      title: "Setup Required · Writers' Room",
      heading: 'GitHub Sign-In Not Configured Yet',
      message: 'Configure the GitHub OAuth credentials and a SESSION_SECRET of at least 16 characters.',
    }),
    503,
    headers,
  );
}

async function handleOAuthLogin(url, env) {
  if (!oauthConfigured(env)) return oauthSetupRequired();
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const state = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  const redirectUri = `${url.origin}/auth/callback`;
  const ghUrl = new URL('https://github.com/login/oauth/authorize');
  ghUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  ghUrl.searchParams.set('redirect_uri', redirectUri);
  ghUrl.searchParams.set('scope', 'read:user');
  ghUrl.searchParams.set('state', state);

  return new Response(null, {
    status: 302,
    headers: {
      ...SECURITY_HEADERS,
      Location: ghUrl.toString(),
      'Set-Cookie': buildCookie(STATE_COOKIE, state, { maxAge: 600, secure: url.protocol === 'https:' }),
    },
  });
}

async function handleOAuthCallback(req, url, env, fetchImpl = fetch) {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookies = parseCookies(req.headers.get('Cookie'));
  const secure = url.protocol === 'https:';
  const clearState = buildCookie(STATE_COOKIE, '', { maxAge: 0, secure });
  const clearStateHeaders = { 'Set-Cookie': clearState };
  if (!oauthConfigured(env)) return oauthSetupRequired(clearStateHeaders);

  if (!code || !state || !cookies[STATE_COOKIE] || cookies[STATE_COOKIE] !== state) {
    return htmlResponse(
      renderGatePage({
        title: "Sign-In Failed · Writers' Room",
        heading: 'Sign-in session expired',
        message: 'The GitHub login handshake expired or was invalid. Please try signing in again.',
        actionHref: '/auth/login',
        actionLabel: 'Sign in with GitHub',
      }),
      400,
      clearStateHeaders,
    );
  }

  const signInFailed = (heading, message, status) => htmlResponse(
    renderGatePage({
      title: "Sign-In Failed · Writers' Room",
      heading,
      message,
      actionHref: '/auth/login',
      actionLabel: 'Try again',
    }),
    status,
    clearStateHeaders,
  );

  let ghUser;
  try {
    const tokenRes = await fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${url.origin}/auth/callback`,
      }),
    });
    const tokenData = tokenRes.ok ? await tokenRes.json() : null;
    if (typeof tokenData?.access_token !== 'string' || !tokenData.access_token) {
      return signInFailed('Could not verify GitHub login', 'GitHub did not issue an access token. Please try again.', 401);
    }

    const userRes = await fetchImpl('https://api.github.com/user', {
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'bb-alternate-uni-private-room/1.0',
      },
    });
    ghUser = userRes.ok ? await userRes.json() : null;
    if (typeof ghUser?.login !== 'string' || !isValidGitHubLogin(ghUser.login)) {
      return signInFailed('Could not load GitHub profile', 'Please retry signing in with GitHub.', 502);
    }
  } catch {
    return signInFailed('GitHub sign-in unavailable', 'Please retry signing in with GitHub.', 502);
  }

  let member;
  try {
    member = await resolveMember(env, ghUser.login);
  } catch {
    return signInFailed(
      'Writers’ Room sign-in unavailable',
      'The room could not verify your invitation. Please try again.',
      503,
    );
  }

  if (!member) {
    return htmlResponse(
      renderGatePage({
        title: "Private Room · Access Required",
        heading: 'Access not granted',
        message: `Your GitHub account (@${ghUser.login}) is not on the private Writers' Room invite list yet. Ask the room admin to add your GitHub username.`,
        secondary: '<a href="/auth/logout">Sign out</a>',
      }),
      403,
      clearStateHeaders,
    );
  }

  const sessionCookie = await createSessionCookie(
    {
      login: member.login,
      name: (typeof ghUser.name === 'string' && ghUser.name) || member.display_name || member.login,
      avatar: typeof ghUser.avatar_url === 'string' ? ghUser.avatar_url : '',
    },
    env,
    secure,
  );
  const headers = new Headers(SECURITY_HEADERS);
  headers.set('Location', '/');
  headers.append('Set-Cookie', clearState);
  headers.append('Set-Cookie', sessionCookie);
  return new Response(null, { status: 302, headers });
}

async function saveRoomAction(url, env, ctx, member, input, fetchImpl) {
  const { expected_seq: expectedSeq } = input;
  if (expectedSeq !== undefined && (!Number.isSafeInteger(expectedSeq) || expectedSeq < 0)) {
    throw new RoomError('Send a valid room revision.');
  }

  await checkRateLimit(env, member.login);
  const [baseData, events] = await Promise.all([loadBaseData(env, url), loadAllEvents(env)]);
  const { state, lastSeq } = replayEvents(baseData, events);

  if (expectedSeq !== undefined && expectedSeq !== lastSeq) {
    throw new RoomError('New writing arrived in the room. Refresh to review the latest state before saving.', 409);
  }

  const event = {
    seq: lastSeq + 1,
    actor: member.login,
    role: member.role,
    created_at: new Date().toISOString(),
    payload: input,
    git_commit_sha: null,
  };
  const applied = applyEvent(state, event);
  Object.assign(event, {
    scope: applied.scope,
    target_id: applied.target_id,
    action: applied.payload.action,
    payload: applied.payload,
  });

  const insert = await env.DB.prepare(
    `INSERT INTO events (seq, scope, target_id, action, actor, role, created_at, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(seq) DO NOTHING`,
  )
    .bind(
      event.seq,
      event.scope,
      event.target_id,
      event.action,
      event.actor,
      event.role,
      event.created_at,
      JSON.stringify(event.payload),
    )
    .run();

  if (!insert.meta?.changes) {
    throw new RoomError('Someone saved at the same instant. Refresh and retry.', 409);
  }

  if (env.GITHUB_SYNC_TOKEN && ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(syncEventsToGitHub(env, fetchImpl).catch(() => {}));
  }

  const snapshot = await roomSnapshot(env, member, state, [...events, event], event.seq);
  return { ...snapshot, changed_id: applied.changed_id };
}

async function handlePilotCompat(req, url, env, ctx, member, fetchImpl) {
  const input = await readJsonObject(req, url, {
    maxLength: 32_000,
    tooLargeStatus: 400,
    tooLargeMessage: 'Shorten your entry.',
  });
  if (typeof input.action !== 'string' || !input.action) throw new RoomError('Choose an action.');

  if (input.action === 'read' || input.action === 'status') {
    const snap = await buildRoomSnapshot(env, url, member);
    return json({
      rows: snap.state.pilotRiffs,
      name: member.login,
      editor: isEditor(member.role),
      role: member.role,
      pending: snap.pendingGitSync,
      revision: String(snap.seq),
    });
  }

  const revision = input.revision;
  const expectedSeq = typeof revision === 'string' && /^\d+$/.test(revision) ? Number(revision) : revision;
  const mapped = {
    ...input,
    action: `pilot.${input.action}`,
    expected_seq: expectedSeq === '' ? undefined : expectedSeq,
  };
  const snap = await saveRoomAction(url, env, ctx, member, mapped, fetchImpl);
  return json({
    rows: snap.state.pilotRiffs,
    name: member.login,
    editor: isEditor(member.role),
    role: member.role,
    pending: snap.pendingGitSync,
    revision: String(snap.seq),
    changed: snap.changed_id,
  });
}

async function handleAdminRoutes(req, url, env, member, fetchImpl) {
  if (member.role !== 'admin') {
    return json({ error: 'Admin access required.' }, 403);
  }

  if (url.pathname === '/api/admin/members' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT github_login, display_name, role, added_by, added_at FROM members ORDER BY github_login',
    ).all();
    const admins = parseAdminLogins(env);
    const byLogin = new Map(results.map(r => [r.github_login, { ...r, bootstrapped: admins.has(r.github_login) }]));
    for (const login of admins) {
      if (!byLogin.has(login)) {
        byLogin.set(login, {
          github_login: login,
          display_name: login,
          role: 'admin',
          added_by: 'system',
          added_at: '',
          bootstrapped: true,
        });
      } else {
        byLogin.get(login).role = 'admin';
      }
    }
    const pendingRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM events WHERE git_commit_sha IS NULL').first();
    return json({
      members: Array.from(byLogin.values()).sort((a, b) => a.github_login.localeCompare(b.github_login)),
      pendingGitSync: pendingRow?.cnt || 0,
      gitSyncConfigured: Boolean(env.GITHUB_SYNC_TOKEN),
    });
  }

  if (url.pathname === '/api/admin/members' && req.method === 'POST') {
    const body = await readJsonObject(req, url);
    const login = normalizeLogin(cleanText(body.github_login, 'GitHub username', 80));
    const role = cleanText(body.role, 'role', 24).toLowerCase();
    const displayName = cleanText(body.display_name || login, 'display name', 80, false) || login;
    if (!isValidGitHubLogin(login)) throw new RoomError('Enter a valid GitHub username.');
    if (!ROLES.has(role)) throw new RoomError('Choose a valid role: admin, editor, contributor, or reader.');
    if (parseAdminLogins(env).has(login) && role !== 'admin') {
      throw new RoomError('Bootstrapped room owners must remain admin.', 400);
    }
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO members (github_login, display_name, role, added_by, added_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(github_login) DO UPDATE SET display_name = excluded.display_name, role = excluded.role`,
    )
      .bind(login, displayName, role, member.login, now)
      .run();
    return json({ ok: true, github_login: login, role, display_name: displayName });
  }

  if (url.pathname.startsWith('/api/admin/members/') && req.method === 'DELETE') {
    if (req.headers.get('Origin') !== url.origin) {
      throw new RoomError('Cross-origin request rejected.', 403);
    }
    let target;
    try {
      target = normalizeLogin(decodeURIComponent(url.pathname.slice('/api/admin/members/'.length)));
    } catch {
      throw new RoomError('Enter a valid GitHub username.');
    }
    if (!isValidGitHubLogin(target)) throw new RoomError('Enter a valid GitHub username.');
    if (parseAdminLogins(env).has(target)) {
      throw new RoomError('Cannot revoke a bootstrapped room owner.', 400);
    }
    if (target === member.login) {
      throw new RoomError('You cannot revoke your own admin access.', 400);
    }
    await env.DB.prepare('DELETE FROM members WHERE github_login = ?').bind(target).run();
    return json({ ok: true, removed: target });
  }

  if (url.pathname === '/api/admin/sync' && req.method === 'POST') {
    requireSameOriginJson(req, url);
    const result = await syncEventsToGitHub(env, fetchImpl);
    return json(result);
  }

  return json({ error: 'Unknown admin route.' }, 404);
}

export function createWorker(fetchImpl = fetch) {
  return {
    async fetch(req, env, ctx) {
      const url = new URL(req.url);
      const secure = url.protocol === 'https:';

      try {
        // ---- Public auth routes (contain zero repo content) ----
        if (url.pathname === '/auth/login' && req.method === 'GET') {
          return await handleOAuthLogin(url, env);
        }
        if (url.pathname === '/auth/callback' && req.method === 'GET') {
          return await handleOAuthCallback(req, url, env, fetchImpl);
        }
        if (url.pathname === '/auth/logout' && (req.method === 'GET' || req.method === 'POST')) {
          return new Response(null, {
            status: 302,
            headers: {
              ...SECURITY_HEADERS,
              Location: '/',
              'Set-Cookie': clearSessionCookie(secure),
            },
          });
        }

        // ---- Private Gate: verify GitHub session & live D1 allowlist ----
        const member = await getAuthenticatedMember(req, env);
        if (!member) {
          if (url.pathname.startsWith('/api/')) {
            return json({ error: 'Sign in with an invited GitHub account to access this room.' }, 401);
          }
          if (url.pathname !== '/' && url.pathname !== '/index.html') {
            return new Response(null, {
              status: 302,
              headers: { ...SECURITY_HEADERS, Location: '/' },
            });
          }
          return htmlResponse(
            renderGatePage({
              title: "Private Writers' Room",
              heading: "Breaking Bad AU · Private Writers' Room",
              message:
                'This workspace is invite-only. Sign in with an approved GitHub account to read episodes, pitch riffs, or review drafts.',
              actionHref: '/auth/login',
              actionLabel: 'Sign in with GitHub',
            }),
            200,
          );
        }

        // ---- Authenticated API Routes ----
        if (url.pathname === '/api/room/state' && req.method === 'GET') {
          return json(await buildRoomSnapshot(env, url, member));
        }
        if (url.pathname === '/api/room/action' && req.method === 'POST') {
          const input = await readJsonObject(req, url);
          return json(await saveRoomAction(url, env, ctx, member, input, fetchImpl));
        }
        if (url.pathname === '/api/pilot' && req.method === 'POST') {
          return await handlePilotCompat(req, url, env, ctx, member, fetchImpl);
        }
        if (url.pathname.startsWith('/api/admin/')) {
          return await handleAdminRoutes(req, url, env, member, fetchImpl);
        }

        // ---- Authenticated Private UI Assets ----
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          return json({ error: 'Method not allowed.' }, 405);
        }
        const allowedPages = new Set(['/', '/index.html', '/review.html', '/continuity.html']);
        if (!allowedPages.has(url.pathname)) {
          return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
        }
        const assetPath = url.pathname === '/' ? '/index.html' : url.pathname;
        const assetRes = await env.ASSETS.fetch(new Request(new URL(assetPath, url.origin)));
        if (!assetRes.ok) {
          return new Response('Room page not built.', { status: 503, headers: SECURITY_HEADERS });
        }
        let body = await assetRes.text();
        if (assetPath === '/index.html') {
          body = body.replace('const ROOM_MODE = "static";', 'const ROOM_MODE = "private";');
        }
        return htmlResponse(body, 200);
      } catch (err) {
        if (err instanceof RoomError) {
          return json({ error: err.message }, err.status);
        }
        return json({ error: 'Unable to process request. Please refresh and try again.' }, 500);
      }
    },

    async scheduled(_event, env) {
      await syncEventsToGitHub(env, fetchImpl);
    },
  };
}

export default createWorker();
