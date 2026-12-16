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
