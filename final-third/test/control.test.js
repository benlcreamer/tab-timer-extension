// Behaviour a human player relies on: passing without a gauge, receivers locked onto passes,
// defensive auto-switching, and a goalkeeper that plays without input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../shared/sim/match.js';
import { PHASE, BTN, PITCH } from '../shared/constants.js';
import * as act from '../shared/sim/actions.js';

const N = { mx: 0, my: 0, held: 0, ev: [] };

// A match in open play with everyone parked out of the way unless placed.
function scene(humans, seed = 21) {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 10, difficulty: 1, humans, seed });
  m.phase = PHASE.PLAY;
  m.restart = null;
  for (const p of m.players) {
    const T = m.teams[p.team];
    p.x = p.role === 'GK' ? -T.dir * (PITCH.HL - 1) : -T.dir * 40;
    p.y = p.role === 'GK' ? 0 : (p.idx - 5) * 5;
    p.vx = 0; p.vy = 0; p.state = 'normal';
  }
  return m;
}

function give(m, p) {
  const b = m.ball;
  Object.assign(b, { x: p.x + Math.cos(p.face) * 0.4, y: p.y + Math.sin(p.face) * 0.4, z: 0, vx: 0, vy: 0, vz: 0 });
  m.possess(p);
}

test('short pass ignores how long ✕ was held', () => {
  const run = (power) => {
    const m = scene([true, false]);
    const T = m.teams[0];
    const passer = m.players[T.players[6]], mate = m.players[T.players[8]];
    passer.x = 0; passer.y = 0; passer.face = Math.atan2(0, T.dir);
    mate.x = T.dir * 14; mate.y = 3;
    give(m, passer);
    act.startKick(m, passer, 'pass', power, T.dir, 0);
    for (let i = 0; i < 30 && m.ball.owner === passer.id; i++) m.step([N, N]);
    return { receiver: m.ball.receiver, v: Math.hypot(m.ball.vx, m.ball.vy) };
  };
  const soft = run(0), full = run(1);
  assert.equal(soft.receiver, full.receiver);
  assert.ok(soft.receiver >= 0);
  assert.ok(Math.abs(soft.v - full.v) < 1e-6, `pass pace changed with power: ${soft.v} vs ${full.v}`);
});

test('the receiver comes to the pass even with the stick held the other way', () => {
  const m = scene([true, false]);
  const T = m.teams[0];
  const passer = m.players[T.players[6]], mate = m.players[T.players[8]];
  passer.x = -T.dir * 5; passer.y = 0; passer.face = Math.atan2(0, T.dir);
  mate.x = T.dir * 10; mate.y = 6;
  give(m, passer);
  T.cursor = passer.id;
  const ax = mate.x - passer.x, ay = mate.y - passer.y, al = Math.hypot(ax, ay);
  const toward = { mx: ax / al, my: ay / al };
  m.step([{ ...toward, held: 1, ev: [[BTN.PASS, 0]] }, N]);
  m.step([{ ...toward, held: 0, ev: [[BTN.PASS, 1, 0]] }, N]);
  let lockedCursor = false;
  // Now sprint away from the incoming ball (the way the pass is travelling).
  const away = { mx: toward.mx, my: toward.my, held: 1 << BTN.SPRINT, ev: [] };
  for (let i = 0; i < 240 && m.ball.owner !== mate.id; i++) {
    m.step([away, N]);
    if (m.ball.owner < 0 && T.cursor === mate.id) lockedCursor = true;
  }
  assert.ok(lockedCursor, 'cursor moves to the receiver while the pass travels');
  assert.equal(m.ball.owner, mate.id, 'the pass reaches the receiver');
});

test('defending, the cursor follows the nearest defender unless switched by hand', () => {
  const m = scene([false, true]);
  const A = m.teams[0], D = m.teams[1];
  const carrier = m.players[A.players[9]];
  carrier.x = 0; carrier.y = 0; carrier.face = Math.atan2(0, A.dir);
  give(m, carrier);
  const near = m.players[D.players[4]], far = m.players[D.players[7]];
  near.x = A.dir * 4; near.y = 1;
  far.x = A.dir * 30; far.y = 20;
  // Manual choice holds while the carrier keeps the ball...
  D.cursor = far.id; D.switchCd = 0; D.manualSeq = m.touchSeq;
  m.autoCursor(1);
  assert.equal(D.cursor, far.id);
  // ...auto mode moves to the defender who can engage.
  D.manualSeq = -1;
  m.autoCursor(1);
  assert.equal(D.cursor, near.id);
});

