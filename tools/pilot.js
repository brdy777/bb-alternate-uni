// The hosted service and the optional local server select their mode at delivery.
const ROOM_MODE = "static";
if (ROOM_MODE === 'shared' || ROOM_MODE === 'private') DATA.has_wiki_index = DATA.has_catalog = false;
const liveRoom = ROOM_MODE !== 'static';
const pilot = epById.get('bb-s01e01');
const room = {revision:'', editor:false, busy:false, error:'', name:'', focus:'', panel:''};
const hosted = ROOM_MODE === 'hosted';
const isPrivate = ROOM_MODE === 'private';
const hostedURL = 'https://bb-alternate-uni-room.mikale-3406.chatgpt.site/';
const pagesPilot = !liveRoom && location.origin==='https://brdy777.github.io';
if (hosted) {
  const scene = new URLSearchParams(location.search).get('scene');
  if (pilot.scenes.some(s=>s.id===scene)) history.replaceState(null,'','/#episode/'+pilot.id+'/'+scene);
}
function joinLink() {
  const scene = location.hash.split('/')[2] || pilot.scenes[0].id;
  return `<a class="btn btn-primary" href="${hostedURL+'#episode/'+pilot.id+'/'+encodeURIComponent(scene)}">Open live Writers’ Room</a>`;
}
let reviewCode = '';
function displayName(id) {
  return `<label>Display name <input type="text" id="${id}" data-credit maxlength="60" required placeholder="Public credit" value="${esc(room.writer || '')}"></label>`;
}
function hostedControls() {
  return `${displayName('room-writer')}
    ${room.editor ? '<strong>Reviewer</strong><button class="btn btn-sm" data-lock>Lock review</button>'
      : '<details><summary>Reviewer access</summary><input type="password" autocomplete="off" id="room-key" aria-label="Private room code" placeholder="Private room code"> <button type="button" class="btn btn-sm" data-unlock>Unlock review</button></details>'}
    <button class="btn btn-sm" data-refresh>Refresh</button>
    <span class="small"><span id="live-status" role="status">${liveStatus()}</span> · Names and writing are public.</span>`;
}

function privateControls() {
  if (!privateRoom.loaded) return '<span class="small" role="status">Private room unavailable.</span> <button class="btn btn-sm" data-refresh>Retry</button>';
  const roleLabel = room.editor ? 'Editor' : (typeof canWriteRoom === 'function' && canWriteRoom()) ? 'Contributor' : 'Reader';
  const pendingCount = typeof privateRoom !== 'undefined' ? (privateRoom.pendingGitSync || 0) : (room.pending || 0);
  const syncText = privateRoom.gitSyncConfigured
    ? (pendingCount ? `${pendingCount} awaiting Git sync` : 'Private room · Synced')
    : 'Private room · Git sync disabled';
  return `<strong>@${esc(room.name || privateRoom?.user?.login || '')}</strong>
    <span class="small">${roleLabel}</span>
    <button class="btn btn-sm" data-refresh>Refresh</button>
    <span class="small"><span id="live-status" role="status">${syncText}</span></span>`;
}

function liveStatus() {
  if (!room.revision) return 'Connecting to the room…';
  if (room.checkFailed && room.pending) return 'Saved in the room · GitHub check unavailable';
  return room.pending ? `Saved in the room · ${room.pending} awaiting GitHub` : 'Synced to GitHub';
}

// Check the public main branch independently of the Worker's cached snapshot.
// Do not replace forms, credentials, proposals or unsent edits during a check.
function pendingActions(visible, committed) {
  const saved = new Map(committed.map(row=>[row.id,row]));
  let count = 0;
  for (const row of visible) {
    const target = saved.get(row.id);
    for (const entry of row.history || []) {
      if (!entry.live) continue;
      const hit = target?.history?.find(h=>h.live===entry.live);
      if (!hit || !['action','by','at','note','idea'].every(k=>hit[k]===entry[k]) ||
          (entry.action==='submit' && ['scene','idea','title','author','kind','later'].some(k=>row[k]!==target[k])) ||
          (entry.action==='incorporate' && (target.beat!==row.beat || target.status!=='incorporated'))) count++;
    }
  }
  return count;
}

