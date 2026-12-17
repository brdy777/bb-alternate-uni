import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from '../app/src/worker.mjs';
import { createSessionCookie } from '../app/src/auth.mjs';
import { syncEventsToGitHub } from '../app/src/github_sync.mjs';

/** Minimal in-memory D1 mock supporting the exact prepared queries used by the Worker. */
function makeMockDB() {
  const members = new Map();
  const events = [];

  return {
    members,
    events,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async first() {
              if (sql.includes('FROM members WHERE github_login = ?')) {
                return members.get(params[0]) || null;
              }
              if (sql.includes('COUNT(*) AS cnt FROM events WHERE actor = ?')) {
                const [actor, cutoff] = params;
                return { cnt: events.filter(e => e.actor === actor && e.created_at > cutoff).length };
              }
              if (sql.includes('COUNT(*) AS cnt FROM events WHERE git_commit_sha IS NULL')) {
                return { cnt: events.filter(e => !e.git_commit_sha).length };
              }
              throw new Error(`Unhandled first(): ${sql}`);
            },
            async all() {
              if (sql.includes('FROM events WHERE git_commit_sha IS NULL')) {
                return { results: events.filter(e => !e.git_commit_sha).map(e => ({ ...e })) };
              }
              throw new Error(`Unhandled all() with bind: ${sql}`);
            },
            async run() {
              if (sql.startsWith('INSERT INTO events')) {
                const [seq, scope, target_id, action, actor, role, created_at, payload_json] = params;
                if (events.some(e => e.seq === seq)) return { meta: { changes: 0 } };
                events.push({ seq, scope, target_id, action, actor, role, created_at, payload_json, git_commit_sha: null });
                return { meta: { changes: 1 } };
              }
              if (sql.includes('INSERT INTO members')) {
                const [github_login, display_name, role, added_by, added_at] = params;
                members.set(github_login, { github_login, display_name, role, added_by, added_at });
                return { meta: { changes: 1 } };
              }
              if (sql.startsWith('DELETE FROM members')) {
                const existed = members.delete(params[0]);
                return { meta: { changes: existed ? 1 : 0 } };
              }
              if (sql.startsWith('UPDATE events SET git_commit_sha = ?')) {
                const [sha, seqsJson] = params;
                const seqs = new Set(JSON.parse(seqsJson));
                let count = 0;
                for (const e of events) {
                  if (seqs.has(e.seq) && !e.git_commit_sha) {
                    e.git_commit_sha = sha;
                    count++;
                  }
                }
                return { meta: { changes: count } };
              }
              throw new Error(`Unhandled run(): ${sql}`);
            },
          };
        },
        async first() {
          if (sql.includes('COUNT(*) AS cnt FROM events WHERE git_commit_sha IS NULL')) {
            return { cnt: events.filter(e => !e.git_commit_sha).length };
          }
          throw new Error(`Unhandled first(): ${sql}`);
        },
        async all() {
          if (sql.includes('FROM events ORDER BY seq')) {
            return { results: events.map(e => ({ ...e })) };
          }
          if (sql.includes('FROM events WHERE git_commit_sha IS NULL')) {
            return { results: events.filter(e => !e.git_commit_sha).map(e => ({ ...e })) };
          }
          if (sql.includes('FROM members ORDER BY github_login')) {
            return { results: Array.from(members.values()).sort((a, b) => a.github_login.localeCompare(b.github_login)) };
          }
          throw new Error(`Unhandled all(): ${sql}`);
        },
      };
    },
  };
}

