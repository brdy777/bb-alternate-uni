/**
 * Automatic, immutable GitHub repository sync for private Writers' Room events.
 * Commits validated append-only events into contributions/room-events.json
 * using a scoped GitHub token so writers never touch Git.
 */

const EVENT_LOG_PATH = 'contributions/room/events.json';
const USER_AGENT = 'bb-alternate-uni-private-room/1.0';

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export async function syncEventsToGitHub(env, fetchImpl = fetch) {
  if (!env.DB) return { configured: false, synced: 0, pending: 0, detail: 'Database unavailable.' };
  const { results: unsynced } = await env.DB.prepare(
    'SELECT seq, scope, target_id, action, actor, role, created_at, payload_json FROM events WHERE git_commit_sha IS NULL ORDER BY seq LIMIT 100',
  ).all();

  if (!unsynced.length) {
    return { configured: Boolean(env.GITHUB_SYNC_TOKEN), synced: 0, pending: 0, detail: 'All events synced.' };
  }

  if (!env.GITHUB_SYNC_TOKEN) {
    return {
      configured: false,
      synced: 0,
      pending: unsynced.length,
      detail: 'GITHUB_SYNC_TOKEN is not configured yet; events are safely stored in D1.',
    };
  }

  const repo = env.GITHUB_REPO || 'brdy777/bb-alternate-uni';
  const branch = env.GITHUB_BRANCH || 'main';
  const apiUrl = `https://api.github.com/repos/${repo}/contents/${EVENT_LOG_PATH}`;
  const ghHeaders = {
    Authorization: `Bearer ${env.GITHUB_SYNC_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  // 1. Read current room-events.json (if it exists)
  let existingEvents = [];
  let currentSha = undefined;
  const getRes = await fetchImpl(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers: ghHeaders });
  if (getRes.status === 200) {
    const file = await getRes.json();
    currentSha = file.sha;
    try {
      const parsed = JSON.parse(fromBase64Utf8(file.content));
      if (Array.isArray(parsed)) existingEvents = parsed;
    } catch {
      throw new Error('Existing contributions/room-events.json is not valid JSON.');
    }
  } else if (getRes.status !== 404) {
    throw new Error(`GitHub read failed (${getRes.status}).`);
  }

  const seenSeqs = new Set(existingEvents.map(e => e.seq));
  const additions = [];
  for (const row of unsynced) {
    if (seenSeqs.has(row.seq)) continue;
    additions.push({
      seq: row.seq,
      scope: row.scope,
      target_id: row.target_id,
      action: row.action,
      actor: row.actor,
      role: row.role,
      created_at: row.created_at,
      payload: JSON.parse(row.payload_json),
    });
  }

  const merged = [...existingEvents, ...additions].sort((a, b) => a.seq - b.seq);
  const content = JSON.stringify(merged, null, 2) + '\n';
  const maxSeq = unsynced[unsynced.length - 1].seq;
  const message =
    unsynced.length === 1
      ? `Room · ${unsynced[0].action} · ${unsynced[0].target_id} (by @${unsynced[0].actor})`
      : `Room · sync ${unsynced.length} actions through #${maxSeq}`;

  const putRes = await fetchImpl(apiUrl, {
    method: 'PUT',
    headers: { ...ghHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      content: toBase64Utf8(content),
      branch,
      ...(currentSha ? { sha: currentSha } : {}),
    }),
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`GitHub commit failed (${putRes.status}): ${errText.slice(0, 160)}`);
  }

  const committed = await putRes.json();
  const commitSha = committed?.commit?.sha || 'synced';
  await env.DB.prepare('UPDATE events SET git_commit_sha = ? WHERE seq <= ? AND git_commit_sha IS NULL')
    .bind(commitSha, maxSeq)
    .run();

  return {
    configured: true,
    synced: unsynced.length,
    pending: 0,
    commit_sha: commitSha,
    detail: `Synced ${unsynced.length} action(s) to ${repo}@${branch}.`,
  };
}