async function checkPublished() {
  if (!hosted || !room.pending || room.verifying || room.busy || document.hidden) return;
  const revision = room.revision;
  room.verifying = true;
  try {
    const response = await fetch('https://api.github.com/repos/brdy777/bb-alternate-uni/contents/contributions/pilot.json?ref=main',
      {cache:'no-store',headers:{Accept:'application/vnd.github.raw+json'},signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error();
    const rows = await response.json();
    if (room.revision !== revision) return;
    room.pending = Math.min(room.pending, pendingActions(pilot.scenes.flatMap(s=>s.riffs),rows));
    room.checkFailed = false;
  } catch {
    if (room.revision===revision) room.checkFailed = true;
  } finally {
    room.verifying = false;
    const label = document.getElementById('live-status');
    if (label) label.textContent = liveStatus();
  }
}
if (hosted) {
  setInterval(checkPublished, 65000);
  document.addEventListener('visibilitychange', checkPublished);
}
const reviewDrafts = new Map();
if (liveRoom && !hosted && !isPrivate) {
  const [path, query] = location.hash.split('?');
  const params = new URLSearchParams(query);
  const key = params.get('editor') || params.get('writer');
  if (key && ROOM_MODE === 'local') {
    sessionStorage.setItem('pilotKey', key);
    sessionStorage.setItem('pilotRole', params.has('editor') ? 'editor' : 'writer');
    history.replaceState(null, '', path);
  }
  room.writer = sessionStorage.getItem('pilotWriter') || (sessionStorage.getItem('pilotRole') === 'editor' ? 'brdy777' : 'Guest');
}

// The local launcher has a dedicated origin. Never persist shared-site drafts
// or credentials here. The in-memory maps still work when storage is blocked.
function keepDraft(map, id, value) {
  const key = 'pilot-draft-v1:' + (map === sceneDrafts ? 'scene:' : 'review:') + id;
  const persistent = ROOM_MODE === 'local';
  try {
    if (value === undefined) {
      if (persistent && !map.has(id)) {
        const saved = JSON.parse(localStorage.getItem(key));
        if (saved && typeof saved === 'object') map.set(id, saved);
      }
    } else if (value === null) {
      map.delete(id);
      if (persistent) localStorage.removeItem(key);
    } else {
      map.set(id, value);
      if (persistent) localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    room.storageError = true;
  }
  return map.get(id);
}

function draftLabel() {
  return ROOM_MODE === 'local' && !room.storageError
    ? 'Draft on this browser only. Not submitted.'
    : 'Draft in this tab only. Copy it before reloading.';
}

function lockRoomControls() {
  if (!liveRoom) return;
  for (const control of app.querySelectorAll('form[data-scene] [type=submit], [data-review] button, [data-refresh], [data-switch]')) {
    control.disabled = room.busy || (!room.revision && !control.hasAttribute('data-refresh'));
  }
  for (const button of app.querySelectorAll('.room-bar button')) button.disabled = room.busy;
  for (const field of app.querySelectorAll('[data-review] textarea, form[data-scene] input, form[data-scene] select, form[data-scene] textarea, #room-writer')) {
    field.disabled = room.busy;
  }
  const status = app.querySelector('#room-receipt');
  if (status) status.textContent = room.busy ? room.progress : room.receipt || '';
}

function verifySave(data, result, eventSeq) {
  const row = result.rows.find(r=>r.id === result.changed);
  const action = data.action;
  const entry = eventSeq === undefined ? row?.history?.at(-1) : row?.history?.findLast(h=>h.live === eventSeq);
  const valid = row && result.revision && entry?.action === action &&
    (action === 'submit' ? row.scene === data.scene && row.idea === data.idea.trim() && (eventSeq !== undefined || row.status === 'proposed')
      : row.id === data.id && (action !== 'incorporate' ||
        (row.status === 'incorporated' && row.beat === data.beat.trim())) &&
        (action !== 'revise' || entry.idea === data.idea.trim()));
  if (!valid) throw new Error('Save unconfirmed. Refresh and check the review queue before retrying.');
  const label = action === 'incorporate' ? (isPrivate ? 'Added to the Pilot draft' : 'Added to the Pilot sheet') :
    action === 'submit' ? 'Submitted for review' : 'Review saved';
  return `${label}${isPrivate ? ' in the private room' : hosted ? ' in the live room' : ' locally'} · ${row.title} · ${row.status}`;
}

function syncBar() {
  if (!room.sync) return '';
  const {state,detail,last,pending} = room.sync;
  const events = pilot.scenes.flatMap(s=>s.riffs.flatMap(r=>(r.history||[]).map(h=>({...h,scene:s.title,title:r.title}))));
  const recent = events.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,8);
  return `<div class="byline small" role="status">
    <button class="btn btn-sm" data-activity aria-expanded="${!!room.activity}">GitHub · ${esc(state)}${pending ? ' · '+pending+' pending' : ''}</button>
    <span>${state === 'Synced' ? 'Committed files match main.' : esc(detail)}${room.stale ? ' New writing available. Select Refresh.' : ''}</span>
    <button class="btn btn-sm" data-sync>Sync now</button>
    </div><div class="small">Public on GitHub · Riffs, comments, decisions and credits publish automatically.</div>${room.activity ? `<div class="room-list small">
      Last successful sync · ${last ? esc(new Date(last).toLocaleString()) : 'Waiting for GitHub'}
      <h3>Recent Pilot activity</h3>
      ${recent.map(h=>`<p>${esc(new Date(h.at).toLocaleString())} · <b>${esc(h.by)}</b> · ${esc(h.action)} · ${esc(h.scene)} · ${esc(h.title)}</p>`).join('') || 'No actions yet.'}
    </div>` : ''}`;
}

async function checkSync(action='status') {
  if (!room.sync || room.busy || room.polling || !document.getElementById('pilot-sync')) return;
  room.polling = true;
  const revision = room.revision;
  try {
    const response = await fetch('/api/pilot',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+sessionStorage.getItem('pilotKey')},
      body:JSON.stringify({action,writer:room.writer || 'Guest'})});
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (room.revision !== revision) return;
    room.sync = result.sync;
    if (action==='sync') room.sync.state = 'Checking';
    room.stale = result.revision !== room.revision;
  } catch {
    room.sync.state = 'Disconnected';
    room.sync.detail = 'Cannot reach the room. Check the launcher.';
  } finally {
    room.polling = false;
    const el = document.getElementById('pilot-sync');
    if (el) el.innerHTML = syncBar();
  }
}
if (liveRoom && !hosted && !isPrivate) setInterval(()=>checkSync(),5000);