function makeEnv() {
  const DB = makeMockDB();
  const BASE_ROOM_DATA = {
    pilotScenes: [{ id: 'pilot-breakfast', act: 'Act I', title: 'Birthday breakfast' }],
    pilotRiffs: [],
    episodeIds: ['bb-s01e01', 'bb-s01e02'],
    episodeStages: { 'bb-s01e01': 'template', 'bb-s01e02': 'template' },
    episodeRiffs: {},
    sessions: [],
    decisions: [{ id: '001-casting', title: 'Walt casting', category: 'Casting', status: 'riffing', episodes: ['S01E01'], proposed_by: 'brdy777', rel_path: 'decisions/001-casting.md', body: 'Options' }],
    casting: [{ character: 'Walter White', status: 'Leading', picks: 'Peter Dinklage', notes: 'Core', episode_count: 62 }],
    gags: [],
    scripts: [{ filename: 'test.fountain', title: 'Test Scene', rel_path: 'parody/scripts/test.fountain', review_id: '', content: 'INT. LAB - DAY' }],
  };
  const ASSETS = {
    async fetch(req) {
      const p = new URL(req.url).pathname;
      if (p === '/index.html') {
        return new Response('<html><script>const ROOM_MODE = "static";</script>SECRET_EPISODE_DATA</html>', { status: 200 });
      }
      if (p === '/review.html') return new Response('<html>SECRET_REVIEW</html>', { status: 200 });
      return new Response('Not found', { status: 404 });
    },
  };
  return {
    DB,
    ASSETS,
    BASE_ROOM_DATA,
    ADMIN_GITHUB_LOGINS: 'brdy777',
    GITHUB_CLIENT_ID: 'client-id',
    GITHUB_CLIENT_SECRET: 'client-secret',
    SESSION_SECRET: 'super-secret-session-signing-key-1234',
    GITHUB_REPO: 'brdy777/bb-alternate-uni',
    GITHUB_BRANCH: 'main',
  };
}

async function cookieFor(login, env) {
  const full = await createSessionCookie({ login, name: login }, env, true);
  return full.split(';')[0];
}

test('unauthenticated requests never see private room content or APIs', async () => {
  const env = makeEnv();
  const worker = createWorker();

  const home = await worker.fetch(new Request('https://room.example/'), env);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /Sign in with GitHub/);
  assert.doesNotMatch(homeHtml, /SECRET_EPISODE_DATA/);

  const review = await worker.fetch(new Request('https://room.example/review.html'), env);
  assert.equal(review.status, 302);
  assert.equal(review.headers.get('Location'), '/');

  const apiState = await worker.fetch(new Request('https://room.example/api/room/state'), env);
  assert.equal(apiState.status, 401);

  const apiWrite = await worker.fetch(
    new Request('https://room.example/api/room/action', {
      method: 'POST',
      headers: { Origin: 'https://room.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'session.create', title: 'Leak', body: 'Nope' }),
    }),
    env,
  );
  assert.equal(apiWrite.status, 401);
});

test('GitHub OAuth callback blocks non-invited users and grants session to invited admin', async () => {
  const env = makeEnv();
  let mockLogin = 'stranger99';
  const mockFetch = async url => {
    if (String(url).includes('oauth/access_token')) {
      return Response.json({ access_token: 'gho_test_token' });
    }
    if (String(url).includes('api.github.com/user')) {
      return Response.json({ login: mockLogin, name: mockLogin, avatar_url: '' });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const worker = createWorker(mockFetch);

  // Step 1: start OAuth login
  const loginRes = await worker.fetch(new Request('https://room.example/auth/login'), env);
  assert.equal(loginRes.status, 302);
  const stateCookie = loginRes.headers.get('Set-Cookie').split(';')[0];
  const stateVal = stateCookie.split('=')[1];

  // Step 2: non-invited user gets 403 with no session cookie
  const denied = await worker.fetch(
    new Request(`https://room.example/auth/callback?code=abc&state=${stateVal}`, {
      headers: { Cookie: stateCookie },
    }),
    env,
  );
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /Access not granted/);

  // Step 3: bootstrapped owner brdy777 gets signed session and private UI
  mockLogin = 'brdy777';
  const ok = await worker.fetch(
    new Request(`https://room.example/auth/callback?code=abc&state=${stateVal}`, {
      headers: { Cookie: stateCookie },
    }),
    env,
  );
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('Location'), '/');
  const sessionCookie = ok.headers.getSetCookie().find(c => c.startsWith('bb_room_session=')).split(';')[0];

  const authedHome = await worker.fetch(
    new Request('https://room.example/', { headers: { Cookie: sessionCookie } }),
    env,
  );
  assert.equal(authedHome.status, 200);
  const body = await authedHome.text();
  assert.match(body, /const ROOM_MODE = "private";/);
  assert.match(body, /SECRET_EPISODE_DATA/);
});

