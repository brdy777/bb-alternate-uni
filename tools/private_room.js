// Unified private Writers' Room client (active when ROOM_MODE === 'private').
const privateRoom = {
  active: ROOM_MODE === 'private',
  loaded: false,
  busy: false,
  seq: 0,
  user: null,
  pendingGitSync: 0,
  gitSyncConfigured: false,
  episodeRiffs: {},
  castingPitches: [],
  gagPitches: [],
  scriptNotes: {},
  recentEvents: [],
};

function canWriteRoom() {
  return Boolean(privateRoom.active && privateRoom.user && privateRoom.user.canContribute);
}

function canEditRoom() {
  return Boolean(privateRoom.active && privateRoom.user && privateRoom.user.isEditor);
}

function isRoomAdmin() {
  return Boolean(privateRoom.active && privateRoom.user && privateRoom.user.isAdmin);
}

function hydratePrivateSnapshot(snap) {
  if (!snap?.state || !Number.isSafeInteger(snap.seq)) throw new Error('Invalid private room snapshot.');
  if (privateRoom.loaded && snap.seq < privateRoom.seq) return false;
  privateRoom.loaded = true;
  privateRoom.seq = snap.seq;
  privateRoom.user = snap.user || null;
  privateRoom.pendingGitSync = snap.pendingGitSync || 0;
  privateRoom.gitSyncConfigured = Boolean(snap.gitSyncConfigured);
  privateRoom.episodeRiffs = snap.state.episodeRiffs || {};
  privateRoom.castingPitches = snap.state.castingPitches || [];
  privateRoom.gagPitches = snap.state.gagPitches || [];
  privateRoom.scriptNotes = snap.state.scriptNotes || {};
  privateRoom.recentEvents = snap.recentEvents || [];

  // Hydrate Pilot scene riffs + room status
  if (pilot && Array.isArray(snap.state.pilotRiffs)) {
    for (const s of pilot.scenes) {
      s.riffs = snap.state.pilotRiffs.filter(r => r.scene === s.id);
    }
  }
  if (privateRoom.user) {
    Object.assign(room, {
      revision: String(privateRoom.seq),
      name: privateRoom.user.login,
      editor: Boolean(privateRoom.user.isEditor),
      pending: privateRoom.pendingGitSync,
    });
  }

  // Hydrate episode stages & recompute stats
  const stageMap = snap.state.episodeStages || {};
  const counts = {};
  let started = 0;
  for (const ep of DATA.episodes) {
    if (stageMap[ep.id]) ep.status = stageMap[ep.id];
    ep.started = ['outlined', 'drafting', 'locked'].includes(ep.status);
    counts[ep.status] = (counts[ep.status] || 0) + 1;
    if (ep.started) started++;
  }
  DATA.stats.episode_stages = counts;
  DATA.stats.started = started;

  if (Array.isArray(snap.state.sessions)) DATA.sessions = snap.state.sessions;
  if (Array.isArray(snap.state.decisions)) DATA.decisions = snap.state.decisions;
  if (Array.isArray(snap.state.casting)) DATA.casting = snap.state.casting;
  if (Array.isArray(snap.state.gags)) {
    DATA.gags = snap.state.gags;
    if (DATA.board && DATA.board.records) {
      for (const g of snap.state.gags) {
        const key = 'gag:' + g.id;
        if (!DATA.board.records[key]) {
          DATA.board.records[key] = {
            title: g.title,
            body: g.core_bit || '',
            characters: g.characters || '',
            gaps: g.gaps || '',
            alternatives: '',
            source: '',
            slots: [],
          };
        }
      }
    }
  }
  if (Array.isArray(snap.state.scripts)) DATA.scripts = snap.state.scripts;

  renderUserBar();
  return true;
}

function renderUserBar() {
  const host = document.getElementById('private-user-bar');
  if (!host) return;
  if (!privateRoom.active) {
    host.innerHTML = '';
    return;
  }
  const u = privateRoom.user;
  const focusId = host.contains(document.activeElement) ? document.activeElement.id : '';
  host.innerHTML = `
    ${u ? `<span class="small" style="display:inline-flex;align-items:center;gap:0.3rem">
      <strong>@${esc(u.login)}</strong>
      <span class="badge ${u.isAdmin ? 'b-locked' : u.isEditor ? 'b-outlined' : u.canContribute ? 'b-proposed' : 'b-template'}">${esc(u.role)}</span>
    </span>
    ${u.isAdmin ? `<button class="btn btn-sm" id="open-admin-btn" type="button">Access${privateRoom.pendingGitSync ? ' · ' + privateRoom.pendingGitSync : ''}</button>` : ''}
    <a class="btn btn-sm" href="/auth/logout">Sign out</a>` : '<span class="small" role="status">Room state unavailable.</span>'}
    <button class="btn btn-sm" id="private-refresh-btn" type="button">${u ? 'Refresh' : 'Retry'}</button>
  `;
  const adminBtn = document.getElementById('open-admin-btn');
  if (adminBtn) adminBtn.onclick = openAdminModal;
  const refreshBtn = document.getElementById('private-refresh-btn');
  if (refreshBtn) refreshBtn.onclick = async () => {
    refreshBtn.disabled = true;
    try {
      if (await loadPrivateRoom(true)) toast('Room refreshed.');
    } finally {
      refreshBtn.disabled = false;
    }
  };
  if (focusId) document.getElementById(focusId)?.focus({preventScroll:true});
}

