import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalPair, createBCHost, bcConnect } from '../../src/net/transport.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const waitFor = async (pred, ms = 2000) => {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('waitFor timeout');
    await tick();
  }
};

test('LocalPair delivers messages in order in both directions', async () => {
  const [a, b] = createLocalPair();
  const fromA = [];
  const fromB = [];
  b.onMessage((m) => fromA.push(m));
  a.onMessage((m) => fromB.push(m));

  for (let i = 0; i < 100; i++) {
    a.send({ n: i });
    b.send({ n: -i });
  }
  await tick();

  assert.equal(fromA.length, 100);
  assert.equal(fromB.length, 100);
  fromA.forEach((m, i) => assert.equal(m.n, i));
  fromB.forEach((m, i) => assert.equal(m.n, -i));
});

test('LocalPair exposes the given ids', () => {
  const [a, b] = createLocalPair('x', 'y');
  assert.equal(a.id, 'x');
  assert.equal(b.id, 'y');
  const [c, d] = createLocalPair();
  assert.equal(c.id, 'host-local');
  assert.equal(d.id, 'local');
});

test('LocalPair buffers messages until a listener is attached', async () => {
  const [a, b] = createLocalPair();
  a.send({ early: 1 });
  a.send({ early: 2 });
  await tick();
  const got = [];
  b.onMessage((m) => got.push(m.early));
  assert.deepEqual(got, [1, 2]);
});

test('LocalPair close propagates to the other side and blocks further sends', async () => {
  const [a, b] = createLocalPair();
  let aClosed = 0;
  let bClosed = 0;
  const received = [];
  a.onClose(() => aClosed++);
  b.onClose(() => bClosed++);
  b.onMessage((m) => received.push(m));

  a.send({ before: true });
  a.close();
  await tick();

  assert.equal(aClosed, 1, 'closing side fires onClose');
  assert.equal(bClosed, 1, 'remote side fires onClose');
  assert.deepEqual(received, [{ before: true }], 'messages sent before close still arrive');

  b.send({ late: true });
  a.send({ late: true });
  await tick();
  assert.deepEqual(received, [{ before: true }]);

  a.close();
  await tick();
  assert.equal(aClosed, 1, 'onClose fires only once');
  assert.equal(bClosed, 1, 'onClose fires only once');
});

test('LocalPair closing from the other side also propagates', async () => {
  const [a, b] = createLocalPair();
  let aClosed = 0;
  a.onClose(() => aClosed++);
  b.close();
  await tick();
  assert.equal(aClosed, 1);
});

test('LocalPair structuredClone isolates sender and receiver', async () => {
  const [a, b] = createLocalPair();
  const got = [];
  b.onMessage((m) => got.push(m));

  const payload = { pos: { x: 1, y: 2 }, list: [1, 2, 3] };
  a.send(payload);
  payload.pos.x = 999;
  payload.list.push(4);
  await tick();

  assert.deepEqual(got[0], { pos: { x: 1, y: 2 }, list: [1, 2, 3] });
  assert.notEqual(got[0], payload);

  // receiver mutating what it got must not affect the sender's object
  got[0].pos.y = -5;
  const sent = { k: { v: 1 } };
  const [c, d] = createLocalPair();
  let recv = null;
  d.onMessage((m) => (recv = m));
  c.send(sent);
  await tick();
  recv.k.v = 42;
  assert.equal(sent.k.v, 1);
});

test('BroadcastChannel host and connect round trip', async (t) => {
  if (typeof BroadcastChannel === 'undefined') {
    t.skip('BroadcastChannel not available');
    return;
  }

  const host = createBCHost(`test-${Math.random().toString(36).slice(2)}`);
  const roomId = await host.start();
  assert.equal(typeof roomId, 'string');

  const hostSide = [];
  const hostClosed = [];
  host.onConnection((conn) => {
    hostSide.push(conn);
    conn.onMessage((m) => conn.send({ echo: m, to: conn.id }));
    conn.onClose(() => hostClosed.push(conn.id));
  });

  const client = await bcConnect(roomId);
  assert.equal(hostSide.length, 1);
  assert.ok(client.id);

  const replies = [];
  client.onMessage((m) => replies.push(m));
  client.send({ n: 1 });
  client.send({ n: 2 });
  await waitFor(() => replies.length === 2);

  assert.deepEqual(replies[0].echo, { n: 1 });
  assert.deepEqual(replies[1].echo, { n: 2 });
  assert.equal(replies[0].to, hostSide[0].id);

  // client close propagates to the host-side connection
  client.close();
  await waitFor(() => hostClosed.length === 1);
  assert.equal(hostClosed[0], hostSide[0].id);

  host.close();
});

test('BroadcastChannel host gives each client its own id and routes per client', async (t) => {
  if (typeof BroadcastChannel === 'undefined') {
    t.skip('BroadcastChannel not available');
    return;
  }

  const host = createBCHost(`test-${Math.random().toString(36).slice(2)}`);
  const roomId = await host.start();
  host.onConnection((conn) => {
    conn.onMessage((m) => conn.send({ tag: m.tag, id: conn.id }));
  });

  const c1 = await bcConnect(roomId);
  const c2 = await bcConnect(roomId);
  assert.notEqual(c1.id, c2.id);

  const r1 = [];
  const r2 = [];
  c1.onMessage((m) => r1.push(m));
  c2.onMessage((m) => r2.push(m));
  c1.send({ tag: 'one' });
  c2.send({ tag: 'two' });
  await waitFor(() => r1.length === 1 && r2.length === 1);

  assert.equal(r1[0].tag, 'one');
  assert.equal(r1[0].id, c1.id);
  assert.equal(r2[0].tag, 'two');
  assert.equal(r2[0].id, c2.id);

  c1.close();
  c2.close();
  host.close();
});

test('bcConnect rejects when no host is listening', async (t) => {
  if (typeof BroadcastChannel === 'undefined') {
    t.skip('BroadcastChannel not available');
    return;
  }
  await assert.rejects(
    bcConnect(`nobody-${Math.random().toString(36).slice(2)}`),
    { message: 'No se pudo conectar' },
  );
});
