/**
 * Keep a private GitHub copy of the append-only D1 event log.
 */
const EVENT_LOG_PATH = 'contributions/room/events.json';
const USER_AGENT = 'bb-alternate-uni-private-room/1.0';
const MAX_ATTEMPTS = 3;

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64Utf8(b64) {
  const binary = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

async function countPending(db) {
  const row = await db.prepare('SELECT COUNT(*) AS cnt FROM events WHERE git_commit_sha IS NULL').first();
  return row.cnt;
}

function toEvent(row) {
  const { seq, scope, target_id, action, actor, role, created_at, payload_json } = row;
  return { seq, scope, target_id, action, actor, role, created_at, payload: JSON.parse(payload_json) };
}

function orderedJson(value) {
  return JSON.stringify(value, (_, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
    }
    return item;
  });
}

async function readGitHubLog(request, repoUrl, fileUrl, ref) {
  const response = await request(`${fileUrl}?ref=${encodeURIComponent(ref)}`, {
    headers: { Accept: 'application/vnd.github.object+json' },
  });
  if (response.status === 404) return { sha: null, events: [] };
  if (!response.ok) throw new Error(`GitHub event log read failed (${response.status}).`);

  const file = await response.json();
  if (typeof file?.sha !== 'string' || !file.sha) {
    throw new Error(`GitHub did not return a file at ${EVENT_LOG_PATH}.`);
  }
  let content = file.content;
  if (file.encoding === 'none') {
    // The Contents API omits inline data for files over 1 MB.
    const blob = await request(`${repoUrl}/git/blobs/${encodeURIComponent(file.sha)}`);
    if (!blob.ok) throw new Error(`GitHub event log blob read failed (${blob.status}).`);
    content = (await blob.json()).content;
  }

  let events;
  try {
    events = JSON.parse(fromBase64Utf8(content));
  } catch {
    throw new Error(`GitHub event log at ${EVENT_LOG_PATH} is not valid UTF-8 JSON.`);
  }
  if (!Array.isArray(events)) throw new Error('GitHub event log must be an array.');
  const seen = new Set();
  for (const event of events) {
    if (!Number.isSafeInteger(event?.seq) || event.seq < 1 || seen.has(event.seq)) {
      throw new Error('GitHub event log has an invalid or duplicate sequence number.');
    }
    seen.add(event.seq);
  }
  return { sha: file.sha, events };
}

async function latestLogCommit(request, repoUrl, branch) {
  const query = new URLSearchParams({ sha: branch, path: EVENT_LOG_PATH, per_page: '1' });
  const response = await request(`${repoUrl}/commits?${query}`);
  if (!response.ok) throw new Error(`GitHub event log history read failed (${response.status}).`);
  const commits = await response.json();
  const sha = commits?.[0]?.sha;
  if (typeof sha !== 'string' || !sha) throw new Error('GitHub did not return an event log commit.');
  return sha;
}

export async function syncEventsToGitHub(env, fetchImpl = fetch) {
  const db = env.DB;
  if (!db) return { configured: false, synced: 0, pending: 0, detail: 'Database unavailable.' };
  const { results: unsynced } = await db.prepare(
    'SELECT seq, scope, target_id, action, actor, role, created_at, payload_json FROM events WHERE git_commit_sha IS NULL ORDER BY seq LIMIT 100',
  ).all();
  const token = env.GITHUB_SYNC_TOKEN;
  if (!unsynced.length) {
    return { configured: Boolean(token), synced: 0, pending: 0, detail: 'All events synced.' };
  }
  if (!token) {
    return {
      configured: false,
      synced: 0,
      pending: await countPending(db),
      detail: 'GITHUB_SYNC_TOKEN is not configured yet; events are safely stored in D1.',
    };
  }

  const repo = env.GITHUB_REPO || 'brdy777/bb-alternate-uni';
  const branch = env.GITHUB_BRANCH || 'main';
  if (!/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repo) || /\/\.{1,2}$/.test(repo)) {
    throw new Error('GITHUB_REPO must be configured as owner/repository.');
  }
  const repoUrl = `https://api.github.com/repos/${repo}`;
  const fileUrl = `${repoUrl}/contents/${EVENT_LOG_PATH}`;
  const request = (url, options = {}) => fetchImpl(url, {
    ...options,
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT,
      'X-GitHub-Api-Version': '2022-11-28',
      ...options.headers,
    },
  });

  const metadata = await request(repoUrl);
  if (!metadata.ok) throw new Error(`GitHub repository check failed (${metadata.status}).`);
  const repository = await metadata.json();
  if (repository?.private !== true || (repository.visibility && repository.visibility !== 'private')) {
    return {
      configured: true,
      synced: 0,
      pending: await countPending(db),
      detail: 'GitHub sync requires a private repository. Events remain stored in D1.',
    };
  }

  const batch = unsynced.map(toEvent);
  const message = batch.length === 1
    ? `Room · ${batch[0].action} · ${batch[0].target_id} (by @${batch[0].actor})`
    : `Room · sync ${batch.length} actions through #${batch.at(-1).seq}`;

  let commitSha;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const existing = await readGitHubLog(request, repoUrl, fileUrl, branch);
    const bySeq = new Map(existing.events.map(event => [event.seq, event]));
    const additions = batch.filter(event => {
      const saved = bySeq.get(event.seq);
      if (saved && orderedJson(saved) !== orderedJson(event)) {
        throw new Error(`GitHub event #${event.seq} differs from the D1 event with the same sequence number.`);
      }
      return !saved;
    });

    if (!additions.length) {
      // The GitHub commit succeeded before the D1 update completed. Confirm the
      // commit reference contains the same log before recording its SHA in D1.
      const savedCommit = await latestLogCommit(request, repoUrl, branch);
      const savedLog = await readGitHubLog(request, repoUrl, fileUrl, savedCommit);
      if (savedLog.sha !== existing.sha) continue;
      commitSha = savedCommit;
      break;
    }

    const merged = [...existing.events, ...additions].sort((a, b) => a.seq - b.seq);
    const put = await request(fileUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        content: toBase64Utf8(JSON.stringify(merged, null, 2) + '\n'),
        branch,
        ...(existing.sha ? { sha: existing.sha } : {}),
      }),
    });
    const conflict = put.status === 409 || (put.status === 422 && !existing.sha);
    if (conflict && attempt + 1 < MAX_ATTEMPTS) continue;
    if (!put.ok) throw new Error(`GitHub event log commit failed (${put.status}).`);
    const committed = await put.json();
    commitSha = committed?.commit?.sha;
    if (typeof commitSha !== 'string' || !commitSha) {
      throw new Error('GitHub did not return the new event log commit SHA.');
    }
    break;
  }
  if (!commitSha) throw new Error('GitHub event log changed during sync. Retry to reconcile the pending events.');

  const receipt = await db.prepare(
    'UPDATE events SET git_commit_sha = ? WHERE git_commit_sha IS NULL AND seq IN (SELECT value FROM json_each(?))',
  ).bind(commitSha, JSON.stringify(batch.map(event => event.seq))).run();
  const synced = receipt.meta.changes;
  return {
    configured: true,
    synced,
    pending: await countPending(db),
    commit_sha: commitSha,
    detail: `Synced ${synced} action(s) to ${repo}@${branch}.`,
  };
}
