import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = name => readFileSync(new URL(`../tools/${name}.js`, import.meta.url), 'utf8');

function privateClient() {
  const pilot = { id:'bb-s01e01', scenes:[{id:'pilot-breakfast', riffs:[]}] };
  const DATA = { episodes:[{id:pilot.id, status:'template'}], stats:{}, board:{records:{}} };
  const toasts = [];
  const context = vm.createContext({
    AbortSignal, DATA, URLSearchParams,
    app:{querySelectorAll:()=>[], querySelector:()=>null},
    document:{getElementById:()=>null},
    epById:new Map([[pilot.id,pilot]]),
    location:{hash:'#dashboard', origin:'https://room.example'},
    sceneDrafts:new Map(), toast:message=>toasts.push(message),
  });
  vm.runInContext(source('pilot').replace('const ROOM_MODE = "static"','const ROOM_MODE = "private"')+source('private_room'), context);
  return {context, pilot, DATA, toasts, run:command=>vm.runInContext(command, context)};
}

function snapshot(seq, state={}) {
  return {seq, user:{login:'contributor', canContribute:true}, state:{pilotRiffs:[], ...state}};
}

test('private Pilot save refreshes the whole room and verifies the new action against imported history', async () => {
  const {context, run, pilot, DATA, toasts} = privateClient();
  const riff = {id:'riff-live-1', scene:'pilot-breakfast', title:'Breakfast joke', history:[{action:'submit', live:1}]};
  context.initial = snapshot(0, {pilotRiffs:[riff]});
  run('hydratePrivateSnapshot(initial)');
  context.fetch = async (path, {body}) => {
    assert.equal(path, '/api/room/action');
    assert.deepEqual(JSON.parse(body), {action:'pilot.comment', id:riff.id, note:'Keep it', expected_seq:0});
    return Response.json({
      ...snapshot(1, {
        pilotRiffs:[{...riff, history:[...riff.history, {action:'comment', live:1}]}],
        episodeStages:{[pilot.id]:'outlined'}, sessions:[{title:'Breakfast notes'}],
      }),
      changed_id:riff.id,
    });
  };
  await run(`roomRequest({action:'comment',id:'${riff.id}',note:'Keep it'})`);
  assert.equal(run('privateRoom.seq'), 1);
  assert.equal(DATA.episodes[0].status, 'outlined');
  assert.equal(DATA.sessions[0].title, 'Breakfast notes');
  assert.equal(pilot.scenes[0].riffs[0].history.at(-1).action, 'comment');
  assert.deepEqual(toasts, ['Review saved.']);
});

test('an older room snapshot cannot roll back a successfully hydrated save', () => {
  const {context, run, DATA} = privateClient();
  context.newer = snapshot(9, {sessions:[{title:'Latest notes'}]});
  context.older = snapshot(8, {sessions:[{title:'Older notes'}]});
  assert.equal(run('hydratePrivateSnapshot(newer)'), true);
  assert.equal(run('hydratePrivateSnapshot(older)'), false);
  assert.equal(DATA.sessions[0].title, 'Latest notes');
});

test('a timed-out private Pilot request keeps the unsent draft and releases the write lock', async () => {
  const {context, run, toasts} = privateClient();
  context.initial = snapshot(4);
  run(`hydratePrivateSnapshot(initial); sceneDrafts.set('pilot-breakfast', {topic:'Pitch', idea:'Keep the draft'});`);
  context.fetch = async () => { throw new Error('Connection interrupted'); };
  await run(`roomRequest({action:'submit',scene:'pilot-breakfast',title:'Pitch',idea:'Keep the draft',kind:'Dialogue'})`);
  assert.equal(run(`sceneDrafts.get('pilot-breakfast').idea`), 'Keep the draft');
  assert.equal(run('privateRoom.busy || room.busy'), false);
  assert.match(run('room.error'), /Connection interrupted/);
  assert.deepEqual(toasts, []);
});

test('hosted writes freeze editable fields while preserving controls already disabled', () => {
  const context = vm.createContext({
    DATA:{}, hosted:false, hostedURL:'https://room.example/', document:{getElementById:()=>null},
  });
  vm.runInContext(source('community'), context);
  const fields = [{disabled:false},{disabled:true},{disabled:false}];
  context.form = {elements:fields};
  const unlock = vm.runInContext('freezeForm(form)', context);
  assert.deepEqual(fields.map(f=>f.disabled), [true,true,true]);
  unlock();
  assert.deepEqual(fields.map(f=>f.disabled), [false,true,false]);
});
