// Hosted activity. Credits are public. A random browser key identifies only the inbox.
const activity={notes:DATA.activity||[],writing:[],seen:new Set(),filter:'new',ready:false,threads:new Map()};
const libraryUrl=hosted?'/library':hostedURL+'library';
const notePanel=document.getElementById('thread-panel');
const escapeId=s=>slug(s)+'-'+fingerprint(s);
function fingerprint(s) {
  let n=2166136261;
  for(const ch of s) n=Math.imul(n^ch.codePointAt(0),16777619);
  return (n>>>0).toString(36);
}
function loadDevice(){
  const id=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
  try {
    const saved=localStorage.getItem('room-inbox-v1');
    if(saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
    localStorage.setItem('room-inbox-v1',id);
  } catch { activity.temporary=true; }
  return id;
}
const browserKey=hosted?loadDevice():'';
async function shared(action,fields={},code=''){
  const response=await fetch('/api/activity',{method:'POST',headers:{'Content-Type':'application/json',
    'X-Room-Device':browserKey,...(code?{'X-Pilot-Review':code}:{})},
    body:JSON.stringify({action,...fields}),signal:AbortSignal.timeout(20000)});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result) throw Error(result?.error||'Could not reach the live room.');
  return result;
}
function threadItems(target){return activity.notes.filter(n=>n.target===target)}
function versionOf(target){return threadItems(target).at(-1)?.seq||0}
function noteButton(target,label,quote='',caption='Notes'){
  if(!hosted)return '';
  const count=threadItems(target).length;
  return `<button type="button" class="thread-btn" data-thread="${esc(target)}" data-label="${esc(label.slice(0,150))}" data-quote="${esc(quote.slice(0,300))}" data-caption="${esc(caption)}" aria-label="${esc(caption+' · '+label)}">${esc(caption)}${count?' · '+count:''}</button>`;
}
function castKey(name){return 'cast:'+slug(name)}
function currentPicks(c){
  if(isPrivate && privateRoom.loaded)return DATA.casting.find(row=>row.character===c.character)?.picks??c.picks;
  return activity.notes.findLast(n=>n.target===castKey(c.character)&&n.action==='cast')?.after||c.picks;
}
function castLabel(c){
  return `<span data-picks="${castKey(c.character)}">${esc(currentPicks(c))}</span>`;
}
function characterCard(c){
  const key=slug(c.character),photo=DATA.references.photos[c.character];
  const decisions=DATA.decisions.filter(d=>DATA.references.decisions[c.character]?.includes(d.id.slice(0,3)));
  const episodes=DATA.episodes.filter(ep=>ep.cast_names.includes(c.character));
  const original=[...new Set(episodes.flatMap(ep=>ep.cast.filter(x=>x.character===c.character).map(x=>x.original)))].join(', ');
  return `<div class="profile">
    ${hosted&&photo?`<figure><img loading="lazy" src="/portraits/${photo.sha256}" alt="${esc(c.character)}" width="106" height="106"><figcaption><a href="https://breakingbad.fandom.com/wiki/File:${encodeURIComponent(photo.file)}" target="_blank" rel="noopener">Wiki photo</a> · ${esc(photo.credit)}</figcaption></figure>`:''}
    <div>${sourceControls(castKey(c.character))}<b>${esc(original||'Original performer unlisted')}</b><p>${inlineMd(c.notes)}</p>
    ${decisions.map(d=>`<a href="#decisions/${d.id}">${esc(d.title)}</a>`).join(' · ')}
    <details><summary>Appearances (${episodes.length})</summary>${episodeChips(episodes.map(e=>e.code))}</details>
    <details><summary>Individual picks &amp; contributors</summary>${currentPicks(c).split(/ · | \+ /).map(p=>`<p>${esc(p)} ${noteButton('pick:'+key+':'+fingerprint(p),c.character+' · '+p,p)}</p>`).join('')}</details>
    <details><summary>Alternate portraits &amp; concept art</summary>
    <p class="small">No alternate portraits or artwork assigned.</p>
    ${noteButton('pick:'+key+':portrait',c.character+' · Alternate portrait','','Discuss portrait')}
    ${noteButton('pick:'+key+':concept',c.character+' · Concept art','','Discuss art')}</details></div></div>`;
}
function writingEvent(e){
  const d=e.data,id=d.action==='submit'?'riff-live-'+e.seq:d.id;
  const source=activity.writing.find(a=>'riff-live-'+a.seq===id)?.data;
  const row=pilot.scenes.flatMap(s=>s.riffs).find(r=>r.id===id);
  return {key:'r'+e.seq,action:d.action,label:row?.title||source?.title||'Pilot riff',by:e.by,at:e.at,
    target:'riff:'+id,note:d.beat||d.note||d.idea||'',scene:row?.scene||source?.scene||d.scene};
}
function timeline(){
  return [...activity.notes.map(n=>({...n,key:'n'+n.seq})),...activity.writing.map(writingEvent)]
    .sort((a,b)=>b.at.localeCompare(a.at)||b.key.localeCompare(a.key,undefined,{numeric:true}));
}
function targetLink(target,scene){
  const [kind,id]=target.split(':');
  if(kind==='riff'){
    const s=pilot.scenes.find(s=>s.riffs.some(r=>r.id===id));
    return '#episode/'+pilot.id+'/'+(s?.id||scene||activity.writing.find(a=>'riff-live-'+a.seq===id)?.data.scene||pilot.scenes[0].id);
  }
  if(kind==='line')return '#scripts/pilot/'+id;
  if(kind==='act')return '#episode/'+pilot.id+'/'+pilot.scenes.find(s=>slug(s.act)===id)?.id;
  if(kind==='scene')return '#episode/'+pilot.id+'/'+id;
  if(kind==='episode')return '#episode/'+id;
  if(kind==='cast'||kind==='pick')return '#casting/'+id;
  if(kind==='decision')return '#decisions/'+id;
  if(kind==='session')return '#sessions/'+encodeURIComponent(DATA.sessions.find(s=>escapeId(s.rel_path)===id)?.rel_path||'');
  if(isBoardKey(target)&&boardState(target).shown)return boardHref(target);
  if(kind==='lore')return '#gags/'+id;
  if(kind==='gag')return '#gags/gags';
  return '#scripts';
}
const when=at=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function describe(n){
  return `<div class="small">${esc(n.by)} · ${esc(n.action)} · ${esc(when(n.at))}</div>
    ${n.quote?`<blockquote>${esc(n.quote)}</blockquote>`:''}
    ${n.before?`<p><del>${esc(n.before)}</del><br><b>${esc(n.after)}</b></p>`:''}
    ${n.record?versionSummary(n.record):''}
    ${n.source?passageLink(n.source,true):''}
    ${n.note?`<p>${esc(n.note)}</p>`:''}`;
}
function inbox(){
  if(!hosted)return pagesPilot?`<a class="btn" href="${hostedURL}">Open live notes &amp; inbox</a>`:'';
  return `<section class="card inbox">
    <div class="card-head"><strong id="review-count">Needs review</strong>
    <div class="hero-actions">
      <select id="feed-filter" aria-label="Filter updates">${[['new','Unread'],['notes','Notes & proposals'],['cast','Casting'],['board','Gags & lore'],['writing','Riffs'],['all','All activity']].map(([id,name])=>`<option value="${id}" ${id===activity.filter?'selected':''}>${name}</option>`).join('')}</select>
      <button class="btn btn-sm" data-refresh-feed>Refresh</button>
      <button class="btn btn-sm" data-pair-open>Pair device</button>
    </div></div><div class="small" id="feed-info" role="status"></div><div id="feed-list"></div></section>`;
}
function paintFeed(){
  if(!hosted)return;
  const all=timeline(),unread=all.filter(n=>!activity.seen.has(n.key));
  const badge=document.getElementById('unread-badge');
  badge.textContent=unread.length||'';
  for(const btn of app.querySelectorAll('[data-thread][data-caption]')){
    const count=threadItems(btn.dataset.thread).length;
    btn.textContent=btn.dataset.caption+(count?' · '+count:'');
  }
  for(const item of app.querySelectorAll('[data-picks]')){
    const latest=activity.notes.findLast(n=>n.target===item.dataset.picks&&n.action==='cast');
    if(latest)item.textContent=latest.after;
  }
  const box=document.getElementById('feed-list');
  if(!box)return;
  document.getElementById('review-count').textContent='Needs review · '+unread.length;
  document.getElementById('feed-info').textContent=activity.error || (activity.temporary?'Storage blocked. Read status lasts only in this tab.':activity.ready?'':'Checking the room…');
  const filter=activity.filter;
  const items=filter==='new'?unread:all.filter(n=>filter==='all'||(filter==='writing'?n.key.startsWith('r'):filter==='cast'?n.action==='cast':filter==='board'?isBoardKey(n.target):['note','proposal'].includes(n.action)));
  const markup=items.map(n=>`<article class="update">
    <button class="thread-btn" data-event="${n.key}">${esc(n.label)}</button>
    <div><span class="small">${esc(n.by)} · ${esc(n.action)} · ${esc(when(n.at))}</span>
    <div class="excerpt">${esc(n.after||n.note)}</div></div>
    ${activity.seen.has(n.key)?'<span class="small">Reviewed</span>':`<button class="btn btn-sm" data-ack="${n.key}">Mark reviewed</button>`}</article>`).join('') || (activity.ready?'<p class="small">Nothing waiting here.</p>':'');
  // Polling should leave the same controls mounted for keyboard users.
  if (box.feedMarkup === markup) return;
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset : null;
  box.feedMarkup=markup;
  box.innerHTML=markup;
  if (focused) {
    const buttons=Array.from(box.querySelectorAll('button'));
    const match=buttons.find(b=>(focused.ack&&b.dataset.ack===focused.ack)||(focused.event&&b.dataset.event===focused.event));
    (match||buttons[0]||document.getElementById('feed-filter'))?.focus({preventScroll:true});
  }
}
async function refreshActivity(){
  if(!hosted)return;
  if(activity.reading)return activity.reading;
  activity.reading=(async()=>{
    try{
      const result=await shared('feed',{after:activity.notes.at(-1)?.seq||0,riffs:activity.writing.at(-1)?.seq||0});
      activity.notes.push(...result.notes);
      activity.writing.push(...result.writing);
      if(result.notes.some(n=>n.record||n.source!==undefined||n.action==='decline')){
        paintBoard();
        const board=app.querySelector('.scene-board');
        if(board)board.outerHTML=sceneBoard(pilot.scenes.find(s=>s.id===location.hash.split('/')[2])||pilot.scenes[0]);
        for(const panel of app.querySelectorAll('.outcomes')){
          const session=DATA.sessions.find(s=>panel.parentElement.id==='sessions-'+encodeURIComponent(s.rel_path));
          if(session){
            const opened=panel.open,container=panel.parentElement;
            container.querySelector('[data-derive]')?.remove();
            panel.outerHTML=sessionOutcomes(session);
            container.querySelector('.outcomes').open=opened;
          }
        }
      }
      activity.seen=new Set(result.seen);
      activity.ready=true;
      activity.error='';
      const alert=notePanel.querySelector('#thread-alert');
      if(alert && versionOf(notePanel.dataset.target)>Number(notePanel.dataset.version)){
        alert.textContent='New activity. Read the changes before posting.';
        notePanel.querySelector('[data-reload-thread]').hidden=false;
        notePanel.querySelector('[type=submit]').disabled=true;
      }
    }catch{activity.error='Updates unavailable. Retry refresh.';}
    finally{activity.reading=null;paintFeed();}
  })();
  return activity.reading;
}