function roomBar() {
  const list = pilot.scenes.flatMap(s => s.riffs.map(r => ({s,r})));
  const pending = list.filter(({r}) => ['proposed','discussing','accepted','changes-requested'].includes(r.status));
  const draft = list.filter(({r}) => r.status === 'incorporated');
  const shared = ROOM_MODE === 'shared';
  const key = liveRoom && !hosted && !isPrivate && sessionStorage.getItem('pilotKey');
  return `<section class="room-bar">
    <div class="byline">
    ${isPrivate ? privateControls() :
      pagesPilot ? joinLink()+'<span class="small">Submit, review and incorporate riffs online.</span>' :
      hosted ? hostedControls()
      : liveRoom ? `
      ${shared ? room.revision ? `<b>${esc(room.name)}</b><button class="btn btn-sm" data-signout>Sign out</button>`
        : '<input aria-label="Access code" type="password" placeholder="Room access code" id="room-key">'
        : `<label>Credit <input type="text" id="room-writer" maxlength="60" value="${esc(room.writer)}"></label>`}
      <span class="small">${room.revision ? room.editor ? 'Editor' : 'Writer' : 'Disconnected'}</span>
      ${!shared && key && sessionStorage.getItem('pilotRole') !== 'writer' ? `<button class="btn btn-sm" data-switch>${room.editor ? 'Writer view' : 'Editor view'}</button>` : ''}
      <button class="btn btn-sm" data-refresh>${shared && !room.revision ? 'Join room' : 'Refresh'}</button>
      ` : '<span class="small">Open Writers Room.cmd for direct submission and review.</span>'}
    <button class="btn btn-sm" data-panel="queue">Review queue (${pending.length})</button>
    <button class="btn btn-sm" data-panel="draft">Episode draft (${draft.length})</button>
    </div>
    <div id="pilot-sync">${syncBar()}</div>
    <div id="room-receipt" role="status"></div>
    <div role="alert">${esc(room.error)}</div>
    ${room.panel === 'queue' ? `<div class="room-list"><h3>Review queue</h3>
      ${pending.length ? pending.map(queueItem).join('') : 'All caught up.'}
      <details><summary>Other decisions (${list.length-pending.length})</summary>
        ${list.filter(item=>!pending.includes(item)).map(queueItem).join('')}</details></div>` : ''}
    ${room.panel === 'draft' ? `<div class="room-list"><h3>Pilot · Reviewed scene draft</h3>
      ${draft.map(({r,s})=>`<article>${queueItem({r,s})}<p>${esc(r.beat)}</p>
        <small>Edited by ${esc(r.editor)}</small></article>`).join('') || 'Incorporated scenes will appear here in story order.'}</div>` : ''}
    </section>`;
}

