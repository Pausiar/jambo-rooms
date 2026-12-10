import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../src/config.js';
import { hash32, rand01, mulberry32 } from '../../src/util/rng.js';
import { MSG, EV, r2, validateClientMsg, buildInput } from '../../src/net/protocol.js';

test('config exposes core constants', () => {
  assert.equal(CFG.CELL, 2);
  assert.equal(CFG.WALL_H, 3);
  assert.equal(CFG.MAX_PLAYERS, 8);
  assert.equal(CFG.SFX.length, 11);
});

test('rand01 is deterministic, in [0,1), and depends on its inputs', () => {
  const a = rand01(42, 1, 2, 3);
  assert.equal(a, rand01(42, 1, 2, 3));
  assert.notEqual(a, rand01(43, 1, 2, 3));
  for (let i = 0; i < 1000; i++) {
    const v = rand01(7, i, -i, 5);
    assert.ok(v >= 0 && v < 1, `out of range: ${v}`);
  }
  assert.equal(rand01(9, 1, 1, 1), hash32(9, 1, 1, 1) / 2 ** 32);
});

test('mulberry32 is deterministic for a seed', () => {
  const r1 = mulberry32(123);
  const r2_ = mulberry32(123);
  for (let i = 0; i < 20; i++) assert.equal(r1(), r2_());
});

test('r2 rounds to 2 decimals', () => {
  assert.equal(r2(1.23456), 1.23);
  assert.equal(r2(-1.23456), -1.23);
  assert.equal(r2(2), 2);
});

test('validateClientMsg accepts well-formed messages', () => {
  assert.equal(validateClientMsg({ t: MSG.HELLO, name: 'A', v: 1 }), true);
  assert.equal(validateClientMsg(buildInput({ seq: 1, x: 0.5, z: 0, yaw: 0, pitch: 0, run: true })), true);
  assert.equal(validateClientMsg({ t: MSG.INTERACT, target: 'cb_1_2' }), true);
  assert.equal(validateClientMsg({ t: MSG.THROW, o: { x: 0, y: 1, z: 0 }, d: { x: 0, y: 0, z: -1 } }), true);
  assert.equal(validateClientMsg({ t: MSG.START }), true);
  assert.equal(validateClientMsg({ t: MSG.RESTART }), true);
  assert.equal(validateClientMsg({ t: MSG.PING, c: 1000 }), true);
});

test('validateClientMsg rejects unknown and malformed messages', () => {
  assert.equal(validateClientMsg(null), false);
  assert.equal(validateClientMsg('hello'), false);
  assert.equal(validateClientMsg({ t: 'nope' }), false);
  assert.equal(validateClientMsg({ t: MSG.WELCOME }), false, 'host->client types are not client messages');
  assert.equal(validateClientMsg({ t: MSG.HELLO, name: 5, v: 1 }), false);
  assert.equal(validateClientMsg({ t: MSG.INPUT, seq: 1, x: NaN, z: 0, yaw: 0, pitch: 0, run: 0 }), false);
  assert.equal(validateClientMsg({ t: MSG.INPUT, seq: 1, x: 0, z: 0, yaw: 0, pitch: 0, run: 2 }), false);
  assert.equal(validateClientMsg({ t: MSG.INTERACT, target: '' }), false);
  assert.equal(validateClientMsg({ t: MSG.THROW, o: { x: 0, y: 1 }, d: { x: 0, y: 0, z: -1 } }), false);
  assert.equal(validateClientMsg({ t: MSG.PING }), false);
});

test('EV names are the plan strings', () => {
  assert.equal(EV.PLAYER_JOINED, 'playerJoined');
  assert.equal(EV.IMPULSE, 'impulse');
});
