import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createSessionCookie } from '../app/src/auth.mjs';
import { applyEvent, replayEvents } from '../app/src/reducer.mjs';
import { createWorker } from '../app/src/worker.mjs';

const origin = 'https://room.example';
const migration = readFileSync(new URL('../app/migrations/0001_init.sql', import.meta.url), 'utf8');

async function roomFixture(t, { beforeRun, beforeAll } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(migration);
  const env = {
    ADMIN_GITHUB_LOGINS: 'owner',
    SESSION_SECRET: 'test-session-secret-for-room-requests',
    BASE_ROOM_DATA: { pilotScenes: [{ id: 'breakfast' }] },
    DB: {
      prepare(sql) {
        const statement = sqlite.prepare(sql);
        const bound = params => ({
          async first() { return statement.get(...params); },
          async all() {
            beforeAll?.(sql);
            return { results: statement.all(...params) };
          },
          async run() {
            await beforeRun?.(sql);
            return { meta: statement.run(...params) };
          },
        });
        return { ...bound([]), bind: (...params) => bound(params) };
      },
    },
  };
  const cookie = (await createSessionCookie({ login: 'owner' }, env, true)).split(';')[0];
  const worker = createWorker();
  const call = (path, body, { method = 'POST', contentType = 'application/json' } = {}) => worker.fetch(
    new Request(`${origin}${path}`, {
      method,
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': contentType },
      body,
    }),
    env,
  );
  return { env, sqlite, call };
}

test('simultaneous room saves commit one event and acknowledge it without a post-save replay', { timeout: 5_000 }, async t => {
  const bothEligible = Promise.withResolvers();
  let insertAttempts = 0;
  let historyReads = 0;
  const { call, sqlite } = await roomFixture(t, {
    beforeAll(sql) {
      if (sql.includes('FROM events ORDER BY seq')) historyReads++;
    },
    async beforeRun(sql) {
      if (!sql.startsWith('INSERT INTO events')) return;
      if (++insertAttempts === 2) bothEligible.resolve();
      await bothEligible.promise;
    },
  });
  const submit = title => call('/api/room/action', JSON.stringify({
    action: 'session.create', title, body: 'Test notes', expected_seq: 0,
  }));
  const responses = await Promise.all([submit('Writer one'), submit('Writer two')]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const saved = await responses.find(r => r.ok).json();
  assert.equal(saved.changed_id, 'session-1');
  assert.equal(saved.seq, 1);
  assert.equal(saved.pendingGitSync, 1);
  assert.equal(saved.recentEvents[0].target_id, saved.changed_id);
  assert.equal(historyReads, 2);
  const rows = sqlite.prepare('SELECT payload_json FROM events').all();
  assert.equal(rows.length, 1);
  assert.equal(saved.state.sessions[0].title, JSON.parse(rows[0].payload_json).title);
});

test('room mutations reject invalid JSON shapes, media types, and revisions before saving', async t => {
  const { call, sqlite } = await roomFixture(t);
  for (const route of ['/api/room/action', '/api/pilot', '/api/admin/members']) {
    for (const body of ['null', '[]', '"text"', '{']) {
      assert.equal((await call(route, body)).status, 400, `${route} with ${body}`);
    }
  }
  const action = { action: 'session.create', title: 'Test session', body: 'Notes' };
  for (const expected_seq of ['0', null, -1, 1.5]) {
    assert.equal((await call('/api/room/action', JSON.stringify({ ...action, expected_seq }))).status, 400);
  }
  const malformedField = { toString: null };
  assert.equal((await call('/api/room/action', JSON.stringify({ ...action, title: malformedField }))).status, 400);
  assert.equal((await call('/api/pilot', JSON.stringify({ action: malformedField }))).status, 400);
  assert.equal((await call('/api/room/action', JSON.stringify(action), { contentType: 'application/jsonp' })).status, 415);
  assert.equal((await call('/api/room/action', JSON.stringify({ ...action, body: 'x'.repeat(36_000) }))).status, 413);
  assert.equal((await call('/api/admin/members/%', undefined, { method: 'DELETE' })).status, 400);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM events').get().count, 0);

  const valid = await call('/api/pilot', JSON.stringify({
    action: 'submit', scene: 'breakfast', kind: 'Gag', title: 'Test', idea: 'Test idea', revision: '0',
  }), { contentType: 'application/json; charset=utf-8' });
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).revision, '1');
});

test('room revision changes when the base writing changes without any new event', async t => {
  const { call, env } = await roomFixture(t);
  const read = async () => (await call('/api/room/state', undefined, { method: 'GET' })).json();
  const before = await read();
  env.BASE_ROOM_DATA.pilotScenes[0].title = 'Renamed scene';
  const after = await read();
  assert.equal(after.seq, before.seq);
  assert.notEqual(after.revision, before.revision);
});

const event = (seq, payload, target_id) => ({
  seq, payload, target_id, actor: 'owner', role: 'admin', created_at: '2026-01-01T00:00:00.000Z',
});

test('replay preserves decision identities after the repository decision list grows', () => {
  const create = { action: 'decision.create', title: 'Second draft', body: 'Draft options' };
  const id = '002-second-draft';
  const { state } = replayEvents({ decisions: [{ id: '001-first' }, { id: '004-another' }] }, [
    event(1, create, id),
    event(2, { action: 'decision.comment', id, note: 'Add the next option' }, id),
  ]);
  assert.equal(state.decisions.find(decision => decision.id === id).notes[0].note, 'Add the next option');
  assert.equal(applyEvent(state, event(3, create)).changed_id, '005-second-draft');
});

test('a casting review can adopt a pitch only for the character being reviewed', () => {
  const { state } = replayEvents({}, [event(1, { action: 'casting.pitch', character: 'Character A', pick: 'Performer A' })]);
  const review = { action: 'casting.review', status: 'Leading', pitch_id: 'cast-pitch-1', character: 'Character B' };
  assert.throws(() => applyEvent(state, event(2, review)), /Choose a pitch for the character/);
  assert.throws(() => applyEvent(state, event(2, { ...review, pitch_id: 'missing' })), /Unknown casting pitch/);
  assert.equal(state.casting.length, 0);
  assert.equal(state.castingPitches[0].status, 'proposed');
  applyEvent(state, event(2, { ...review, character: 'character a' }));
  assert.equal(state.castingPitches[0].status, 'adopted');
});