function queueItem({r,s}) {
  return `<button class="queue-item" data-open="${esc(r.id)}"><span>${esc(s.act)} · ${esc(s.title)}</span>
    <strong>${esc(r.title)}</strong> ${esc(r.author || 'Room archive')} · ${esc(r.status)}</button>`;
}

function riffCard(r) {
  const current = r.revisionText || r.idea;
  const canInteract = isPrivate ? (typeof canWriteRoom === 'function' && canWriteRoom()) : (!hosted || room.editor);
  const isOwn = isPrivate ? (r.author || '').toLowerCase() === (room.name || '').toLowerCase() : r.author === room.name;
  const revise = canInteract && r.status === 'changes-requested' && isOwn;
  const edit = room.editor && r.status !== 'incorporated';
  const accepted = r.status === 'accepted';
  const actions = [['accepted','Accept'],['changes-requested','Request changes'],['saved','Save for later'],
    ['alternate','Keep as alternate'],['declined','Decline'],['discussing','Discuss']];
  const sourceHref = r.source !== 'contributions/pilot.json' ? internalSourceHref(r.source) : '';
  return `<div class="scene-idea" id="${esc(r.id)}">
    <strong>${esc(r.title)}</strong> ${noteButton('riff:'+r.id,r.title,r.idea)} <span class="badge">${esc(r.status)}</span>
    <div class="small">${esc(r.kind || 'Riff')} · ${esc(r.author || 'Room archive')}
      ${sourceHref ? `· <a href="${esc(sourceHref)}">Source</a>` : r.source !== 'contributions/pilot.json' ? `· ${esc(r.source)}` : ''}</div>
    <p>${esc(r.beat || current)}</p>
    ${r.later ? `<p class="small">Later · ${esc(r.later)}</p>` : ''}
    <details ${room.focus === r.id ? 'open' : ''}><summary>${liveRoom && canInteract ? 'Review & discussion' : 'History'}</summary>
      ${sourceControls('riff:'+r.id)}
      ${r.beat || r.revisionText ? `<p>Original · ${esc(r.idea)}</p>` : ''}
      ${(r.history||[]).map(h=>`<p class="small"><b>${esc(h.by)}</b> · ${esc(h.action)} · ${esc(h.at.slice(0,10))}
        ${esc([h.note,h.idea].filter(Boolean).join('\n'))}</p>`).join('')}
      ${liveRoom && room.revision && canInteract ? `<div class="review-tools" data-review="${esc(r.id)}">
        <label>Comment or decision note<textarea name="note" maxlength="1200" placeholder="Required for comments and change requests"></textarea></label>
        <button class="btn btn-sm" data-action="comment">Comment</button>
        ${edit ? actions.filter(([a])=>a!==r.status).map(([a,t])=>`<button class="btn btn-sm ${a==='accepted'?'btn-primary':''}" data-action="${a}">${t}</button>`).join('') : ''}
        ${revise || edit && accepted ? `<label>${revise?'Revised pitch':'Final wording for the Pilot sheet'}<textarea name="wording" maxlength="4000">${esc(current)}</textarea></label>
          <button class="btn btn-primary" data-action="${revise?'revise':'incorporate'}">${revise?'Resubmit':'Incorporate into Pilot'}</button>` : ''}
      </div>` : ''}
    </details>
  </div>`;
}