function openPanel(title,body){
  notePanel.innerHTML=`<div class="card-head"><strong id="thread-title">${esc(title)}</strong><button class="btn btn-sm" data-close>Close</button></div>${body}`;
  if(!notePanel.open)notePanel.showModal();
  else notePanel.querySelector('[data-close]').focus({preventScroll:true});
  notePanel.scrollTop=0;
}

function freezeForm(form){
  const controls=Array.from(form.elements).filter(control=>!control.disabled);
  for(const control of controls)control.disabled=true;
  return ()=>{for(const control of controls)control.disabled=false;};
}
function openThread(target,label,quote='',event=null){
  const records=timeline().filter(n=>n.target===target);
  const cast=DATA.casting.find(c=>castKey(c.character)===target);
  const draft=activity.threads.get(target)||{};
  notePanel.dataset.target=target;
  if(!quote)quote=records.find(n=>n.quote)?.quote||'';
  notePanel.dataset.version=versionOf(target);
  openPanel(label,`<div class="byline small">
    ${isBoardKey(target)&&boardState(target).shown?manageButton(target):''}
    <a data-source-link href="${esc(targetLink(target,event?.scene))}">Go to source</a>
    ${event&&!activity.seen.has(event.key)?`<button class="btn btn-sm" data-ack="${event.key}">Mark reviewed</button>`:''}
    </div>
    <div class="thread-history">${records.map(n=>`<article class="${event?.key===n.key?'highlight':''}">${describe(n)}</article>`).join('')||'<p class="small">Start a discussion here.</p>'}</div>
    ${quote?`<p class="small">On “${esc(quote)}”</p>`:''}
    <form id="note-form">
    <label>Display name<input required maxlength="60" name="credit" value="${esc(draft.credit||room.writer||'')}"></label>
    <label>Post as<select name="kind"><option value="note">Comment</option><option value="proposal">Propose a change</option>
      ${cast?'<option value="cast">Change cast picks · Reviewer</option>':''}</select></label>
    <div id="change-cast" hidden>
      <label>New picks and credits<textarea maxlength="800" name="picks">${esc(draft.picks??(cast?currentPicks(cast):''))}</textarea></label>
      ${reviewCode?'':'<label>Private reviewer code<input type="password" autocomplete="off" name="code"></label>'}
    </div>
    <label>${cast?'Comment or reason for change':'Comment'}<textarea maxlength="1600" rows="3" required name="message">${esc(draft.message||'')}</textarea></label>
    <p class="small">Public on the live site and GitHub. Names are self-reported.</p>
    <div role="alert" id="thread-alert"></div>
    <button class="btn btn-sm" type="button" hidden data-reload-thread>Review changes</button>
    <button class="btn btn-primary" type="submit">Post</button></form>`);
  const form=notePanel.querySelector('form'), f=form.elements;
  f.kind.value=draft.kind||'note';
  const sync=()=>{
    notePanel.querySelector('#change-cast').hidden=f.kind.value!=='cast';
    f.picks.required=f.kind.value==='cast';
    if(f.code)f.code.required=f.kind.value==='cast';
  };
  sync();
  form.oninput=()=>{
    sync();
    activity.threads.set(target,{credit:f.credit.value,kind:f.kind.value,picks:f.picks.value,message:f.message.value});
  };
  const reload=form.querySelector('[data-reload-thread]');
  reload.onclick=()=>openThread(target,label,quote,event);
  let posting=false,saved=false;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(posting||saved)return;
    const post=form.querySelector('[type=submit]'),alert=form.querySelector('[role=alert]');
    const draft=activity.threads.get(target)||{};
    draft.nonce??=crypto.randomUUID();
    activity.threads.set(target,draft);
    posting=true;
    const unlock=freezeForm(form);
    try{
      const kind=f.kind.value;
      const result=await shared(kind,{target,label,quote,writer:f.credit.value,version:Number(notePanel.dataset.version),
        note:f.message.value,after:kind==='cast'?f.picks.value:undefined,nonce:draft.nonce},kind==='cast'?reviewCode||f.code?.value.trim():'');
      saved=true;
      room.writer=f.credit.value;
      for(const el of app.querySelectorAll('[data-credit]'))el.value=room.writer;
      if(activity.threads.get(target)===draft)activity.threads.delete(target);
      if(activity.reading)await activity.reading;
      await refreshActivity();
      if(!form.isConnected||!notePanel.open)return;
      if(!activity.notes.some(n=>n.seq===result.seq)){
        alert.textContent='Post saved. Review changes to reload the thread.';
        reload.hidden=false;
        return;
      }
      openThread(target,label,quote);
      if(kind==='cast' && location.hash.startsWith('#casting')) viewCasting();
    }catch(err){
      alert.textContent=err.message;
      await refreshActivity();
    }finally{
      unlock();
      posting=false;
      post.disabled=saved||versionOf(target)>Number(notePanel.dataset.version);
    }
  };
  notePanel.querySelector('.highlight')?.scrollIntoView({block:'nearest'});
  refreshActivity();
}

