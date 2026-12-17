import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAdminLogins, signToken, verifyToken } from '../app/src/auth.mjs';
import { syncEventsToGitHub } from '../app/src/github_sync.mjs';
import { createWorker } from '../app/src/worker.mjs';

const secret = 'test-only-session-signing-secret';
const repoUrl = 'https://api.github.com/repos/brdy777/bb-alternate-uni';
const fileUrl = `${repoUrl}/contents/contributions/room/events.json`;
const privateRepository = { private: true, visibility: 'private' };

function event(seq, title = 'A new café scene') {
  return {
    seq,
    scope: 'session',
    target_id: `session-${seq}`,
    action: 'session.create',
    actor: 'test-writer',
    role: 'contributor',
    created_at: '2026-12-16T00:00:00.000Z',
    payload: { action: 'session.create', title },
  };
}

function database(events) {
  const rows = events.map(({ payload, ...row }) => ({
    ...row,
    payload_json: JSON.stringify(payload),
    git_commit_sha: null,
  }));
  const pending = () => rows.filter(row => row.git_commit_sha === null);
  return {
    rows,
    failReceipt: false,
    prepare(sql) {
      if (sql.startsWith('SELECT COUNT(*)')) return { first: async () => ({ cnt: pending().length }) };
      if (sql.startsWith('SELECT seq,')) return { all: async () => ({ results: pending().slice(0, 100) }) };
      if (sql.startsWith('UPDATE events')) return {
        bind: (sha, json) => ({
          run: async () => {
            if (this.failReceipt) throw new Error('Simulated D1 write failure');
            const seqs = new Set(JSON.parse(json));
            const acknowledged = pending().filter(row => seqs.has(row.seq));
            for (const row of acknowledged) row.git_commit_sha = sha;
            return { meta: { changes: acknowledged.length } };
          },
        }),
      };
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
}

function githubLog(events, sha = 'test-blob') {
  const content = Buffer.from(JSON.stringify(events)).toString('base64');
  return Response.json({ content, sha, encoding: 'base64' });
}

test('session signatures reject malformed tokens and expire at the scheduled second', async t => {
  const now = 1_800_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  const live = await signToken({ login: 'test-writer', exp: now + 1 }, secret);
  assert.equal((await verifyToken(live, secret)).login, 'test-writer');
  assert.equal(await verifyToken(`${live}.suffix`, secret), null);
  assert.equal(await verifyToken(`${live}\n`, secret), null);
  assert.equal(await verifyToken(live, 'a-different-test-session-secret'), null);

  const expired = await signToken({ login: 'test-writer', exp: now }, secret);
  assert.equal(await verifyToken(expired, secret), null);
  const fractional = await signToken({ login: 'test-writer', exp: now + 0.5 }, secret);
  assert.equal(await verifyToken(fractional, secret), null);

  assert.deepEqual([...parseAdminLogins({})], ['brdy777']);
  assert.deepEqual([...parseAdminLogins({ ADMIN_GITHUB_LOGINS: '' })], []);
  assert.deepEqual([...parseAdminLogins({ ADMIN_GITHUB_LOGINS: ' Test-writer, TEST-WRITER invalid!' })], ['test-writer']);
});

test('OAuth restarts after malformed GitHub responses and clears transient state', async () => {
  const env = {
    GITHUB_CLIENT_ID: 'test-client',
    GITHUB_CLIENT_SECRET: 'test-client-secret',
    SESSION_SECRET: secret,
  };
  let mode = 'network';
  const worker = createWorker(async url => {
    if (mode === 'network') throw new Error('Simulated upstream outage');
    if (url === 'https://github.com/login/oauth/access_token') return Response.json({ access_token: 'test-token' });
    return new Response('<html>Upstream error</html>');
  });
  const loginUrl = 'https://room.example/auth/login';
  assert.equal((await worker.fetch(new Request(loginUrl), { ...env, SESSION_SECRET: 'short' })).status, 503);

  for (mode of ['network', 'malformed profile']) {
    const login = await worker.fetch(new Request(loginUrl), env);
    const state = new URL(login.headers.get('Location')).searchParams.get('state');
    const cookie = login.headers.get('Set-Cookie').split(';')[0];
    const callback = await worker.fetch(new Request(`https://room.example/auth/callback?code=test&state=${state}`, {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(callback.status, 502);
    assert.match(await callback.text(), /Try again/);
    assert.deepEqual(callback.headers.getSetCookie(), ['bb_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0']);
  }
});

test('private room sync blocks public and internal destinations and counts the full backlog', async () => {
  const DB = database(Array.from({ length: 101 }, (_, index) => event(index + 1)));
  const env = { DB, GITHUB_SYNC_TOKEN: 'test-sync-token' };
  for (const destination of [
    { private: false, visibility: 'public' },
    { private: true, visibility: 'internal' },
  ]) {
    const result = await syncEventsToGitHub(env, async (url, init) => {
      assert.equal(url, repoUrl);
      assert.equal(init.method, undefined);
      return Response.json(destination);
    });
    assert.equal(result.synced, 0);
    assert.equal(result.pending, 101);
    assert.match(result.detail, /private repository/);
  }
  assert.ok(DB.rows.every(row => row.git_commit_sha === null));
});

test('sync preserves a malformed remote log or an event with a conflicting sequence', async () => {
  for (const records of [{}, [null], [event(1), event(1)], [event(1, 'A different scene')]]) {
    const DB = database([event(1)]);
    await assert.rejects(syncEventsToGitHub({ DB, GITHUB_SYNC_TOKEN: 'test-sync-token' }, async (url, init) => {
      assert.equal(init.method, undefined);
      return url === repoUrl ? Response.json(privateRepository) : githubLog(records);
    }), /GitHub event/);
    assert.equal(DB.rows[0].git_commit_sha, null);
  }
});

test('sync recovers an existing GitHub commit after D1 acknowledgment fails', async () => {
  const DB = database([event(1)]);
  const env = { DB, GITHUB_SYNC_TOKEN: 'test-sync-token' };
  let records;
  let puts = 0;
  async function github(url, init) {
    if (url === repoUrl) return Response.json(privateRepository);
    if (url.startsWith(`${repoUrl}/commits?`)) return Response.json([{ sha: 'test-commit' }]);
    if (url === `${fileUrl}?ref=main` || url === `${fileUrl}?ref=test-commit`) {
      return records ? githubLog(records) : new Response(null, { status: 404 });
    }
    assert.equal(url, fileUrl);
    assert.equal(init.method, 'PUT');
    puts++;
    const { content } = JSON.parse(init.body);
    records = JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
    return Response.json({ commit: { sha: 'test-commit' } }, { status: 201 });
  }
  DB.failReceipt = true;
  await assert.rejects(syncEventsToGitHub(env, github), /Simulated D1 write failure/);
  assert.equal(DB.rows[0].git_commit_sha, null);
  assert.deepEqual(records, [event(1)]);

  DB.failReceipt = false;
  const result = await syncEventsToGitHub(env, github);
  assert.equal(result.synced, 1);
  assert.equal(result.pending, 0);
  assert.equal(result.commit_sha, 'test-commit');
  assert.equal(DB.rows[0].git_commit_sha, 'test-commit');
  assert.equal(puts, 1);
});

test('sync refreshes a stale GitHub update and preserves the remaining D1 batch', async () => {
  const DB = database(Array.from({ length: 101 }, (_, index) => event(index + 2)));
  const env = { DB, GITHUB_SYNC_TOKEN: 'test-sync-token' };
  let puts = 0;
  const result = await syncEventsToGitHub(env, async (url, init) => {
    if (url === repoUrl) return Response.json(privateRepository);
    if (url === `${fileUrl}?ref=main`) {
      return puts === 0 ? new Response(null, { status: 404 }) : githubLog([event(1)], 'updated-blob');
    }
    assert.equal(url, fileUrl);
    assert.equal(init.method, 'PUT');
    puts++;
    if (puts === 1) return new Response(null, { status: 409 });
    const { sha, content } = JSON.parse(init.body);
    assert.equal(sha, 'updated-blob');
    const records = JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
    assert.deepEqual(records.map(row => row.seq), Array.from({ length: 101 }, (_, index) => index + 1));
    return Response.json({ commit: { sha: 'test-commit' } }, { status: 201 });
  });
  assert.equal(puts, 2);
  assert.equal(result.synced, 100);
  assert.equal(result.pending, 1);
  assert.equal(DB.rows.at(-1).git_commit_sha, null);
});