async function privateRequest(path, options = {}, fallback = 'Could not reach the room.') {
  const response = await fetch(path, {
    ...options,
    headers: { Accept: 'application/json', ...options.headers },
    signal: options.signal || AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Your session expired. Reload the room to sign in again.');
  if (!response.ok || !data) throw new Error(data?.error || fallback);
  return data;
}

function fetchPrivateSnapshot() {
  return privateRequest('/api/room/state', {}, 'Could not load private room state.');
}

async function postPrivateAction(payload) {
  if (privateRoom.busy) throw new Error('Wait for the previous save to finish.');
  if (!privateRoom.loaded) throw new Error('Refresh the room before saving.');
  privateRoom.busy = true;
  try {
    const data = await privateRequest('/api/room/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, expected_seq: privateRoom.seq }),
    }, 'Could not save.');
    hydratePrivateSnapshot(data);
    return data;
  } finally {
    privateRoom.busy = false;
  }
}

function privateDraftFields() {
  const fields = new Map();
  const composerSelector = '#ep-riff-composer, #cast-composer, #gag-composer, #session-composer, #dec-composer, #script-composer';
  for (const container of app.querySelectorAll(composerSelector)) {
    for (const field of container.querySelectorAll('input[type=text][id], textarea[id], select[id]')) {
      fields.set(field.id, field);
    }
  }
  for (const key of ['epReview', 'castEdit', 'decComment', 'scriptComment']) {
    const attribute = key.replace(/[A-Z]/g, c => '-'+c.toLowerCase());
    for (const container of app.querySelectorAll(`[data-${attribute}]`)) {
      for (const field of container.querySelectorAll('input[name]:not([type]), input[type=text][name], textarea[name]')) {
        fields.set(`${key}:${container.dataset[key]}:${field.name}`, field);
      }
    }
  }
  for (const field of app.querySelectorAll('input[type=text][data-adopt-picks]')) {
    fields.set(`adopt:${field.dataset.adoptPicks}`, field);
  }
  return fields;
}

function rerenderPrivateRoom(savedFields = new Map()) {
  const drafts = new Map();
  for (const [key, field] of privateDraftFields()) {
    const initial = field.tagName === 'SELECT'
      ? (Array.from(field.options).findLast(option => option.defaultSelected) || field.options[0])?.value
      : field.defaultValue;
    if (field.value !== initial && field.value !== savedFields.get(key)) drafts.set(key, field.value);
  }
  const y = window.scrollY;
  route();
  for (const [key, field] of privateDraftFields()) {
    if (!drafts.has(key)) continue;
    const value = drafts.get(key);
    if (field.tagName === 'SELECT' && !Array.from(field.options).some(option => option.value === value)) continue;
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles:true}));
    for (let parent = field.parentElement; parent && parent !== app; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
  }
  window.scrollTo(0, y);
}

function submittedDraftPrefix(payload) {
  switch (payload.action) {
    case 'episode.riff': return 'er-';
    case 'casting.pitch': return 'cp-';
    case 'gag.pitch': return 'gp-';
    case 'session.create': return document.getElementById('quick-modal')?.open ? null : 's-';
    case 'decision.create': return 'd-';
    case 'script.submit': return 'sc-';
    case 'decision.comment': return `decComment:${payload.id}:`;
    case 'script.comment': return `scriptComment:${payload.rel_path}:`;
    case 'casting.review':
      if (payload.pitch_id) return `adopt:${payload.pitch_id}`;
      return payload.picks !== undefined ? `castEdit:${payload.character}:` : null;
    default: return payload.action.startsWith('episode.') && payload.id ? `epReview:${payload.id}:` : null;
  }
}