function pairDialog(){
  openPanel('Pair an inbox',`<p class="small">Read status belongs to this browser. Clearing site data loses access unless you pair another device first. Pairing shares review status only.</p>
    <button class="btn" id="issue-pin">Get one-time code</button>
    <p id="pin" role="status"></p>
    <form><label>Use another device’s inbox<input name="pin" autocomplete="off" required placeholder="One-time code"></label>
    <p class="small">This replaces the inbox on this device. Keep the code private.</p>
    <button class="btn btn-primary" type="submit">Pair device</button></form>`);
  const status=notePanel.querySelector('#pin');
  notePanel.querySelector('#issue-pin').onclick=async()=>{
    try{status.textContent=(await shared('pair')).pin.match(/.{4}/g).join('-')+' · valid for 5 minutes';}
    catch(e){status.textContent=e.message;}
  };
  notePanel.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    try{
      await shared('link',{pin:e.target.elements.pin.value});
      if(activity.reading)await activity.reading;
      await refreshActivity();
      notePanel.close();
      toast('Device paired.');
    }catch(err){status.textContent=err.message;}
  };
}

if(hosted){
  document.addEventListener('change',e=>{
    if(e.target.id==='feed-filter'){activity.filter=e.target.value;paintFeed();}
  });
  document.addEventListener('click',async e=>{
    const btn=e.target.closest('button,a');
    if(!btn)return;
    const d=btn.dataset;
    if(d.thread)openThread(d.thread,d.label,d.quote);
    if(d.event){
      const item=timeline().find(n=>n.key===d.event);
      if(item)openThread(item.target,item.label,item.quote,item);
    }
    if('close' in d || 'sourceLink' in d)notePanel.close();
    if('sourceLink' in d){
      e.preventDefault();
      const target=notePanel.dataset.target;
      if(location.hash!==btn.hash)location.hash=btn.hash;
      else route();
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        const found=Array.from(app.querySelectorAll('[data-thread]')).find(button=>button.dataset.thread===target);
        if(!found){toast('This passage has moved. See its quoted text in the thread.');return;}
        for(let n=found.parentElement;n;n=n.parentElement) if(n.tagName==='DETAILS')n.open=true;
        found.scrollIntoView({block:'center'});
        found.focus({preventScroll:true});
      }));
    }
    if('pairOpen' in d)pairDialog();
    if('refreshFeed' in d)refreshActivity();
    if(d.ack){
      btn.disabled=true;
      try{
        await shared('ack',{item:d.ack});
        if(activity.reading)await activity.reading;
        activity.seen.add(d.ack);
        btn.textContent='Reviewed';
        paintFeed();
      }catch{btn.disabled=false;btn.textContent='Retry review';}
    }
  });
  setInterval(()=>{if(!document.hidden)refreshActivity()},30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshActivity()});
}