function repaintRoom() {
  if (!location.hash.startsWith('#episode/bb-s01e01')) return;
  viewEpisodeDetail(pilot.id,location.hash.split('/')[2]);
  if (room.error) app.querySelector('.room-bar').scrollIntoView();
  else if (room.focus) document.getElementById(room.focus)?.scrollIntoView({block:'nearest'});
}

async function roomRequest(data) {
  if (room.busy) {
    toast('Wait for the room to finish, then try again.');
    return;
  }
  if (hosted && data.action!=='read' && !room.writer?.trim()) {
    const field = app.querySelector('#room-writer');
    field.focus();
    field.reportValidity();
    return;
  }
  room.busy = true;
  room.progress = data.action === 'read' ? 'Loading the room…' : 'Saving…';
  if (data.action !== 'read') room.receipt = '';
  lockRoomControls();
  room.error = '';
  const key = isPrivate || hosted || room.writerView && !room.sync ? '' : sessionStorage.getItem('pilotKey');
  try {
    let changed;
    if (isPrivate) {
      if (privateRoom.busy) throw new Error('Wait for the previous save to finish.');
      if (data.action === 'read') {
        hydratePrivateSnapshot(await fetchPrivateSnapshot());
      } else {
        const eventSeq = privateRoom.seq + 1;
        const snapshot = await postPrivateAction({...data, action:'pilot.'+data.action});
        changed = snapshot.changed_id;
        room.receipt = verifySave(data, {rows:snapshot.state.pilotRiffs, revision:String(snapshot.seq), changed}, eventSeq);
      }
    } else {
      const response = await fetch('/api/pilot',{method:'POST',
        headers:{'Content-Type':'application/json',...(hosted ? (reviewCode ? {'X-Pilot-Review':reviewCode} : {}) : {Authorization:key?'Bearer '+key:''})},
        body:JSON.stringify({...data,writer:room.writer,writerView:room.writerView,revision:room.revision}),signal:AbortSignal.timeout(20000)});
      if (response.status === 401) {
        room.revision = '';
        room.editor = false;
      }
      if (hosted && response.status === 403) {
        reviewCode = '';
        room.editor = false;
      }
      const result = await response.json().catch(()=>null);
      if (!response.ok || !result) throw new Error(result?.error || 'Could not reach the room.');
      if (data.action !== 'read') room.receipt = verifySave(data, result);
      for (const s of pilot.scenes) s.riffs = result.rows.filter(r=>r.scene===s.id);
      Object.assign(room,{checkFailed:false,pending:result.pending,sync:result.sync,stale:false,revision:result.revision,name:result.name,editor:result.editor});
      changed = result.changed;
    }
    if (data.action !== 'read') {
      if (data.action==='submit') keepDraft(sceneDrafts, data.scene, null);
      if (data.id) keepDraft(reviewDrafts, data.id, null);
      room.focus = changed;
      room.panel = '';
      toast(data.action==='incorporate' ? (isPrivate ? 'Added to the Pilot draft.' : 'Added to the Pilot sheet.') :
          data.action==='submit' ? 'Submitted for review.' : 'Review saved.');
    }
  } catch (error) {
    room.error = (data.action === 'read' ? '' : 'Save not confirmed. ') + error.message;
    if (!room.revision) room.sync = null;
  } finally {
    room.busy = false;
    repaintRoom();
    if (hosted && data.action==='read') checkPublished();
    if(hosted && data.action!=='read')refreshActivity();
  }
}

