const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('tools/room.template.html', 'utf8');
const formatter = html.match(/function synthesizeRawSession[\s\S]*?\n}/)[0];
const organize = Function('return ' + formatter)();

test('preserve angle-bracket chat names and episode references', () => {
  const result = organize('<Ged> hello S01E01');
  assert.deepEqual(result.writers, ['Ged']);
  assert.equal(result.episodes, 'S01E01');
  assert.equal(result.body, '- <Ged> hello S01E01');
});

test('normalize one-digit episode references without suggesting nonexistent episodes', () => {
  assert.equal(organize('S1E1, s01e01, S2E13, S1E8, S00E01, S06E01').episodes, 'S01E01, S02E13');
});

test('session Markdown quotes metadata and deduplicates episode codes', () => {
  const make = Function('todayISO', 'return ' + html.match(/function buildSessionMarkdown[\s\S]*?\n}/)[0])(() => '2026-12-17');
  const text = make('Ada: "Ace", Ged', 'A "quoted" riff: C:\\notes', 'S01E01 S01E01', '- notes');
  assert.ok(text.includes('title: ' + JSON.stringify('A "quoted" riff: C:\\notes')));
  assert.ok(text.includes('  - ' + JSON.stringify('Ada: "Ace"')));
  assert.equal((text.match(/^  - S01E01$/gm) || []).length, 1);
  assert.ok(make(' , ', '', '', '').includes('  - "Anonymous Writer"'));
});

test('quick riff close/reopen and scene prefill preserve the unsent draft', () => {
  const fields = Object.fromEntries(['qr-topic','qr-episodes','qr-body','qr-save-room'].map(id => [id, {value:''}]));
  const dialog = {open:false, showModal(){this.open=true;}};
  const warnings = [];
  const functions = ['hasQuickDraft','resetQuickDraft','openQuickModal'].map(name => html.match(new RegExp('function '+name+'[\\s\\S]*?\\n}'))[0]).join('\n');
  const api = Function('document','modal','toast','canWriteRoom',functions+'\nreturn {openQuickModal,resetQuickDraft}')(
    {getElementById:id=>fields[id]},dialog,msg=>warnings.push(msg),()=>true
  );
  api.openQuickModal({topic:'Original', body:'My unsaved text'});
  dialog.open = false;
  api.openQuickModal({topic:'Different'});
  assert.equal(fields['qr-topic'].value,'Original');
  assert.equal(fields['qr-body'].value,'My unsaved text');
  assert.equal(warnings.length,1);
  api.resetQuickDraft();
  api.openQuickModal({topic:'Different'});
  assert.equal(fields['qr-topic'].value,'Different');
});

test('copy reports success only when the clipboard write resolves', async () => {
  const fn = html.match(/async function copyMarkdown[\s\S]*?\n}/)[0];
  const messages = [];
  const make = nav => Function('navigator','toast','return '+fn)(nav,m=>messages.push(m));
  await make({})('draft','Done');
  await make({clipboard:{writeText:async()=>{throw Error('blocked')}}})('draft','Done');
  await make({clipboard:{writeText:async()=>{}}})('draft','Done');
  assert.deepEqual(messages,['Unable to copy. Use Download .md to keep your draft.','Unable to copy. Use Download .md to keep your draft.','Done']);
});
