import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeChat, validateClientMsg, buildChat, MSG, EV } from '../../src/net/protocol.js';
import { CFG } from '../../src/config.js';

test('sanitizeChat trims and collapses whitespace', () => {
  assert.equal(sanitizeChat('  hola \t\n  que   tal  '), 'hola que tal');
});

test('sanitizeChat replaces control and bidi/zero-width chars with spaces', () => {
  assert.equal(sanitizeChat('a\u0000b\u0007c\u007fd'), 'a b c d');
  assert.equal(sanitizeChat('x​y‮z'), 'x y z');
});

test('sanitizeChat cuts to MAX_LEN (120) code points', () => {
  const out = sanitizeChat('a'.repeat(200));
  assert.equal(out.length, CFG.CHAT.MAX_LEN);
  assert.equal(out.length, 120);
});

test('sanitizeChat does not split emoji (surrogate pairs)', () => {
  const out = sanitizeChat('😀'.repeat(200));
  assert.equal(Array.from(out).length, 120);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out), 'no lone high surrogate');
  assert.ok(!/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out), 'no lone low surrogate');
});

test('sanitizeChat keeps HTML verbatim (rendering uses textContent)', () => {
  assert.equal(sanitizeChat('<b>x</b>'), '<b>x</b>');
});

test('sanitizeChat returns empty string for empty or non-string input', () => {
  assert.equal(sanitizeChat('   '), '');
  assert.equal(sanitizeChat(null), '');
  assert.equal(sanitizeChat(undefined), '');
  assert.equal(sanitizeChat(42), '42');
});

test('buildChat sanitizes the text into a chat message', () => {
  assert.deepEqual(buildChat('  hi  '), { t: MSG.CHAT, text: 'hi' });
});

test('validateClientMsg accepts chat with a string of up to 1000 chars', () => {
  assert.equal(validateClientMsg({ t: MSG.CHAT, text: 'hola' }), true);
  assert.equal(validateClientMsg({ t: MSG.CHAT, text: 'a'.repeat(1000) }), true);
});

test('validateClientMsg rejects chat with a non-string or more than 1000 chars', () => {
  assert.equal(validateClientMsg({ t: MSG.CHAT, text: 42 }), false);
  assert.equal(validateClientMsg({ t: MSG.CHAT }), false);
  assert.equal(validateClientMsg({ t: MSG.CHAT, text: 'a'.repeat(1001) }), false);
});

test('new event names are exported', () => {
  assert.equal(EV.CHAT, 'chat');
  assert.equal(EV.ENT_DEATH, 'entDeath');
  assert.equal(EV.PIECE_COLLECTED, 'pieceCollected');
  assert.equal(EV.WIN, 'win');
  assert.equal(EV.NUTELLA_HIT, 'nutellaHit');
  assert.equal(EV.SHOT, 'shot');
  assert.equal(EV.BOND_SPAWNED, 'bondSpawned');
});
