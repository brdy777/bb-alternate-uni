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
  if (!snap || !snap.state) return;
  privateRoom.loaded = true;
  privateRoom.seq = snap.seq || 0;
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
      error: '',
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
}

function renderUserBar() {
  const host = document.getElementById('private-user-bar');
  if (!host) return;
  if (!privateRoom.active || !privateRoom.user) {
    host.innerHTML = '';
    return;
  }
  const u = privateRoom.user;
  host.innerHTML = `
    <span class="small" style="display:inline-flex;align-items:center;gap:0.3rem">
      <strong>@${esc(u.login)}</strong>
      <span class="badge ${u.isAdmin ? 'b-locked' : u.isEditor ? 'b-outlined' : u.canContribute ? 'b-proposed' : 'b-template'}">${esc(u.role)}</span>
    </span>
    ${u.isAdmin ? `<button class="btn btn-sm" id="open-admin-btn" type="button">Access${privateRoom.pendingGitSync ? ' · ' + privateRoom.pendingGitSync : ''}</button>` : ''}
    <button class="btn btn-sm" id="private-refresh-btn" type="button">Refresh</button>
    <a class="btn btn-sm" href="/auth/logout">Sign out</a>
  `;
  const adminBtn = document.getElementById('open-admin-btn');
  if (adminBtn) adminBtn.onclick = openAdminModal;
  const refreshBtn = document.getElementById('private-refresh-btn');
  if (refreshBtn) refreshBtn.onclick = async () => {
    await loadPrivateRoom(true);
    toast('Room refreshed.');
  };
}

async function loadPrivateRoom(rerender = true) {
  if (!privateRoom.active) return;
  try {
    const res = await fetch('/api/room/state', { headers: { Accept: 'application/json' } });
    if (res.status === 401) {
      location.reload();
      return;
    }
    if (!res.ok) throw new Error('Could not load private room state.');
    const snap = await res.json();
    hydratePrivateSnapshot(snap);
    if (rerender) route();
  } catch (err) {
    toast(err.message || 'Could not reach the room.');
  }
}

async function submitRoomAction(payload, successMessage = 'Saved to room.') {
  if (!privateRoom.active) return null;
  if (privateRoom.busy) {
    toast('Wait for the previous save to finish.');
    return null;
  }
  privateRoom.busy = true;
  try {
    const res = await fetch('/api/room/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, expected_seq: privateRoom.seq }),
    });
    const data = await res.json();
    if (res.status === 401) {
      location.reload();
      return null;
    }
    if (!res.ok) throw new Error(data.error || 'Could not save.');
    hydratePrivateSnapshot(data);
    toast(successMessage);
    route();
    return data;
  } catch (err) {
    toast(err.message || 'Save failed.');
    return null;
  } finally {
    privateRoom.busy = false;
  }
}

async function openAdminModal() {
  const dlg = document.getElementById('admin-modal');
  const listEl = document.getElementById('admin-members-list');
  const syncEl = document.getElementById('admin-sync-status');
  if (!dlg || !listEl) return;
  dlg.showModal();
  listEl.innerHTML = '<div class="small">Loading members…</div>';
  try {
    const res = await fetch('/api/admin/members', { headers: { Accept: 'application/json' } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load members.');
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
          <td>${m.bootstrapped ? '' : `<button class="btn btn-sm" data-remove-member="${esc(m.github_login)}" type="button">Revoke</button>`}</td>
        </tr>
      `).join('')}</tbody>
    </table>`;
    listEl.querySelectorAll('[data-remove-member]').forEach(btn => {
      btn.onclick = async () => {
        const login = btn.dataset.removeMember;
        if (!confirm(`Revoke private room access for @${login}?`)) return;
        const del = await fetch(`/api/admin/members/${encodeURIComponent(login)}`, { method: 'DELETE' });
        const out = await del.json();
        if (!del.ok) { toast(out.error || 'Could not revoke.'); return; }
        toast(`Revoked access for @${login}.`);
        openAdminModal();
      };
    });
  } catch (err) {
    listEl.innerHTML = `<div class="small" style="color:var(--rose)">${esc(err.message)}</div>`;
  }
}

function bindAdminModal() {
  const dlg = document.getElementById('admin-modal');
  if (!dlg) return;
  document.getElementById('admin-close').onclick = () => dlg.close();
  document.getElementById('admin-add-form').onsubmit = async ev => {
    ev.preventDefault();
    const login = document.getElementById('admin-login').value.trim();
    const role = document.getElementById('admin-role').value;
    const res = await fetch('/api/admin/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ github_login: login, role }),
    });
    const out = await res.json();
    if (!res.ok) { toast(out.error || 'Could not update member.'); return; }
    document.getElementById('admin-login').value = '';
    toast(`Saved @${out.github_login} as ${out.role}.`);
    openAdminModal();
  };
  document.getElementById('admin-sync-now').onclick = async () => {
    const res = await fetch('/api/admin/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const out = await res.json();
    if (!res.ok) { toast(out.error || 'Sync failed.'); return; }
    toast(out.detail || 'Sync checked.');
    await loadPrivateRoom(false);
    openAdminModal();
  };
}