test('strict RBAC across roles, immediate revocation, and optimistic concurrency', async () => {
  const env = makeEnv();
  const worker = createWorker();
  const adminCookie = await cookieFor('brdy777', env);
  const writerCookie = await cookieFor('gedwriter', env);
  const editorCookie = await cookieFor('chiefeditor', env);
  const readerCookie = await cookieFor('guestreader', env);

  const call = (path, cookie, method = 'POST', body = undefined) =>
    worker.fetch(
      new Request(`https://room.example${path}`, {
        method,
        headers: {
          Cookie: cookie,
          Origin: 'https://room.example',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      env,
    );

  // Admin invites contributor, editor, and reader
  assert.equal((await call('/api/admin/members', adminCookie, 'POST', { github_login: 'gedwriter', role: 'contributor' })).status, 200);
  assert.equal((await call('/api/admin/members', adminCookie, 'POST', { github_login: 'chiefeditor', role: 'editor' })).status, 200);
  assert.equal((await call('/api/admin/members', adminCookie, 'POST', { github_login: 'guestreader', role: 'reader' })).status, 200);

  // Non-admins cannot touch admin endpoints
  assert.equal((await call('/api/admin/members', editorCookie, 'GET')).status, 403);
  assert.equal((await call('/api/admin/members', writerCookie, 'GET')).status, 403);

  // Reader can read, cannot write
  assert.equal((await call('/api/room/state', readerCookie, 'GET')).status, 200);
  assert.equal((await call('/api/room/action', readerCookie, 'POST', { action: 'session.create', title: 'Hi', body: 'Notes' })).status, 403);

  // Contributor can pitch on non-Pilot episode, create session, propose decision, pitch casting & gag, submit script
  const epRes = await call('/api/room/action', writerCookie, 'POST', {
    action: 'episode.riff',
    episode_id: 'bb-s01e02',
    act: 'Act I',
    kind: 'Gag',
    title: 'Bathtub gag',
    idea: 'Use a kiddie pool instead.',
  });
  assert.equal(epRes.status, 200);
  const epSnap = await epRes.json();
  const riffId = epSnap.changed_id;
  assert.equal(epSnap.state.episodeRiffs['bb-s01e02'].length, 1);

  // Contributor CANNOT accept, incorporate, change episode stage, or lock canon decisions
  assert.equal((await call('/api/room/action', writerCookie, 'POST', { action: 'episode.accepted', episode_id: 'bb-s01e02', id: riffId })).status, 403);
  assert.equal((await call('/api/room/action', writerCookie, 'POST', { action: 'episode.stage', episode_id: 'bb-s01e02', stage: 'outlined' })).status, 403);
  assert.equal((await call('/api/room/action', writerCookie, 'POST', { action: 'decision.status', id: '001-casting', status: 'locked' })).status, 403);

  // Editor CANNOT incorporate before accepting, CAN accept then incorporate, and cannot modify after incorporation
  assert.equal((await call('/api/room/action', editorCookie, 'POST', { action: 'episode.incorporate', episode_id: 'bb-s01e02', id: riffId, beat: 'Early' })).status, 400);
  assert.equal((await call('/api/room/action', editorCookie, 'POST', { action: 'episode.accepted', episode_id: 'bb-s01e02', id: riffId })).status, 200);
  assert.equal((await call('/api/room/action', editorCookie, 'POST', { action: 'episode.incorporate', episode_id: 'bb-s01e02', id: riffId, beat: 'Final bathtub beat.' })).status, 200);
  assert.equal((await call('/api/room/action', editorCookie, 'POST', { action: 'episode.declined', episode_id: 'bb-s01e02', id: riffId })).status, 400);

  // Optimistic concurrency rejects stale expected_seq
  const stale = await call('/api/room/action', writerCookie, 'POST', {
    action: 'session.create',
    title: 'Late session',
    body: 'Stale write',
    expected_seq: 0,
  });
  assert.equal(stale.status, 409);

  // Contributor submits session, decision comment, casting pitch, gag pitch, script draft
  assert.equal((await call('/api/room/action', writerCookie, 'POST', { action: 'session.create', title: 'S01 Riff', body: '- Idea 1', episodes: 'S01E02' })).status, 200);
  assert.equal((await call('/api/room/action', writerCookie, 'POST', { action: 'decision.comment', id: '001-casting', note: 'Love Dinklage here' })).status, 200);
  const castPitch = await call('/api/room/action', writerCookie, 'POST', { action: 'casting.pitch', character: 'Jesse Pinkman', pick: 'Steve Buscemi', notes: 'Chaotic energy' });
  assert.equal(castPitch.status, 200);
  const gagPitch = await call('/api/room/action', writerCookie, 'POST', { action: 'gag.pitch', title: 'Unlabeled Rocks', characters: 'Hank', core_bit: 'Every rock is labeled MINERAL.' });
  assert.equal(gagPitch.status, 200);
  assert.equal((await call('/api/room/action', writerCookie, 'POST', { action: 'script.submit', title: 'Cold Open', content: 'INT. RV - DAY\n\nWALT\nGo.' })).status, 200);

  // Admin cannot revoke bootstrapped owner brdy777, CAN revoke gedwriter immediately
  assert.equal((await call('/api/admin/members/brdy777', adminCookie, 'DELETE')).status, 400);
  assert.equal((await call('/api/admin/members/gedwriter', adminCookie, 'DELETE')).status, 200);
  assert.equal((await call('/api/room/state', writerCookie, 'GET')).status, 401);
});

test('syncEventsToGitHub commits unsynced events once and skips already synced events', async () => {
  const env = makeEnv();
  env.GITHUB_SYNC_TOKEN = 'ghp_test_token';
  const worker = createWorker();
  const adminCookie = await cookieFor('brdy777', env);

  await worker.fetch(
    new Request('https://room.example/api/room/action', {
      method: 'POST',
      headers: { Cookie: adminCookie, Origin: 'https://room.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'session.create', title: 'Sync Test', body: '- Beat' }),
    }),
    env,
  );

  let putCount = 0;
  let storedContent = null;
  let lastPutUrl = '';
  const mockGhFetch = async (url, init = {}) => {
    if (url === 'https://api.github.com/repos/brdy777/bb-alternate-uni') {
      return Response.json({ private: true, visibility: 'private' });
    }
    if (!init.method || init.method === 'GET') {
      return new Response('Not Found', { status: 404 });
    }
    putCount++;
    lastPutUrl = String(url);
    const payload = JSON.parse(init.body);
    storedContent = JSON.parse(Buffer.from(payload.content, 'base64').toString('utf8'));
    return Response.json({ commit: { sha: 'abc123def456' } }, { status: 201 });
  };

  const first = await syncEventsToGitHub(env, mockGhFetch);
  assert.equal(first.synced, 1);
  assert.equal(first.commit_sha, 'abc123def456');
  assert.match(lastPutUrl, /\/contents\/contributions\/room\/events\.json/);
  assert.equal(putCount, 1);
  assert.equal(storedContent.length, 1);
  assert.equal(storedContent[0].actor, 'brdy777');

  const second = await syncEventsToGitHub(env, mockGhFetch);
  assert.equal(second.synced, 0);
  assert.equal(putCount, 1);
});

test('pilot compatibility endpoint avoids riff-live ID collisions and enforces role boundaries', async () => {
  const env = makeEnv();
  env.BASE_ROOM_DATA.pilotRiffs = [
    {
      id: 'riff-live-1',
      scene: 'pilot-breakfast',
      kind: 'Gag',
      title: 'Upstream pitch',
      idea: 'Keep existing ID.',
      author: 'Someone',
      status: 'proposed',
      source: 'contributions/pilot.json',
      created: '2026-01-01T00:00:00Z',
      history: [],
    },
  ];
  const worker = createWorker();
  const adminCookie = await cookieFor('brdy777', env);
  const writerCookie = await cookieFor('pilotwriter', env);
  await worker.fetch(
    new Request('https://room.example/api/admin/members', {
      method: 'POST',
      headers: { Cookie: adminCookie, Origin: 'https://room.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ github_login: 'pilotwriter', role: 'contributor' }),
    }),
    env,
  );

  const subRes = await worker.fetch(
    new Request('https://room.example/api/pilot', {
      method: 'POST',
      headers: { Cookie: writerCookie, Origin: 'https://room.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'submit', scene: 'pilot-breakfast', kind: 'Gag', title: 'New Pitch', idea: 'No collision' }),
    }),
    env,
  );
  assert.equal(subRes.status, 200);
  const sub = await subRes.json();
  assert.equal(sub.changed, 'riff-room-1');
  assert.equal(sub.rows.length, 2);
  assert.equal(sub.editor, false);

  const forbidRes = await worker.fetch(
    new Request('https://room.example/api/pilot', {
      method: 'POST',
      headers: { Cookie: writerCookie, Origin: 'https://room.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'accepted', id: sub.changed }),
    }),
    env,
  );
  assert.equal(forbidRes.status, 403);
});