function bindRoom() {
  lockRoomControls();
  const bar = app.querySelector('.room-bar');
  const writer = bar.querySelector('#room-writer');
  const code = bar.querySelector('#room-key');
  if (hosted && code) code.onkeydown = e => {
    if (e.key==='Enter') bar.querySelector('[data-unlock]').click();
  };
  if (hosted) for (const input of app.querySelectorAll('[data-credit]')) {
    input.oninput = () => {
      room.writer = input.value;
      for (const other of app.querySelectorAll('[data-credit]')) if (other!==input) other.value = room.writer;
    };
  }
  if (writer && !hosted) writer.onchange = () => {
    room.name = room.writer.trim();
    if (pilot.scenes.some(s=>s.riffs.some(r=>r.status==='changes-requested'))) {
      // Keep the original form mounted until the user refreshes or changes scene.
      toast('Refresh to load revisions under this credit.');
    }
  };
  if (writer && !hosted) writer.oninput = () => {
    room.writer = writer.value;
    sessionStorage.setItem('pilotWriter',room.writer);
  };
  bar.onclick = e => {
    const button = e.target.closest('button');
    if (!button || room.busy) return;
    const d = button.dataset;
    if (hosted && 'lock' in d) {
      reviewCode = '';
      room.editor = false;
      room.error = '';
      reviewDrafts.clear();
      repaintRoom();
    } else if (hosted && 'unlock' in d) {
      if (!code.value.trim()) return toast('Enter the private room code.');
      reviewCode = code.value.trim();
      code.value = '';
      roomRequest({action:'read'});
    } else if ('sync' in d) {
      checkSync('sync');
    } else if ('activity' in d) {
      room.activity = !room.activity;
      bar.querySelector('#pilot-sync').innerHTML = syncBar();
    } else if (d.open) {
      const s = pilot.scenes.find(s=>s.riffs.some(r=>r.id===d.open));
      room.focus = d.open;
      room.panel = '';
      const hash = '#episode/'+pilot.id+'/'+s.id;
      if (hash === location.hash) repaintRoom();
      else location.hash = hash;
    } else if (d.panel) {
      room.panel = room.panel === d.panel ? '' : d.panel;
      room.focus = '';
      repaintRoom();
    } else if ('signout' in d) {
      sessionStorage.removeItem('pilotKey');
      location.reload();
    } else {
      if ('switch' in d) room.writerView = !room.writerView;
      const input = bar.querySelector('#room-key');
      if (!hosted && input) sessionStorage.setItem('pilotKey',input.value.trim());
      roomRequest({action:'read'});
    }
  };
  for (const box of app.querySelectorAll('[data-review]')) {
    const id = box.dataset.review;
    const note = box.querySelector('[name=note]');
    const wording = box.querySelector('[name=wording]');
    const info = document.createElement('div');
    info.className = 'small';
    info.setAttribute('role','status');
    box.prepend(info);
    const buffer = keepDraft(reviewDrafts,id);
    if (buffer) {
      info.textContent = draftLabel();
      note.value = buffer.note;
      if (wording && buffer.text !== undefined) wording.value = buffer.text;
    }
    box.oninput = () => {
      keepDraft(reviewDrafts,id,{note:note.value,text:wording?.value});
      info.textContent = draftLabel();
    };
    box.onclick = event => {
      const action = event.target.dataset.action;
      if (!action || room.busy) return;
      room.focus = id;
      if (action==='incorporate' && !confirm('Add this wording to the Pilot episode sheet with writer credit?')) {
        info.textContent = 'Incorporation cancelled. The Pilot sheet is unchanged.';
        return;
      }
      roomRequest({action,id,note:note.value,beat:action==='incorporate'?wording.value:undefined,
                   idea:action==='revise'?wording.value:undefined});
    };
  }
}