let references=null;
function sceneText(scene){
  const [start,end]=DATA.references.episodes[pilot.id].ranges[scene.id];
  return transcriptLines.filter(l=>l.number>=start && l.number<=end);
}
function dialogue(scene){
  return sceneText(scene).map(l=>`<p id="ref-${l.number}">${esc(l.text)}
    ${noteButton('line:'+scene.id+':'+l.number,scene.title+' · line '+l.number,l.text,'＋')}</p>`).join('');
}
function recap(scene){
  return `<details class="recap"><summary>${esc(scene.act)} · Archived recap</summary>
    ${references.acts[scene.act].map(t=>`<p>${esc(t)}</p>`).join('')}
    <small>Breaking Bad Wiki contributors · <a target="_blank" rel="noopener" href="https://breakingbad.fandom.com/wiki/Special:PermanentLink/${references.recap}">Revision ${references.recap}</a> · formatting simplified</small>
  </details>`;
}
function sceneReader(scene){
  if(!hosted)return '';
  if(!references)return '<p class="small">Archive unavailable. The scene summary remains available.</p>';
  return `<div class="archive"><details><summary>Transcript · ${sceneText(scene).length} entries</summary>
    <div class="dialogue">${dialogue(scene)}</div></details>${recap(scene)}</div>`;
}
function annotateSections(){
  if(!hosted)return;
  const lore=state.loreSub;
  const counts=new Map();
  for(const el of app.querySelectorAll('[data-lore] .md p, [data-lore] .md li, [data-script] .sp-scene, [data-script] .sp-dial, [data-script] .sp-act')){
    if(el.querySelector('[data-thread]'))continue;
    const script=el.closest('[data-script]')?.dataset.script;
    const text=el.textContent.trim();
    const key=(script?'script:'+script:'lore:'+lore)+':'+fingerprint(text);
    counts.set(key,(counts.get(key)||0)+1);
    el.insertAdjacentHTML('beforeend',' '+noteButton(key+':'+counts.get(key),text.slice(0,70),text,'＋'));
  }
}
async function bootRoom(){
  if(typeof privateRoom!=='undefined' && privateRoom.active){
    app.innerHTML='<p class="small" role="status">Opening the Writers’ Room…</p>';
    bindAdminModal();
    await loadPrivateRoom(false);
  }else if(hosted){
    app.innerHTML='<p class="small" role="status">Opening the Writers’ Room…</p>';
    await Promise.all([refreshActivity(),(async()=>{
      try{
        const response=await fetch(libraryUrl,{signal:AbortSignal.timeout(8000)});
        const data=await response.json();
        if(data.revision!==pilot.transcript_revision || !pilot.scenes.every(s=>data.lines.some(l=>l.number===s.line)))throw Error();
        references=data;
        transcriptLines=data.lines;
      }catch{references=null;}
    })()]);
  }
  window.addEventListener('hashchange',route);
  route();
  if(liveRoom && (typeof privateRoom==='undefined' || !privateRoom.active) && (hosted || ROOM_MODE==='local' || sessionStorage.getItem('pilotKey'))) {
    await roomRequest({action:'read'});
    if(hosted && document.getElementById('compare-body')){
      const y=window.scrollY;
      viewComparison(location.hash.split('/')[2]);
      window.scrollTo(0,y);
    }
  }
}