async function loadPrivateRoom(rerender = true) {
  if (!privateRoom.active) return false;
  if (privateRoom.busy || room.busy) {
    toast('Wait for the previous request to finish.');
    return false;
  }
  try {
    const snap = await fetchPrivateSnapshot();
    if (privateRoom.busy || room.busy || !hydratePrivateSnapshot(snap)) return false;
    room.error = '';
    if (rerender) rerenderPrivateRoom();
    return true;
  } catch (err) {
    if (!privateRoom.loaded) renderUserBar();
    toast(err.message || 'Could not reach the room.');
    return false;
  }
}

async function submitRoomAction(payload, successMessage = 'Saved to room.') {
  if (!privateRoom.active) return null;
  try {
    const view = location.hash;
    const prefix = submittedDraftPrefix(payload);
    const submitted = prefix ? new Map([...privateDraftFields()]
      .filter(([key]) => key.startsWith(prefix)).map(([key,field]) => [key,field.value])) : new Map();
    const data = await postPrivateAction(payload);
    toast(successMessage);
    rerenderPrivateRoom(location.hash === view ? submitted : undefined);
    return data;
  } catch (err) {
    toast(err.message || 'Save failed.');
    return null;
  }
}

async function openAdminModal() {
  const dlg = document.getElementById('admin-modal');
  if (dlg && !dlg.open) dlg.showModal();
  await refreshAdminMembers();
}

async function refreshAdminMembers() {
  const listEl = document.getElementById('admin-members-list');
  const syncEl = document.getElementById('admin-sync-status');
  if (!listEl) return;
  listEl.setAttribute('aria-busy', 'true');
  listEl.innerHTML = '<div class="small" role="status">Loading members…</div>';
  try {
    const data = await privateRequest('/api/admin/members', {}, 'Failed to load members.');
    if (syncEl) {
      syncEl.textContent = data.gitSyncConfigured
        ? (data.pendingGitSync ? `${data.pendingGitSync} action(s) awaiting Git commit.` : 'All room actions synced to private GitHub repo.')
        : `Git auto-sync token not set yet (${data.pendingGitSync} event(s) safely stored in D1).`;
    }
    listEl.innerHTML = `<table class="clean">
      <thead><tr><th>GitHub Handle</th><th>Role</th><th>Added By</th><th></th></tr></thead>
      <tbody>${data.members.map(m => `
        <tr>
          <td><strong>@${esc(m.github_login)}</strong> ${m.bootstrapped ? '<span class="small">(owner)</span>' : ''}</td>
          <td><span class="badge">${esc(m.role)}</span></td>
          <td class="small">${esc(m.added_by || 'system')}</td>
          <td>${m.bootstrapped ? '' : `<button class="btn btn-sm" data-remove-member="${esc(m.github_login)}" type="button" aria-label="Revoke access for @${esc(m.github_login)}">Revoke</button>`}</td>
        </tr>
      `).join('')}</tbody>
    </table>`;
    listEl.querySelectorAll('[data-remove-member]').forEach(btn => {
      btn.onclick = async () => {
        const login = btn.dataset.removeMember;
        if (!confirm(`Revoke private room access for @${login}?`)) return;
        await runAdminAction(btn, async () => {
          await privateRequest(`/api/admin/members/${encodeURIComponent(login)}`, { method: 'DELETE' }, 'Could not revoke access.');
          toast(`Revoked access for @${login}.`);
        });
      };
    });
  } catch (err) {
    listEl.innerHTML = `<div class="small" role="alert">${esc(err.message)}</div>`;
  } finally {
    listEl.removeAttribute('aria-busy');
  }
}

async function runAdminAction(button, action) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    await action();
    await refreshAdminMembers();
  } catch (err) {
    toast(err.message || 'Room access update failed.');
  } finally {
    button.disabled = false;
  }
}

function bindAdminModal() {
  const dlg = document.getElementById('admin-modal');
  if (!dlg) return;
  document.getElementById('admin-close').onclick = () => dlg.close();
  const form = document.getElementById('admin-add-form');
  form.onsubmit = async ev => {
    ev.preventDefault();
    const input = document.getElementById('admin-login');
    const login = input.value;
    const role = document.getElementById('admin-role').value;
    await runAdminAction(form.querySelector('[type=submit]'), async () => {
      const out = await privateRequest('/api/admin/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ github_login: login.trim(), role }),
      }, 'Could not update member.');
      if (input.value === login) input.value = '';
      toast(`Saved @${out.github_login} as ${out.role}.`);
    });
  };
  const syncButton = document.getElementById('admin-sync-now');
  syncButton.onclick = () => runAdminAction(syncButton, async () => {
    const out = await privateRequest('/api/admin/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(60000),
    }, 'Sync failed.');
    await loadPrivateRoom(false);
    toast(out.detail || 'Sync checked.');
  });
}