test('an opponent pass switches control to the defender who can reach it', () => {
  const m = scene([false, true]);
  const A = m.teams[0], D = m.teams[1];
  const passer = m.players[A.players[6]], target = m.players[A.players[9]];
  passer.x = 0; passer.y = -10; target.x = A.dir * 20; target.y = 10;
  give(m, passer);
  const marker = m.players[D.players[3]], far = m.players[D.players[8]];
  marker.x = A.dir * 21.5; marker.y = 11;
  far.x = -A.dir * 30; far.y = -25;
  D.cursor = far.id; D.manualSeq = m.touchSeq; D.switchCd = 1; // even a fresh manual choice gives way
  const dx = target.x - passer.x, dy = target.y - passer.y, d = Math.hypot(dx, dy);
  m.kickBall(passer, (dx / d) * 18, (dy / d) * 18, 0, { receiver: target.id, kind: 'pass', eta: 1.6 });
  m.step([N, N]);
  assert.equal(D.cursor, marker.id);
});

test('an opponent shot switches control to the defender in the line of it', () => {
  const m = scene([false, true]);
  const A = m.teams[0], D = m.teams[1];
  const shooter = m.players[A.players[9]];
  const gx = A.dir * PITCH.HL;
  shooter.x = gx - A.dir * 22; shooter.y = 4;
  give(m, shooter);
  const blocker = m.players[D.players[2]], far = m.players[D.players[9]];
  blocker.x = gx - A.dir * 12; blocker.y = 2;
  far.x = 0; far.y = -25;
  D.cursor = far.id; D.switchCd = 1;
  m.kickBall(shooter, A.dir * 24, -1.5, 1, { receiver: -1, kind: 'shot' });
  m.step([N, N]);
  assert.equal(D.cursor, blocker.id);
});

test('a human side\'s keeper tries to save without any input', () => {
  const m = scene([false, true]);
  const A = m.teams[0], D = m.teams[1];
  const gk = m.players[D.keeper];
  const gx = A.dir * PITCH.HL;
  const shooter = m.players[A.players[9]];
  shooter.x = gx - A.dir * 18; shooter.y = 0;
  Object.assign(m.ball, { x: shooter.x, y: 0, z: 0.11, owner: -1 });
  m.kickBall(shooter, A.dir * 16, 1.6, 2.2, { receiver: -1, kind: 'shot' });
  let reacted = false;
  for (let i = 0; i < 120 && m.phase === PHASE.PLAY; i++) {
    m.step([N, N]);
    if (gk.savePlan || gk.state === 'dive' || m.ball.owner === gk.id) reacted = true;
  }
  assert.ok(reacted, 'keeper planned a save');
});

test('a human side\'s keeper comes off his line when a striker is through', () => {
  const m = scene([true, true]);
  const A = m.teams[0], D = m.teams[1];
  const gk = m.players[D.keeper];
  const gx = A.dir * PITCH.HL;
  const striker = m.players[A.players[9]];
  striker.x = gx - A.dir * 16; striker.y = 2; striker.face = Math.atan2(0, A.dir);
  for (const id of D.players) if (id !== D.keeper) m.players[id].x = -A.dir * 20; // defence caught upfield
  give(m, striker);
  for (let i = 0; i < 90; i++) m.step([N, N]);
  assert.ok(Math.abs(gk.x - gx) > 4, `keeper only ${Math.abs(gk.x - gx).toFixed(1)}m off his line`);
});

test('a human side\'s keeper releases the ball himself if nothing is pressed', () => {
  const m = scene([false, true]);
  const D = m.teams[1];
  const gk = m.players[D.keeper];
  Object.assign(m.ball, { x: gk.x, y: gk.y, z: 1 });
  m.possess(gk, false, true);
  assert.equal(m.ball.owner, gk.id);
  for (let i = 0; i < 60 * 4 && m.ball.owner === gk.id; i++) m.step([N, N]);
  assert.notEqual(m.ball.owner, gk.id);
});
