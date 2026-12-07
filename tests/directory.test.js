// Run: node --test tests
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};                       // net.js attaches window.NET on load
const { handleDirectoryMessage, getLobbies } = require('../net.js');

const conn = id => ({ peer: id, open: false, send() {} });
const lobby = id => ({ id, name: 'L-' + id, hostName: 'H', playerCount: 1 });

test('a peer can register its own lobby', () => {
  handleDirectoryMessage({ type: 'register', lobby: lobby('A') }, conn('A'));
  assert.ok(getLobbies().has('A'));
});

test('a peer cannot register a lobby under another id', () => {
  handleDirectoryMessage({ type: 'register', lobby: lobby('X') }, conn('B'));
  assert.ok(!getLobbies().has('X'));
});

test('a peer cannot unregister or update someone else\'s lobby', () => {
  handleDirectoryMessage({ type: 'unregister', id: 'A' }, conn('B'));
  assert.ok(getLobbies().has('A'));
  handleDirectoryMessage({ type: 'update', id: 'A', playerCount: 5 }, conn('B'));
  assert.equal(getLobbies().get('A').playerCount, 1);
});

test('owner can update (clamped to 1..8) and unregister', () => {
  handleDirectoryMessage({ type: 'update', id: 'A', playerCount: 99 }, conn('A'));
  assert.equal(getLobbies().get('A').playerCount, 8);
  handleDirectoryMessage({ type: 'unregister', id: 'A' }, conn('A'));
  assert.ok(!getLobbies().has('A'));
});

test('long names are trimmed and extra fields dropped', () => {
  const l = { ...lobby('C'), name: 'n'.repeat(500), junk: { big: 1 } };
  handleDirectoryMessage({ type: 'register', lobby: l }, conn('C'));
  const stored = getLobbies().get('C');
  assert.equal(stored.name.length, 40);
  assert.equal(stored.junk, undefined);
});

test('garbage messages do not throw', () => {
  for (const m of [null, undefined, 5, 'x', {}, { type: 'register' }, { type: 'register', lobby: null }]) {
    assert.doesNotThrow(() => handleDirectoryMessage(m, conn('D')));
  }
});
