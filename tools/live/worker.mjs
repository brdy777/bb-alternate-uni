const pages = 'https://brdy777.github.io/bb-alternate-uni/';
const raw = 'https://raw.githubusercontent.com/brdy777/bb-alternate-uni/main/';
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json = (body,status=200)=>Response.json(body,{headers,status});
function check(ok,message) {
  if (!ok) throw new Error(message);
}
function field(data,key,max,required=true) {
  const value = data[key] ?? '';
  check(typeof value==='string' && value.length<=max && (!required || /[^\s\u0085]/.test(value))
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) && value.isWellFormed(), 'Check the '+key+' field.');
  return value.trim();
}
export function apply(rows, scenes, event) {
  const {seq,by,at,data}=event;
  const action=data.action;
  let r=rows.find(x=>x.id===data.id);
  const note=field(data,'note',1200,['comment','changes-requested'].includes(action));
  const entry={by,at,action,note,live:seq};
  if(action==='submit') {
    const {scene,kind}=data;
    check(scenes.some(s=>s.id===scene) && ['Premise','Dialogue','Gag','Rewrite','Continuity'].includes(kind),'Choose a scene and type.');
    r={id:'riff-live-'+seq,scene,kind,title:field(data,'title',100),idea:field(data,'idea',4000),
       later:field(data,'later',240,false),author:by,status:'proposed',source:'contributions/pilot.json',created:at};
    check(!rows.some(x=>x.id===r.id),'Duplicate submission.');
    rows.push(r);
  } else {
    check(r,'Unknown riff.');
    if(action==='revise') {
      check(r.author===by && r.status==='changes-requested','Only the author can revise a returned pitch.');
      entry.idea=r.revisionText=field(data,'idea',4000);
      r.status='proposed';
    } else if(action==='incorporate') {
      check(r.status==='accepted','Accept the riff first.');
      Object.assign(r,{beat:field(data,'beat',4000),editor:by,status:'incorporated'});
    } else if(action!=='comment') {
      check(['accepted','discussing','saved','alternate','declined','changes-requested'].includes(action)
        && r.status!==action && r.status!=='incorporated','This decision is unavailable.');
      r.status=action;
    }
  }
  (r.history??=[]).push(entry);
  return r.id;
}
async function hash(value) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
async function source(path) {
  const r=await fetch(raw+path+'?room='+Math.floor(Date.now()/30000));
  check(r.ok,'GitHub unavailable');
  return r.json();
}
export default {
 async fetch(req,env) {
  try {
    const url=new URL(req.url);
    if(url.pathname==='/library' && req.method==='GET')return json(library);
    if(url.pathname.startsWith('/portraits/') && req.method==='GET'){
      const key=url.pathname.slice(11);
      if(!Object.hasOwn(portraits,key))return json({error:'Unknown portrait'},404);
      return new Response(Uint8Array.from(atob(portraits[key]),c=>c.charCodeAt(0)),
        {headers:{'Content-Type':'image/jpeg','Cache-Control':'public,max-age=604800,immutable'}});
    }
    if(url.pathname==='/notes' && req.method==='GET'){
      const {results}=await env.DB.prepare('SELECT seq,body FROM discussion WHERE seq>? ORDER BY seq LIMIT 100').bind(Number(url.searchParams.get('after')||0)).all();
      return json(results.map(r=>({...JSON.parse(r.body),seq:r.seq})));
    }
    if(url.pathname==='/') {
      const response=await fetch(pages);
      check(response.ok,'Pages unavailable');
      const html=(await response.text()).replace('const ROOM_MODE = "static";','const ROOM_MODE = "hosted";');
      return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"frame-ancestors 'none'; base-uri 'none'"}});
    }
    if(url.pathname==='/events' && req.method==='GET') {
      const after=Number(url.searchParams.get('after')||0);
      const {results}=await env.DB.prepare('SELECT body FROM events WHERE seq>? ORDER BY seq LIMIT 100').bind(after).all();
      return json(results.map(x=>JSON.parse(x.body)));
    }
    if(!['/api/pilot','/api/activity'].includes(url.pathname)||req.method!=='POST') return json({error:'Unknown route'},404);
    if(req.headers.get('Origin')!==url.origin || req.headers.get('Content-Type')!=='application/json') return json({error:'Reload the room.'},403);
    const code=req.headers.get('X-Pilot-Review') || '';
    const editor=!!(code && env.PILOT_REVIEW_HASH && await hash(code)===env.PILOT_REVIEW_HASH);
    if(code && !editor) return json({error:'Incorrect room code. Guest writing is still available.'},403);
    const text=await req.text();
    if(text.length>20000) return json({error:'Shorten your entry.'},400);
    let input;
    try { input=JSON.parse(text); }
    catch { return json({error:'Invalid JSON.'},400); }
    if(!input || typeof input!=='object' || Array.isArray(input))
      return json({error:'Expected a JSON object.'},400);
    if(code && (text.includes(code) || JSON.stringify(input).includes(code)))
      return json({error:'Remove the private code from your public writing.'},400);
    if(url.pathname==='/api/activity'){
      const addr=await hash('notes:'+env.PILOT_REVIEW_HASH+':'+(req.headers.get('CF-Connecting-IP')||'guest'));
      try { return await discussion(req,env,input,editor,addr); }
      catch(e){if(e.message.startsWith('Check the '))return bad(e.message);throw e;}
    }
    if(!editor && !['read','submit'].includes(input.action))
      return json({error:'Unlock review with the private room code.'},403);
    const name=typeof input.writer==='string' ? input.writer.trim() : '';
    if(input.action!=='read' && (!name || name.length>60 || !name.isWellFormed()
       || /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(name)))
      return json({error:'Enter a display name of 1 to 60 characters on one line.'},400);
    const actor=await hash('pilot:'+env.PILOT_REVIEW_HASH+':'+(req.headers.get('CF-Connecting-IP') || 'guest'));
    const [rows,scenes]=await Promise.all([source('contributions/pilot.json'),source('original/scenes/bb-s01e01.json')]);
    const committed=rows.reduce((max,r)=>(r.history||[]).reduce((n,h)=>Math.max(n,h.live||0),max),0);
    const {results}=await env.DB.prepare('SELECT body FROM events WHERE seq>? ORDER BY seq').bind(committed).all();
    let seq=committed;
    for(const row of results) {
      const e=JSON.parse(row.body);
      check(e.seq===++seq,'Gap in history');
      apply(rows,scenes,e);
    }
    const state={rows,name,editor,pending:seq-committed,revision:await hash(JSON.stringify(rows))};
    if(input.action==='read') return json(state);
    if(input.revision!==state.revision) return json({error:'New writing arrived. Refresh before saving.'},409);
    const data={};
    for(const key of ['action','scene','kind','title','idea','later','id','beat','note']) {
      if(input[key]!==undefined && typeof input[key]==='string') data[key]=input[key];
    }
    if(data.action==='submit') {
      for(const key of ['note','beat','id']) delete data[key];
    }
    const event={seq:++seq,by:name,at:new Date().toISOString(),data};
    try { state.changed=apply(rows,scenes,event); }
    catch(e) { return json({error:e.message},400); }
    // A preflight checks permissions and validation without recording an event.
    if(input.preview===true) return json({valid:true,editor});
    const now=Date.now();
    const insert=await env.DB.prepare('INSERT OR IGNORE INTO events SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM events WHERE actor=? AND stamp>?)<30')
      .bind(seq,JSON.stringify(event),actor,now,actor,now-60000).run();
    if(!insert.meta.changes) return json({error:'Busy room or too many edits. Refresh before retrying.'},409);
    state.pending++;
    state.revision=await hash(JSON.stringify(rows));
    return json(state);
  } catch { return json({error:'Cannot load the shared room. Refresh before retrying.'},503); }
 }
};
