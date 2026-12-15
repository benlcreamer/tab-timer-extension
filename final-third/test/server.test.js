import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { createServer } from '../server/index.js';

function listen() {
  const s = createServer();
  return new Promise((resolve) => s.server.listen(0, '127.0.0.1', () => resolve({ ...s, port: s.server.address().port })));
}

function get(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// A small client that queues messages so tests can await the next one of a given type.
function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const queue = [];
  const waiters = [];
  ws.on('message', (data) => {
    const m = JSON.parse(data);
    const i = waiters.findIndex((w) => w.t === m.t);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else queue.push(m);
  });
  const next = (t, ms = 3000) => {
    const i = queue.findIndex((m) => m.t === t);
    if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { t, resolve };
      waiters.push(w);
      setTimeout(() => { const j = waiters.indexOf(w); if (j >= 0) { waiters.splice(j, 1); reject(new Error(`timeout waiting for ${t}`)); } }, ms);
    });
  };
  const open = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  return { ws, next, open, send: (o) => ws.send(JSON.stringify(o)), drain: () => { queue.length = 0; } };
}

test('static files are served and path traversal is refused', async () => {
  const s = await listen();
  try {
    assert.match((await get(s.port, '/healthz')).body, /^ok/);
    const home = await get(s.port, '/');
    assert.equal(home.status, 200);
    assert.match(home.type, /text\/html/);
    const mod = await get(s.port, '/shared/sim/match.js');
    assert.equal(mod.status, 200);
    assert.match(mod.type, /javascript/);
    assert.equal((await get(s.port, '/shared/../server/index.js')).status, 404);
    assert.equal((await get(s.port, '/%2e%2e/package.json')).status, 404);
  } finally {
    s.server.close();
  }
});

test('two players join by room link, start a match and drive it with inputs', async () => {
  const s = await listen();
  const clients = [];
  try {
    const a = client(s.port); clients.push(a);
    await a.open;
    a.send({ t: 'hello' });
    const ja = await a.next('joined');
    assert.equal(ja.seat, 0);
    assert.match(ja.room, /^[A-Z0-9]{4,}$/);

    const b = client(s.port); clients.push(b);
    await b.open;
    b.send({ t: 'hello', room: ja.room.toLowerCase() });
    const jb = await b.next('joined');
    assert.equal(jb.seat, 1);
    assert.equal(jb.room, ja.room);

    const c = client(s.port); clients.push(c);
    await c.open;
    c.send({ t: 'hello', room: ja.room });
    assert.equal((await c.next('error')).code, 'room-full');

    const d = client(s.port); clients.push(d);
    await d.open;
    d.send({ t: 'hello', room: 'NOPE00' });
    assert.equal((await d.next('error')).code, 'no-room');

    b.send({ t: 'team', id: 'mfu' });
    a.send({ t: 'ready', v: true });
    b.send({ t: 'ready', v: true });
    const sa = await a.next('start');
    const sb = await b.next('start');
    assert.equal(sa.seat, 0);
    assert.equal(sb.seat, 1);
    assert.equal(sa.setup.teams[1].id, 'mfu');

    const first = await a.next('s');
    assert.ok(Number.isInteger(first.k));
    // Junk input must be clamped, not crash the room.
    a.send({ t: 'in', i: [99, -99, 0xffff], e: [[42, 0], 'x', [0, 7], [2, 1, 50]] });
    b.send({ t: 'in', i: ['a', null, -1] });
    a.drain();
    await new Promise((r) => setTimeout(r, 400));
    const later = await a.next('s');
    assert.ok(later.k > first.k, 'server keeps stepping the match');
    assert.equal(s.rooms.get(ja.room).state, 'playing');

    // Seat B drops and comes back with its token: same seat, match resumes.
    b.ws.close();
    assert.equal((await a.next('peer')).state, 'left');
    const b2 = client(s.port); clients.push(b2);
    await b2.open;
    b2.send({ t: 'hello', room: ja.room, token: jb.token });
    const jb2 = await b2.next('joined');
    assert.equal(jb2.seat, 1);
    const resumed = await b2.next('start');
    assert.equal(resumed.resumed, true);
    assert.equal((await a.next('peer')).state, 'back');
  } finally {
    for (const c of clients) c.ws.terminate();
    s.wss.close();
    s.server.close();
  }
});
