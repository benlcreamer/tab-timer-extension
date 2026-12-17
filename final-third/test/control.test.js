// Behaviour a human player relies on: passing without a gauge (tap = nearest, hold = further),
// receivers locked onto passes, through balls led by power, defensive auto-switching, pressing
// and tackling, the cross lock, bouncing-ball control, the defensive line, goal-kick shape, and
// a goalkeeper that plays without input.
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

test('pass pace does not depend on how long ✕ was held', () => {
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

test('defending, the cursor stays on the man you chose while the carrier dribbles', () => {
  const m = scene([false, true]);
  const A = m.teams[0], D = m.teams[1];
  const carrier = m.players[A.players[9]];
  carrier.x = 0; carrier.y = 0; carrier.face = Math.atan2(0, A.dir);
  give(m, carrier);
  const near = m.players[D.players[4]], far = m.players[D.players[7]];
  near.x = A.dir * 4; near.y = 1;
  far.x = A.dir * 30; far.y = 20;
  D.cursor = far.id; D.switchCd = 0;
  for (let i = 0; i < 90; i++) { carrier.decT = 99; m.step([N, N]); }
  assert.equal(D.cursor, far.id, 'no automatic switch while he dribbles');
  // L1 switches by hand.
  m.step([N, { mx: 0, my: 0, held: 0, ev: [[BTN.SWITCH, 0]] }]);
  assert.notEqual(D.cursor, far.id);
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

test('an opponent shot does not switch control', () => {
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
  assert.equal(D.cursor, far.id);
});

test('winning the ball while holding ✕ to press does not pass it away; a new press does', () => {
  const m = scene([true, false]);
  const D = m.teams[0], A = m.teams[1];
  const c = m.players[A.players[9]], d = m.players[D.players[3]];
  c.x = 0; c.y = 0; c.face = Math.atan2(0, A.dir);
  d.x = A.dir * 6; d.y = 0;
  const mate = m.players[D.players[8]]; mate.x = -A.dir * 10; mate.y = 4;
  Object.assign(m.ball, { x: A.dir * 0.4, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  m.possess(c);
  D.cursor = d.id;
  m.step([{ mx: 0, my: 0, held: 1 << BTN.PASS, ev: [[BTN.PASS, 0]] }, N]);
  let won = false;
  for (let i = 0; i < 300 && !won; i++) {
    c.decT = 99;
    const cur = m.players[D.cursor];
    const dx = m.ball.x - cur.x, dy = m.ball.y - cur.y, dl = Math.hypot(dx, dy) || 1;
    m.step([{ mx: dx / dl, my: dy / dl, held: 1 << BTN.PASS, ev: [] }, N]);
    won = m.ball.owner >= 0 && m.players[m.ball.owner].team === 0;
  }
  assert.ok(won, 'won the ball');
  const keeper = m.ball.owner;
  m.step([N_REL(), N]);
  for (let i = 0; i < 20; i++) m.step([N, N]);
  assert.equal(m.ball.owner, keeper, 'still his ball after letting go of ✕');
  m.step([{ mx: 0, my: 0, held: 1 << BTN.PASS, ev: [[BTN.PASS, 0]] }, N]);
  m.step([{ mx: 0, my: 0, held: 0, ev: [[BTN.PASS, 1, 0.1]] }, N]);
  for (let i = 0; i < 30 && m.ball.owner === keeper; i++) m.step([N, N]);
  assert.notEqual(m.ball.owner, keeper, 'a fresh press passes');
  function N_REL() { return { mx: 0, my: 0, held: 0, ev: [[BTN.PASS, 1, 0.9]] }; }
});

test('the player you control locks on to a loose ball and brings it down', () => {
  let mine = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0];
    const me = m.players[T.players[6]];
    me.x = 0; me.y = 0; T.cursor = me.id;
    const ang = seed * 1.1, dist = 6 + (seed % 5);
    const dirA = ang + Math.PI + ((seed % 3) - 1) * 0.5;
    Object.assign(m.ball, { owner: -1, x: Math.cos(ang) * dist, y: Math.sin(ang) * dist, z: (seed % 4) * 0.5, vx: Math.cos(dirA) * 5, vy: Math.sin(dirA) * 5, vz: 2, lastTeam: 1, lastTouch: m.teams[1].players[5], receiver: -1 });
    const rv = m.players[m.teams[1].players[7]];
    rv.x = m.ball.x + Math.cos(ang) * 8; rv.y = m.ball.y + Math.sin(ang) * 8;
    const stick = { mx: Math.cos(ang), my: Math.sin(ang), held: 0, ev: [] }; // pointed once, not steered
    for (let i = 0; i < 300 && m.ball.owner < 0 && m.phase === PHASE.PLAY; i++) m.step([stick, N]);
    if (m.ball.owner === me.id) mine++;
  }
  assert.ok(mine >= 17, `won ${mine}/20`);
});

test('ground passes and through balls are played with pace', () => {
  const run = (type, d) => {
    const m = scene([true, false]);
    const T = m.teams[0];
    const me = m.players[T.players[6]], mate = m.players[T.players[8]];
    me.x = 0; me.y = 0; me.face = Math.atan2(0, T.dir);
    mate.x = T.dir * d; mate.y = 0;
    give(m, me);
    act.startKick(m, me, type, 0.3, T.dir, 0, { mate: mate.id });
    for (let i = 0; i < 30 && m.ball.owner === me.id; i++) m.step([N, N]);
    return Math.hypot(m.ball.vx, m.ball.vy);
  };
  assert.ok(run('pass', 6) > 12, 'a 6 m pass leaves the foot at over 12 m/s');
  assert.ok(run('pass', 15) > 17);
  assert.ok(run('through', 12) > 13);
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

test('tapping ✕ picks the nearest mate in that direction, holding picks one further on', () => {
  const run = (holdSec) => {
    const m = scene([true, false]);
    const T = m.teams[0];
    const passer = m.players[T.players[6]], near = m.players[T.players[7]], far = m.players[T.players[9]];
    passer.x = 0; passer.y = 0; passer.face = Math.atan2(0, T.dir);
    near.x = T.dir * 8; near.y = 1.5;
    far.x = T.dir * 22; far.y = -2;
    give(m, passer);
    act.startKick(m, passer, 'pass', holdSec / 0.85, T.dir, 0);
    for (let i = 0; i < 30 && m.ball.owner === passer.id; i++) m.step([N, N]);
    return m.ball.receiver === near.id ? 'near' : m.ball.receiver === far.id ? 'far' : 'other';
  };
  assert.equal(run(0.05), 'near');
  assert.equal(run(0.5), 'far');
  assert.equal(act.passRank(0.05), 0);
  assert.ok(act.passRank(0.3) > act.passRank(0.05));
});

test('a through ball is played further ahead of the runner the more power it has', () => {
  const run = (power) => {
    const m = scene([true, false]);
    const T = m.teams[0];
    const me = m.players[T.players[6]], st = m.players[T.players[9]];
    me.x = 0; me.y = 0; me.face = Math.atan2(0, T.dir);
    st.x = T.dir * 14; st.y = 3;
    give(m, me);
    T.cursor = me.id;
    act.startKick(m, me, 'through', power, T.dir, 0);
    for (let i = 0; i < 40 && m.ball.owner === me.id; i++) m.step([N, N]);
    assert.equal(m.ball.receiver, st.id);
    for (let i = 0; i < 300 && m.ball.owner < 0; i++) m.step([N, N]);
    assert.equal(m.ball.owner, st.id, 'the runner collects it');
    return (st.x - T.dir * 14) * T.dir;
  };
  const soft = run(0), mid = run(0.5);
  assert.ok(soft > 0, `taken goal-side of where he was (${soft.toFixed(1)} m)`);
  assert.ok(mid > soft + 4, `more power, further ahead: ${soft.toFixed(1)} m vs ${mid.toFixed(1)} m`);
});

test('holding ✕ against a dribbler closes him down and wins the ball without a foul', () => {
  let won = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = scene([true, false], seed);
    const D = m.teams[0], A = m.teams[1];
    const c = m.players[A.players[9]], d = m.players[D.players[3]];
    c.x = 0; c.y = 0; c.face = Math.atan2(0, A.dir);
    d.x = A.dir * 9; d.y = 2;
    Object.assign(m.ball, { x: A.dir * 0.4, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    m.possess(c);
    D.cursor = d.id;
    for (let i = 0; i < 60 * 5; i++) {
      c.decT = 99; // keep him dribbling rather than passing
      const cur = m.players[D.cursor];
      const dx = m.ball.x - cur.x, dy = m.ball.y - cur.y, dl = Math.hypot(dx, dy) || 1;
      m.step([{ mx: dx / dl, my: dy / dl, held: 1 << BTN.PASS, ev: [] }, N]);
      if (m.phase !== PHASE.PLAY) break;
      const b = m.ball;
      if ((b.owner >= 0 && m.players[b.owner].team === 0) || (b.owner < 0 && b.lastTeam === 0)) { won++; break; }
    }
  }
  assert.ok(won >= 8, `won the ball in ${won}/10`);
});

test('a loose bouncing ball is brought down by the player you control, not headed away', () => {
  let kept = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0];
    const me = m.players[T.players[6]];
    me.x = 0; me.y = 0; T.cursor = me.id;
    const ang = seed * 0.9, dist = 5 + (seed % 4);
    Object.assign(m.ball, { owner: -1, x: Math.cos(ang) * dist, y: Math.sin(ang) * dist, z: 1.2, vx: -Math.cos(ang) * 5, vy: -Math.sin(ang) * 5, vz: 4, lastTeam: 1, lastTouch: m.teams[1].players[5], receiver: -1 });
    for (let i = 0; i < 240; i++) {
      const b = m.ball;
      const tx = b.x + b.vx * 0.3 - me.x, ty = b.y + b.vy * 0.3 - me.y, tl = Math.hypot(tx, ty);
      m.step([tl > 0.5 ? { mx: tx / tl, my: ty / tl, held: 0, ev: [] } : N, N]);
      if (m.ball.owner >= 0 || m.phase !== PHASE.PLAY) break;
    }
    if (m.ball.owner === me.id) kept++;
  }
  assert.ok(kept >= 10, `controlled ${kept}/12`);
});

test('an opposition cross locks your defender onto where it comes down', () => {
  let first = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = scene([false, true], seed);
    const A = m.teams[0], D = m.teams[1], dir = A.dir, HL = PITCH.HL;
    const P = (T, i) => m.players[T.players[i]];
    m.players[D.keeper].x = dir * (HL - 0.8);
    const wing = P(A, 7), st = P(A, 9);
    wing.x = dir * (HL - 10); wing.y = 28; wing.face = Math.atan2(-1, 0);
    st.x = dir * (HL - 9); st.y = 1;
    const cb = P(D, 2), dm = P(D, 6);
    cb.x = dir * (HL - 7); cb.y = 4;
    dm.x = dir * (HL - 25); dm.y = -10;
    Object.assign(m.ball, { x: wing.x, y: wing.y - 0.4, z: 0, vx: 0, vy: 0, vz: 0 });
    m.possess(wing);
    D.cursor = dm.id;
    act.startKick(m, wing, 'lob', 0.25, 0, 0); // near post, where the centre-back is
    for (let i = 0; i < 40 && m.ball.owner === wing.id; i++) m.step([N, N]);
    m.step([N, N]);
    assert.ok(m.crossFlight, 'the cross is in the air');
    assert.equal(D.cursor, cb.id, 'control switches to the centre-back');
    assert.equal(m.crossFlight.lock, cb.id);
    const seq = m.touchSeq;
    for (let i = 0; i < 180 && m.touchSeq === seq && m.ball.owner < 0; i++) m.step([N, N]);
    const who = m.players[m.ball.owner >= 0 ? m.ball.owner : m.ball.lastTouch];
    if (who.team === 1) first++;
  }
  // Locked on and contesting every one, but this is an even aerial matchup (centre-back 89 aerial /
  // 84 strength v striker 89 / 90), so the challenges are shared.
  assert.ok(first >= 4, `the defending side wins it ${first}/10`);
});

test('the back line holds a sensible height and nobody waits in the box at a goal kick', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 4, difficulty: 1, humans: [false, false], seed: 3 });
  let sum = 0, n = 0;
  for (let i = 0; i < 60 * 60 * 4 && m.phase !== PHASE.FULLTIME; i++) {
    m.step([N, N]);
    if (m.phase !== PHASE.PLAY || i % 30) continue;
    for (const T of m.teams) {
      if (m.possTeam === T.index) continue;
      const own = -T.dir * PITCH.HL;
      const ballD = Math.abs(m.ball.x - own);
      if (ballD < 40 || ballD > 55) continue;
      const defs = T.players.map((id) => m.players[id]).filter((p) => p.role === 'DEF');
      sum += defs.reduce((s, p) => s + Math.abs(p.x - own), 0) / defs.length; n++;
    }
  }
  assert.ok(n > 5);
  assert.ok(sum / n > 25, `back line ${(sum / n).toFixed(1)} m from goal with the ball near halfway`);

  const g = scene([false, false]);
  const T = g.teams[0];
  g.deadBall({ type: 'goalkick', team: 0, side: -T.dir, y: 0 });
  g.setupRestart(g.pendingRestart);
  const own = -T.dir * PITCH.HL;
  const inBox = T.players.map((id) => g.players[id])
    .filter((p) => p.role !== 'GK' && Math.abs(p.x - own) < PITCH.BOX_D && Math.abs(p.y) < PITCH.BOX_HW);
  assert.equal(inBox.length, 0, `in the box: ${inBox.map((p) => p.pos).join(' ')}`);
});

test('the shot cone: the stick aims the shot while □ is held, without turning the runner', () => {
  const HL = PITCH.HL, GH = 3.66;
  // From the penalty spot: straight = middle, 45 degrees either way = just inside a post.
  assert.ok(Math.abs(act.shotAimY(1, HL - 11, 0, 1, 0, 0)) < 0.01);
  const up = act.shotAimY(1, HL - 11, 0, 0.7, 0.7, 0), down = act.shotAimY(1, HL - 11, 0, 0.7, -0.7, 0);
  assert.ok(up > GH - 1 && up < GH, `up: ${up}`);
  assert.ok(down < -(GH - 1) && down > -GH, `down: ${down}`);
  // Never outside the posts, from anywhere.
  for (const [x, y] of [[HL - 20, 15], [HL - 6, -12], [0, 30]]) {
    for (const a of [0, 1, 2, 3, 4, 5]) assert.ok(Math.abs(act.shotAimY(1, x, y, Math.cos(a), Math.sin(a), 0)) < GH);
  }

  const m = scene([true, false]);
  const T = m.teams[0];
  const st = m.players[T.players[9]];
  st.x = T.dir * 20; st.y = 0; st.face = Math.atan2(0, T.dir);
  give(m, st);
  T.cursor = st.id;
  for (let i = 0; i < 40; i++) m.step([{ mx: T.dir, my: 0, held: 0, ev: [] }, N]);
  const heading = Math.atan2(st.vy, st.vx);
  // Hold □ with the stick pushed hard sideways: he keeps running at goal.
  m.step([{ mx: 0, my: 1, held: 1 << BTN.SHOOT, ev: [[BTN.SHOOT, 0]] }, N]);
  for (let i = 0; i < 20; i++) m.step([{ mx: 0, my: 1, held: 1 << BTN.SHOOT, ev: [] }, N]);
  assert.ok(Math.abs(Math.atan2(st.vy, st.vx) - heading) < 0.15, 'running line unchanged while aiming');
  m.step([{ mx: T.dir * 0.7, my: 0.7, held: 0, ev: [[BTN.SHOOT, 1, 0.4]] }, N]);
  for (let i = 0; i < 30 && !m.lastShot; i++) m.step([N, N]);
  assert.ok(m.lastShot, 'the shot is struck');
  const b = m.ball, t = (T.dir * HL - b.x) / b.vx;
  assert.ok(b.y + b.vy * t > 0.5, 'and goes to the side the stick picked');
});

test('a placed shot from the edge of the box beats the keeper a fair share of the time', () => {
  let goals = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0], dir = T.dir, HL = PITCH.HL;
    for (const p of m.players) if (p.team === 1 && p.role !== 'GK') p.x = -dir * 40;
    const gk = m.players[m.teams[1].keeper]; gk.x = dir * (HL - 1); gk.y = 0;
    const st = m.players[T.players[9]];
    st.x = dir * (HL - 17); st.y = 0; st.face = Math.atan2(0, dir);
    give(m, st);
    T.cursor = st.id;
    m.step([{ mx: dir, my: 0, held: 1 << BTN.SHOOT, ev: [[BTN.SHOOT, 0]] }, N]);
    for (let i = 0; i < 25; i++) m.step([{ mx: dir * 0.7, my: 0.7, held: 1 << BTN.SHOOT, ev: [] }, N]);
    m.step([{ mx: dir * 0.7, my: 0.7, held: 0, ev: [[BTN.SHOOT, 1, 0.45]] }, N]);
    for (let i = 0; i < 200 && m.phase === PHASE.PLAY; i++) m.step([N, N]);
    if (m.phase === PHASE.GOAL) goals++;
  }
  assert.ok(goals >= 4 && goals <= 16, `scored ${goals}/20`);
});

test('a locked receiver can let the pass run on, but not wander off its line', () => {
  const run = (inp) => {
    const m = scene([true, false], 3);
    const T = m.teams[0], dir = T.dir;
    for (const p of m.players) if (p.team === 1 && p.role !== 'GK') p.x = dir * 40;
    const me = m.players[T.players[6]], mate = m.players[T.players[8]];
    me.x = 0; me.y = 0; me.face = Math.atan2(0, dir);
    mate.x = dir * 18; mate.y = 0;
    give(m, me);
    T.cursor = me.id;
    act.startKick(m, me, 'pass', 0, dir, 0);
    for (let i = 0; i < 30 && m.ball.owner === me.id; i++) m.step([N, N]);
    const s = { mx: (inp[0] || 0) * dir, my: inp[1] || 0, held: 0, ev: [] };
    for (let i = 0; i < 300 && m.ball.owner < 0; i++) m.step([s, N]);
    assert.equal(m.ball.owner, mate.id);
    return { x: (mate.x - dir * 18) * dir, y: mate.y };
  };
  const still = run([0, 0]), on = run([1, 0]), side = run([0, 1]);
  assert.ok(on.x > still.x + 2.5, `let it run: ${on.x.toFixed(1)} vs ${still.x.toFixed(1)}`);
  assert.ok(Math.abs(side.y - still.y) < 0.5, 'sideways input does not drag him off the line');
});

test('a through ball goes round a defender rather than straight to him', () => {
  let mine = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0], dir = T.dir;
    for (const p of m.players) if (p.role !== 'GK') { p.x = (p.team === 0 ? -1 : 1) * dir * 48; p.y = (p.idx - 5) * 3 + (p.team ? 30 : 0); }
    const me = m.players[T.players[6]], st = m.players[T.players[9]], cb = m.players[m.teams[1].players[2]];
    me.x = -dir * 5; me.y = 0; me.face = Math.atan2(0, dir);
    st.x = dir * 10; st.y = (seed % 5 - 2) * 0.6;
    cb.x = st.x + dir * 9.5; cb.y = st.y; // right in the runner's path
    give(m, me);
    T.cursor = me.id;
    act.startKick(m, me, 'through', 0.6, dir, 0);
    for (let i = 0; i < 40 && m.ball.owner === me.id; i++) m.step([N, N]);
    for (let i = 0; i < 300 && m.phase === PHASE.PLAY && m.ball.owner < 0; i++) m.step([N, N]);
    if (m.ball.owner === st.id) mine++;
  }
  assert.ok(mine >= 8, `runner kept it ${mine}/10`);
});

test('crosses from by the byline go into the box: short press near post, long press back post', () => {
  const run = (power, seed) => {
    const m = scene([true, false], seed);
    const T = m.teams[0], dir = T.dir, HL = PITCH.HL;
    for (const p of m.players) if (p.team === 1 && p.role !== 'GK') p.x = -dir * 40;
    const wing = m.players[T.players[7]], a1 = m.players[T.players[9]], a2 = m.players[T.players[10]];
    wing.x = dir * (HL - 10); wing.y = 28; wing.face = Math.atan2(-1, 0); wing.a = { ...wing.a, pas: 85 };
    a1.x = dir * (HL - 7); a1.y = 4; a2.x = dir * (HL - 8); a2.y = -5;
    give(m, wing);
    T.cursor = wing.id;
    act.startKick(m, wing, 'lob', power, -dir, 0); // stick pointing back up the pitch
    for (let i = 0; i < 40 && m.ball.owner === wing.id; i++) m.step([N, N]);
    assert.ok(m.crossFlight, 'it is a cross');
    const t = m.crossFlight.target;
    assert.ok(Math.abs(t.x) > HL - PITCH.BOX_D && Math.abs(t.y) < PITCH.BOX_HW, 'lands in the box');
    return { nearSide: t.y > 0, toA1: m.ball.receiver === a1.id, toA2: m.ball.receiver === a2.id };
  };
  let near = 0, far = 0, nearMan = 0, farMan = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const a = run(0.2, seed), b = run(0.9, seed);
    if (a.nearSide) near++;
    if (!b.nearSide) far++;
    if (a.toA1) nearMan++;
    if (b.toA2) farMan++;
  }
  assert.equal(nearMan, 10, 'short press: aimed at the near-post attacker');
  assert.equal(farMan, 10, 'long press: aimed at the back-post attacker');
  assert.ok(near >= 8 && far >= 8, `near side ${near}/10, far side ${far}/10`);
});

test('a better crosser puts it closer to his man', () => {
  const spread = (pas) => {
    let sum = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const m = scene([true, false], seed);
      const T = m.teams[0], dir = T.dir, HL = PITCH.HL;
      const wing = m.players[T.players[7]], a1 = m.players[T.players[9]];
      wing.x = dir * (HL - 10); wing.y = 28; wing.face = Math.atan2(-1, 0); wing.a = { ...wing.a, pas };
      a1.x = dir * (HL - 6); a1.y = 3;
      give(m, wing);
      act.startKick(m, wing, 'lob', 0.2, dir, 0);
      for (let i = 0; i < 40 && m.ball.owner === wing.id; i++) m.step([N, N]);
      sum += Math.hypot(m.crossFlight.target.x - a1.x, m.crossFlight.target.y - a1.y);
    }
    return sum / 20;
  };
  const good = spread(90), poor = spread(50);
  assert.ok(poor > good * 1.5, `average miss: good ${good.toFixed(2)} m, poor ${poor.toFixed(2)} m`);
});

test('stick left alone, he steps in on an opponent pass he can reach before its man', () => {
  let won = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = scene([true, false], seed);
    const D = m.teams[0], A = m.teams[1];
    const passer = m.players[A.players[6]], mate = m.players[A.players[8]], me = m.players[D.players[5]];
    passer.x = 0; passer.y = 0; passer.face = Math.atan2(0, A.dir);
    mate.x = A.dir * 16; mate.y = 0;
    me.x = A.dir * 7; me.y = 3.5 + (seed % 3) * 0.5; // a few metres off the line, nearer than the man
    give(m, passer);
    act.startKick(m, passer, 'pass', 0, A.dir, 0, { mate: mate.id });
    for (let i = 0; i < 30 && m.ball.owner === passer.id; i++) m.step([N, null]);
    // Slow it right down, as an under-hit pass would be.
    m.ball.vx *= 0.45; m.ball.vy *= 0.45;
    D.cursor = me.id;
    for (let i = 0; i < 180 && m.ball.owner < 0; i++) m.step([N, null]);
    if (m.ball.owner === me.id) won++;
  }
  assert.ok(won >= 8, `won ${won}/10`);
});

test('a through ball leaves the foot quicker than a pass to the same runner', () => {
  const v = (dist, type) => {
    const m = scene([true, false]);
    const T = m.teams[0];
    const me = m.players[T.players[6]], st = m.players[T.players[9]];
    me.x = -T.dir * 10; me.y = 0; me.face = Math.atan2(0, T.dir);
    st.x = me.x + T.dir * dist; st.y = 0; st.vx = T.dir * 4;
    give(m, me);
    act.startKick(m, me, type, 0.3, T.dir, 0);
    for (let i = 0; i < 40 && m.ball.owner === me.id; i++) m.step([N, N]);
    return Math.hypot(m.ball.vx, m.ball.vy);
  };
  for (const d of [8, 12, 16]) {
    const p = v(d, 'pass'), t = v(d, 'through');
    assert.ok(t > p + 1.5, `${d} m: pass ${p.toFixed(1)} m/s, through ${t.toFixed(1)} m/s`);
  }
});

test('the cross reticle shows where the cross is aimed', () => {
  let miss = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0];
    const w = m.players[T.players[10]], st = m.players[T.players[9]];
    w.x = T.dir * 44; w.y = -22; w.face = Math.atan2(0, T.dir); w.a.pas = 97;
    st.x = T.dir * 40; st.y = 0;
    give(m, w);
    const mates = T.players.filter((id) => id !== w.id).map((id) => {
      const q = m.players[id];
      return { id, x: q.x, y: q.y, vx: q.vx, vy: q.vy, gk: q.role === 'GK' };
    });
    const aim = act.crossAim(T.dir, m.ball.x, m.ball.y, true, 0, mates);
    let target = null;
    const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, info) => { if (info && info.kind === 'cross') target = info.target; return kb(p, vx, vy, vz, info); };
    act.startKick(m, w, 'lob', 0.8, T.dir, 0);
    for (let i = 0; i < 40 && !target; i++) m.step([N, N]);
    assert.ok(target, 'crossed');
    miss += Math.hypot(target.x - aim.x, target.y - aim.y);
  }
  assert.ok(miss / 10 < 1.6, `average distance from the reticle ${(miss / 10).toFixed(2)} m`);
});

test('the keeper sets and dives late, not the moment the shot is struck', () => {
  let dives = 0, worst = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const m = scene([false, false], seed);
    const D = m.teams[0], A = m.teams[1];
    const gx = -D.dir * PITCH.HL;
    const gk = m.players[D.keeper], st = m.players[A.players[9]];
    for (const id of [...D.players, ...A.players]) { const q = m.players[id]; if (q.role !== 'GK') q.x = D.dir * 30; }
    gk.x = gx + D.dir * 1.2; gk.y = 0;
    st.x = gx + D.dir * 20; st.y = -3;
    Object.assign(m.ball, { x: st.x - D.dir * 0.5, y: -3, z: 0 }); m.possess(st);
    const aimY = seed % 2 ? 2.8 : -2.8;
    const dx = gx - m.ball.x, dy = aimY - m.ball.y, d = Math.hypot(dx, dy);
    m.kickBall(st, dx / d * 22, dy / d * 22, 2.2, { kind: 'shot' });
    let start = -1;
    for (let i = 0; i < 120; i++) {
      m.step([null, null]);
      if (gk.state === 'dive' && start < 0) { start = i; dives++; }
      if (Math.abs(m.ball.x - gx) < 1.3 && start >= 0) { worst = Math.max(worst, (i - start) / 60); break; }
    }
  }
  assert.ok(dives >= 6, `dived ${dives}/8`);
  assert.ok(worst < 0.6, `longest time in the air before the ball got there ${worst.toFixed(2)} s`);
});

test('an opposition long ball near your defender is contested in the air, decided by heading and strength', () => {
  const run = (defA, attA) => {
    let won = 0, locked = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const m = scene([true, false], seed);
      const D = m.teams[0], A = m.teams[1];
      const passer = m.players[A.players[6]], st = m.players[A.players[9]], cb = m.players[D.players[3]];
      passer.x = A.dir * -20; passer.y = 0;
      st.x = 0; st.y = 4; cb.x = st.x + A.dir * (0.3 + (seed % 3) * 0.4); cb.y = st.y + 0.6 + (seed % 2) * 0.5;
      Object.assign(cb.a, defA); Object.assign(st.a, attA);
      give(m, passer);
      D.cursor = m.players[D.players[7]].id;
      act.startKick(m, passer, 'lob', 0.4, A.dir, 0, { mate: st.id });
      let wasLocked = false;
      for (let i = 0; i < 240; i++) {
        const before = m.touchSeq;
        m.step([N, null]);
        if (m.crossFlight && m.crossFlight.lock === cb.id && D.cursor === cb.id) wasLocked = true;
        const b = m.ball;
        if ((b.owner >= 0 && b.owner !== passer.id) || (m.touchSeq !== before && b.lastTouch !== passer.id)) break;
      }
      const b = m.ball;
      const who = m.players[b.owner >= 0 ? b.owner : b.lastTouch];
      if (who.team === 0) won++;
      if (wasLocked) locked++;
    }
    return { won, locked };
  };
  const big = { aer: 88, phy: 85 }, small = { aer: 55, phy: 55 };
  const strong = run(big, small), weak = run(small, big);
  assert.ok(strong.locked >= 27, `your defender locked on ${strong.locked}/30`);
  assert.ok(strong.won >= 20, `strong defender v weak striker: defender wins ${strong.won}/30`);
  assert.ok(weak.won >= 3 && strong.won >= weak.won + 7, `defender wins: strong ${strong.won}/30 vs weak ${weak.won}/30`);
});

test('corners: a short press and a long press go to clearly different places', () => {
  const aim = (seed, power) => {
    const m = new Match({ home: 'arf', away: 'lvh', minutes: 10, difficulty: 1, humans: [true, false], seed });
    for (let i = 0; i < 120; i++) m.step([N, N]);
    m.deadBall({ type: 'corner', team: 0, side: 1, y: 30 });
    for (let i = 0; i < 2000 && !(m.phase === PHASE.RESTART && m.restart && m.restart.t > 0.5); i++) m.step([N, N]);
    m.players[m.restart.taker].a.pas = 97;
    let target = null;
    const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, info) => { if (!target && info.kind === 'cross') target = info.target; return kb(p, vx, vy, vz, info); };
    m.step([{ mx: 0, my: 0, held: 0, ev: [[BTN.LOB, 0, 0], [BTN.LOB, 1, power]] }, N]);
    for (let i = 0; i < 60 && !target; i++) m.step([N, N]);
    return target;
  };
  let gap = 0, n = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const near = aim(seed, 0.2), far = aim(seed, 0.8);
    assert.ok(near.y > far.y, 'back post is the far side');
    gap += Math.hypot(near.x - far.x, near.y - far.y); n++;
  }
  assert.ok(gap / n > 7, `near and back post land ${(gap / n).toFixed(1)} m apart on average`);
});

test('no offside from a corner, and an old flag lapses', () => {
  const m = scene([false, false]);
  const T = m.teams[0];
  const p = m.players[T.players[9]];
  p.x = T.dir * 50; p.y = 0;
  for (const id of m.teams[1].players) if (m.players[id].role !== 'GK') m.players[id].x = T.dir * 30;
  m.ball.x = T.dir * 20;
  m.restart = { type: 'corner', team: 0 };
  m.takeRestart();
  // A flick-on straight from the corner, with a man beyond the last defender.
  m.flagOffside(m.players[T.players[7]]);
  assert.equal(m.offside, null, 'nothing flagged while the corner is live');
  m.setPieceT = 0;
  m.flagOffside(m.players[T.players[7]]);
  assert.ok(m.offside && m.offside.flagged.has(p.id), 'flagged in open play');
  for (let i = 0; i < 60 * 3.2; i++) m.step([N, N]);
  assert.equal(m.offside, null, 'lapsed after 3 s');
});

test('the stick picks which of two runners a through ball goes in front of', () => {
  // Pointing into the space 12 m ahead of the runner you want, not at the man himself.
  let ok = 0, n = 0;
  for (const [ax, ay, cx, cy] of [[10, 6, 22, -2], [22, 3, 12, -5], [14, 2, 15, -4], [16, 9, 24, 1], [9, -3, 20, 5]]) {
    for (const pickA of [true, false]) {
      const m = scene([true, false]);
      const T = m.teams[0];
      const me = m.players[T.players[6]], a = m.players[T.players[9]], c = m.players[T.players[10]];
      me.x = -T.dir * 10; me.y = 0; me.face = Math.atan2(0, T.dir);
      a.x = me.x + T.dir * ax; a.y = ay; a.vx = T.dir * 6;
      c.x = me.x + T.dir * cx; c.y = cy; c.vx = T.dir * 6;
      give(m, me);
      const want = pickA ? a : c;
      const dx = want.x + T.dir * 12 - me.x, dy = want.y - me.y, l = Math.hypot(dx, dy);
      act.startKick(m, me, 'through', 0.3, dx / l, dy / l);
      for (let i = 0; i < 40 && m.ball.owner === me.id; i++) m.step([N, N]);
      n++; if (m.ball.receiver === want.id) ok++;
    }
  }
  assert.equal(ok, n, `went to the runner chosen ${ok}/${n}`);
});

test('L1 held as you pass: the passer runs forward for two seconds, then stops', () => {
  const m = scene([true, false]);
  const T = m.teams[0];
  const me = m.players[T.players[6]], mate = m.players[T.players[8]];
  me.x = 0; me.y = 0; me.face = Math.atan2(0, T.dir);
  mate.x = T.dir * 3; mate.y = 10;
  give(m, me);
  T.cursor = me.id;
  const L1 = 1 << BTN.SWITCH;
  m.step([{ mx: 0, my: 1, held: L1, ev: [[BTN.SWITCH, 0], [BTN.PASS, 0, 0]] }, N]);
  m.step([{ mx: 0, my: 1, held: L1, ev: [[BTN.PASS, 1, 0.1]] }, N]);
  for (let i = 0; i < 40 && m.ball.owner === me.id; i++) m.step([N, N]);
  assert.equal(m.ball.receiver, mate.id);
  const x0 = me.x;
  // Receiver takes it and holds on to it (no return pass).
  for (let i = 0; i < 60 * 2.2; i++) { m.step([N, N]); if (m.ball.owner === mate.id) mate.decT = 99; }
  const ran = (me.x - x0) * T.dir;
  assert.ok(ran > 8, `ran ${ran.toFixed(1)} m forward in two seconds`);
  const x2 = me.x;
  for (let i = 0; i < 60; i++) { m.step([N, N]); if (m.ball.owner === mate.id) mate.decT = 99; }
  assert.ok(Math.abs(me.x - x2) < 4, `then stops running on (${((me.x - x2) * T.dir).toFixed(1)} m more)`);
});

test('a header pass locks its receiver onto it like a pass', () => {
  const m = scene([true, false]);
  const T = m.teams[0];
  const h = m.players[T.players[9]], mate = m.players[T.players[10]];
  h.x = T.dir * 20; h.y = 0; h.face = Math.atan2(0, T.dir);
  mate.x = T.dir * 30; mate.y = 4;
  Object.assign(m.ball, { x: h.x + T.dir * 0.3, y: 0, z: 2.0, vx: -T.dir * 5, vy: 0, vz: 0 });
  act.header(m, h, { ang: Math.atan2(4, 10 * T.dir) });
  assert.ok(m.recv && m.recv.id === mate.id, 'receiver locked');
  assert.equal(h.anim, 6, 'the header keeps the jump animation');
});

test('a ball taken travels into the feet rather than jumping there', () => {
  const m = scene([false, false]);
  const T = m.teams[0];
  const p = m.players[T.players[6]];
  p.x = 0; p.y = 0; p.face = 0;
  Object.assign(m.ball, { x: 0.7, y: 0.4, z: 0.5, vx: 0, vy: 0, vz: 0 });
  m.possess(p);
  const target = { x: 0.42, y: 0 };
  const d0 = Math.hypot(m.ball.x - target.x, m.ball.y - target.y);
  m.step([N, N]);
  const d1 = Math.hypot(m.ball.x - target.x, m.ball.y - target.y);
  assert.ok(d1 > d0 * 0.4 && d1 < d0, `one tick later: ${d0.toFixed(2)} → ${d1.toFixed(2)} m from the foot`);
  for (let i = 0; i < 15; i++) m.step([N, N]);
  assert.ok(m.ball.z < 0.05, 'settled at his feet');
});

test('a man standing on the ball is tackled by the CPU within a few seconds', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const m = new Match({ home: 'arf', away: 'lvh', minutes: 10, difficulty: 1, humans: [true, false], seed });
    for (let i = 0; i < 200; i++) m.step([N, N]);
    m.phase = PHASE.PLAY;
    const T = m.teams[0], c = m.players[T.cursor], b = m.ball;
    c.x = 0; c.y = (seed % 3 - 1) * 10; c.vx = c.vy = 0; give(m, c);
    let arrived = -1, i = 0;
    for (; i < 60 * 12 && b.owner === c.id && m.teams[1].stats.fouls === 0; i++) {
      m.step([N, N]);
      if (arrived < 0 && m.players.some((q) => q.team === 1 && Math.hypot(q.x - b.x, q.y - b.y) < 1.6)) arrived = i;
    }
    assert.ok(arrived >= 0 && b.owner !== c.id, `seed ${seed}: still had it after ${(i / 60).toFixed(1)} s`);
    assert.ok((i - arrived) / 60 < 5, `seed ${seed}: took ${((i - arrived) / 60).toFixed(1)} s once he was closed down`);
  }
});

// A through-ball scene: passer with the ball, everyone else parked.
function throughScene(seed, place) {
  const m = scene([true, false], seed);
  const T = m.teams[0], dir = T.dir;
  const me = m.players[T.players[6]];
  me.x = -dir * 5; me.y = 0; me.face = Math.atan2(0, dir);
  give(m, me); T.cursor = me.id;
  const r = m.players[T.players[9]];
  const opp = m.teams[1].players.slice(2).map((i) => m.players[i]);
  // Opponents not placed are out of the way behind the play (the keeper stays in goal).
  for (const o of opp) { o.x = -dir * 35; }
  place({ dir, me, r, opp });
  let shot = null; const kb = m.kickBall.bind(m);
  m.kickBall = (p, vx, vy, vz, info) => { if (!shot) shot = { ...info.target, vz, receiver: info.receiver }; return kb(p, vx, vy, vz, info); };
  const play = (power, dx, dy, held = 0) => {
    m.step([{ mx: dx, my: dy, held, ev: [[BTN.THROUGH, 0, 0]] }, N]);
    m.step([{ mx: dx, my: dy, held, ev: [[BTN.THROUGH, 1, power]] }, N]);
    for (let i = 0; i < 40 && !shot; i++) m.step([{ mx: dx, my: dy, held, ev: [] }, N]);
    return shot;
  };
  const outcome = () => { for (let i = 0; i < 360; i++) { m.step([N, N]); if (m.phase !== PHASE.PLAY) return 'dead'; if (m.ball.owner >= 0 && m.ball.owner !== me.id) return m.players[m.ball.owner].team === 0 ? 'mine' : 'opp'; } return 'loose'; };
  return { m, dir, me, r, play, outcome };
}

test('a through ball goes into the path of a man running diagonally, not just goal-side of him', () => {
  let off = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const s = throughScene(seed, ({ dir, r }) => { r.x = dir * 6; r.y = -12; r.vx = dir * 4.2; r.vy = 4.2; r.face = Math.atan2(4.2, dir * 4.2); });
    const rx = s.r.x, ry = s.r.y, va = Math.atan2(s.r.vy, s.r.vx);
    const t = s.play(0.5, s.dir, -0.6);
    assert.equal(t.receiver, s.r.id);
    off += Math.abs(Math.atan2(Math.sin(Math.atan2(t.y - ry, t.x - rx) - va), Math.cos(Math.atan2(t.y - ry, t.x - rx) - va)));
  }
  assert.ok(off / 8 < 0.26, `off his line by ${(off / 8 * 57.3).toFixed(0)} degrees on average`);
});

test('through balls: past 80% of the gauge it is overhit, and a poor passer is less accurate', () => {
  const spread = (pas, power) => {
    const ys = []; let lead = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const s = throughScene(seed, ({ dir, me, r }) => { me.a.pas = pas; r.x = dir * 8; r.y = 0; });
      const t = s.play(power, s.dir, 0);
      ys.push(t.y); lead += (t.x - s.r.x) * s.dir;
    }
    const mu = ys.reduce((a, v) => a + v, 0) / ys.length;
    return { lead: lead / ys.length, sd: Math.sqrt(ys.reduce((a, v) => a + (v - mu) ** 2, 0) / ys.length) };
  };
  const good = spread(95, 0.8), poor = spread(55, 0.8), over = spread(95, 1);
  assert.ok(over.lead > good.lead + 6, `overhit lead ${over.lead.toFixed(1)} m v ${good.lead.toFixed(1)} m`);
  assert.ok(poor.sd > good.sd * 1.8, `spread ${poor.sd.toFixed(2)} m (passing 55) v ${good.sd.toFixed(2)} m (95)`);
});

test('L1 + △ chips the through ball over a man in the passing lane', () => {
  const run = (held) => {
    let kept = 0, lofted = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const s = throughScene(seed, ({ dir, r, opp }) => { r.x = dir * 11.5; r.y = 3; r.vx = dir * 5.5; [-6, 0, 6].forEach((y, k) => { opp[k].x = dir * 12; opp[k].y = y; }); });
      const t = s.play(0.6, s.dir, 0.15, held);
      if (t.vz > 3) lofted++;
      if (s.outcome() === 'mine') kept++;
    }
    return { kept, lofted };
  };
  const ground = run(0), chip = run(1 << BTN.SWITCH);
  assert.equal(ground.lofted, 0);
  assert.equal(chip.lofted, 8);
  assert.ok(chip.kept >= 6 && chip.kept >= ground.kept, `chipped kept ${chip.kept}/8, along the ground ${ground.kept}/8`);
});

test('walking the ball straight at goal, the CPU tackles you from the front rather than fouling you', () => {
  let tackled = 0, fouls = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = new Match({ home: 'arf', away: 'lvh', minutes: 10, difficulty: 1, humans: [true, false], seed });
    for (let i = 0; i < 3600; i++) { m.step([N, N]); if (m.phase === PHASE.PLAY && m.ball.owner >= 0 && m.players[m.ball.owner].team === 0 && m.teams[0].cursor === m.ball.owner) break; }
    const T = m.teams[0], b = m.ball, f0 = m.teams[1].stats.fouls;
    for (let t = 0; t < 60 * 25; t++) {
      const c = m.players[b.owner >= 0 ? b.owner : T.cursor];
      const dx = T.dir * PITCH.HL - c.x, dy = -c.y, l = Math.hypot(dx, dy) || 1;
      m.step([{ mx: dx / l, my: dy / l, held: 0, ev: [] }, N]);
      if (m.phase !== PHASE.PLAY) break;
      if (b.owner >= 0 && m.players[b.owner].team === 1) { tackled++; break; }
    }
    fouls += m.teams[1].stats.fouls - f0;
  }
  assert.ok(tackled >= 9, `tackled ${tackled}/10`);
  assert.ok(fouls <= 1, `fouled ${fouls} times`);
});

test('a striker walking in on goal: the keeper goes down at his feet and usually gets it', () => {
  let keeper = 0, goals = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0], dir = T.dir;
    for (const p of m.players) if (p.role !== 'GK') p.x = -dir * 40; // defenders out of the way...
    // ...but for one on the ground between him and goal, so he isn't "clean through".
    const fallen = m.players[m.teams[1].players[3]];
    Object.assign(fallen, { x: dir * 46, y: 1.8, state: 'down', stateT: 30 });
    const c = m.players[T.players[9]]; c.x = dir * 30; c.y = (seed % 5 - 2) * 3; c.face = dir > 0 ? 0 : Math.PI;
    give(m, c); T.cursor = c.id;
    const gk = m.players[m.teams[1].keeper];
    for (let i = 0; i < 60 * 12; i++) {
      const dx = dir * PITCH.HL - c.x, dy = -c.y, l = Math.hypot(dx, dy) || 1;
      m.step([{ mx: dx / l, my: dy / l, held: 0, ev: [] }, N]);
      if (m.phase !== PHASE.PLAY) { if (T.score) goals++; break; }
      if (m.ball.owner === gk.id || (m.ball.owner < 0 && m.ball.lastTouch === gk.id)) { keeper++; break; }
    }
  }
  assert.ok(keeper >= 10, `keeper got it ${keeper}/12`);
  assert.ok(goals <= 1, `walked in ${goals}/12`);
});

test('nobody heads it away on his own: a dropping ball is taken down, or cushioned if it is high', () => {
  for (const z0 of [1.3, 2.3]) {
    const m = scene([true, false]);
    const T = m.teams[0], d = m.players[T.players[3]];
    d.x = -T.dir * 42; d.y = 0; d.vx = d.vy = 0; d.face = Math.atan2(0, T.dir); // in his own box
    const opp = m.players[m.teams[1].players[9]];
    let kind = null; const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, info) => { if (!kind && p.id === d.id) kind = info.kind; return kb(p, vx, vy, vz, info); };
    // A long ball from the opposition dropping onto him.
    // Reaches him (6 m at 9 m/s) at about z0.
    const tt = 6 / 9;
    Object.assign(m.ball, { owner: -1, x: d.x + T.dir * 6, y: 0, z: z0 + 4.905 * tt * tt, vx: -T.dir * 9, vy: 0, vz: 0, lastTeam: 1, lastTouch: opp.id, receiver: -1 });
    T.cursor = T.players[9]; // not the man you control
    let owned = false;
    for (let i = 0; i < 120 && !owned; i++) { m.step([N, N]); owned = m.ball.owner >= 0 && m.players[m.ball.owner].team === 0; }
    assert.ok(kind === null || kind === 'touch', `ball at ${z0} m: played as ${kind}`);
    assert.ok(owned, `ball at ${z0} m: your side keeps it`);
  }
});

test('CPU goal kicks: short only into a clear lane, otherwise long to a free man', () => {
  let kept = 0, n = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const m = new Match({ home: ['arf', 'lvh', 'mca', 'nwr'][seed % 4], away: ['lvh', 'mca', 'nwr', 'arf'][seed % 4], minutes: 10, difficulty: 1, humans: [true, false], seed });
    for (let i = 0; i < 300; i++) m.step([N, N]);
    m.deadBall({ type: 'goalkick', team: 1, side: -m.teams[1].dir, y: 0 });
    let kicked = false, kicker = -1, t = 0, res = null;
    const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, info) => { if (!kicked && p.team === 1) { kicked = true; kicker = p.id; } return kb(p, vx, vy, vz, info); };
    for (let i = 0; i < 60 * 14 && !res; i++) {
      const T = m.teams[0], c = m.players[T.cursor], b = m.ball;
      const dx = b.x - c.x, dy = b.y - c.y, l = Math.hypot(dx, dy) || 1;
      m.step([m.phase === PHASE.PLAY ? { mx: dx / l, my: dy / l, held: (1 << BTN.PASS) | (1 << BTN.SPRINT), ev: [] } : N, N]);
      if (!kicked) continue;
      t += 1 / 60;
      if (b.owner >= 0 && (b.owner !== kicker || t > 1)) res = m.players[b.owner].team === 1 ? 'kept' : 'lost';
      else if (b.owner < 0 && b.lastTeam === 0) res = 'lost';
    }
    n++; if (res === 'kept') kept++;
  }
  assert.ok(kept >= 8, `kept ${kept}/${n} with you pressing`);
});

test('half time waits for a penalty to be taken, and for an attack in the box to end', () => {
  let taken = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const m = new Match({ home: 'arf', away: 'lvh', minutes: 6, difficulty: 1, humans: [false, false], seed });
    for (let i = 0; i < 200; i++) m.step([N, N]);
    m.clock = 45 * 60 - 1;
    m.deadBall({ type: 'penalty', team: 0 });
    let shot = false; const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, info) => { if (info.kind === 'shot') shot = true; return kb(p, vx, vy, vz, info); };
    for (let i = 0; i < 60 * 30 && m.phase !== PHASE.HALFTIME; i++) m.step([N, N]);
    if (shot) taken++;
  }
  assert.equal(taken, 4, `penalty taken before half time ${taken}/4`);
  // A man on the ball in the opposition box as the clock runs out: no whistle while he's there.
  const m = scene([true, false]);
  const T = m.teams[0], c = m.players[T.players[9]];
  c.x = T.dir * 44; c.y = 3; give(m, c); T.cursor = c.id;
  m.clock = 45 * 60 - 0.5;
  for (let i = 0; i < 30; i++) m.step([N, N]);
  assert.equal(m.phase, PHASE.PLAY, 'play goes on');
});

test('a sideways through ball to a wide man stops short of the touchline and is his', () => {
  for (const power of [0.1, 0.5]) {
    let kept = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const m = scene([true, false], seed);
      const T = m.teams[0], dir = T.dir;
      for (const p of m.players) if (p.team === 1 && p.role !== 'GK') { p.x = dir * 22; p.y = (p.idx - 5) * 3; }
      const me = m.players[T.players[6]], r = m.players[T.players[10]];
      me.x = -dir * 5; me.y = 0; me.face = Math.atan2(0, dir); give(m, me); T.cursor = me.id;
      r.x = dir * 4; r.y = 27; // standing out wide near the line
      m.step([{ mx: 0, my: 1, held: 0, ev: [[BTN.THROUGH, 0, 0]] }, N]);
      m.step([{ mx: 0, my: 1, held: 0, ev: [[BTN.THROUGH, 1, power]] }, N]);
      for (let i = 0; i < 300; i++) {
        m.step([N, N]);
        if (m.phase !== PHASE.PLAY) break;
        if (m.ball.owner >= 0 && m.ball.owner !== me.id) { if (m.players[m.ball.owner].team === 0) kept++; break; }
      }
    }
    assert.ok(kept >= 7, `gauge ${power}: kept ${kept}/8`);
  }
});

test('your teammate nearest the ball closes a CPU carrier down in midfield instead of backing off', () => {
  let engaged = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0], O = m.teams[1];
    const c = m.players[O.players[7]]; c.x = 0; c.y = 0; c.face = Math.atan2(0, O.dir);
    give(m, c);
    const mate = m.players[T.players[7]]; mate.x = O.dir * 8; mate.y = 1; // goal-side of him
    T.cursor = T.players[2]; // you're controlling someone else, far away
    let closest = 99;
    for (let i = 0; i < 60 * 3 && m.ball.owner === c.id; i++) { m.step([N, N]); closest = Math.min(closest, Math.hypot(mate.x - m.ball.x, mate.y - m.ball.y)); }
    if (closest < 1.4 || m.ball.owner !== c.id) engaged++;
  }
  assert.ok(engaged >= 6, `got within tackling range ${engaged}/8`);
});

test('knocking it on (right stick): a short push he runs onto quicker, but anyone can take it meanwhile', () => {
  const run = (knock, defender) => {
    const m = scene([true, false]);
    const T = m.teams[0], dir = T.dir, c = m.players[T.players[9]];
    c.x = -dir * 20; c.y = 0; c.face = dir > 0 ? 0 : Math.PI; give(m, c); T.cursor = c.id;
    if (defender) { const d = m.players[m.teams[1].players[3]]; d.x = c.x + dir * 12; d.y = 0; }
    const spr = 1 << BTN.SPRINT;
    for (let i = 0; i < 60; i++) m.step([{ mx: dir, my: 0, held: spr, ev: [] }, N]);
    const x0 = c.x;
    let maxGap = 0, back = -1, lost = false;
    for (let i = 0; i < 90; i++) {
      m.step([{ mx: dir, my: 0, held: spr, ev: knock && i === 0 ? [[BTN.KNOCK, 0, dir > 0 ? 0 : 0.5]] : [] }, N]);
      if (m.ball.owner < 0) maxGap = Math.max(maxGap, (m.ball.x - c.x) * dir);
      if (m.ball.owner >= 0 && m.players[m.ball.owner].team === 1) { lost = true; break; }
      if (knock && back < 0 && i > 2 && m.ball.owner === c.id) back = i / 60;
    }
    return { dist: (c.x - x0) * dir, maxGap, back, lost };
  };
  const plain = run(false), k = run(true);
  assert.ok(k.maxGap > 1.2 && k.maxGap < 3.5, `ball up to ${k.maxGap.toFixed(1)} m ahead`);
  assert.ok(k.back > 0 && k.back < 1.6, `back at his feet after ${k.back} s`);
  assert.ok(k.dist > plain.dist + 0.5, `${k.dist.toFixed(1)} m in 1.5 s against ${plain.dist.toFixed(1)} m dribbling`);
  assert.ok(run(true, true).lost, 'knocked into a defender coming the other way, he loses it');
});

test('a through ball to the striker through the middle is his, not the keeper\'s', () => {
  let mine = 0, keeper = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = new Match({ home: 'arf', away: 'lvh', minutes: 10, difficulty: 1, humans: [true, false], seed });
    m.phase = PHASE.PLAY; m.restart = null;
    const dir = m.teams[0].dir;
    for (const p of m.players) {
      if (p.role === 'GK') { p.x = -m.teams[p.team].dir * (PITCH.HL - 1.5); p.y = 0; continue; }
      if (p.team === 0) { p.x = -dir * 30; p.y = (p.idx - 5) * 4; } else { p.x = dir * (p.role === 'DEF' ? 22 : 10); p.y = (p.idx - 5) * 5; }
      p.vx = p.vy = 0;
    }
    const T = m.teams[0], me = m.players[T.players[6]], r = m.players[T.players[9]];
    me.x = 0; me.y = 4; me.face = Math.atan2(0, dir); give(m, me); T.cursor = me.id;
    r.x = dir * 20; r.y = (seed % 3 - 1) * 2; r.vx = dir * 6;
    m.step([{ mx: dir, my: 0, held: 0, ev: [[BTN.THROUGH, 0, 0]] }, N]);
    m.step([{ mx: dir, my: 0, held: 0, ev: [[BTN.THROUGH, 1, 0.45]] }, N]);
    for (let i = 0; i < 400; i++) {
      m.step([N, N]);
      if (m.phase !== PHASE.PLAY) break;
      const b = m.ball;
      if (b.owner >= 0 && b.owner !== me.id) { const o = m.players[b.owner]; if (o.team === 0) mine++; else if (o.role === 'GK') keeper++; break; }
    }
  }
  assert.ok(mine >= 7 && keeper <= 2, `striker ${mine}/10, keeper ${keeper}/10`);
});

test('at the whistle they walk off toward the tunnel (some jog, most stroll) rather than freezing', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 2, difficulty: 1, humans: [false, false], seed: 5 });
  let i = 0;
  while (m.phase !== PHASE.FULLTIME && i++ < 60 * 400) m.step([N, N]);
  assert.equal(m.phase, PHASE.FULLTIME);
  assert.equal(m.finished, false, 'not finished until they have walked off');
  const d0 = m.players.map((p) => Math.hypot(p.x, p.y + PITCH.HW + 3.5));
  for (let k = 0; k < 60 * 3; k++) m.step([N, N]);
  const speeds = m.players.map((p) => Math.hypot(p.vx, p.vy));
  const closer = m.players.filter((p, k) => Math.hypot(p.x, p.y + PITCH.HW + 3.5) < d0[k] - 2).length;
  assert.ok(closer >= 18, `${closer}/22 nearer the tunnel after 3 s`);
  assert.ok(speeds.filter((v) => v > 3.5).length >= 2 && speeds.filter((v) => v > 0.8 && v < 3).length >= 10, `speeds ${speeds.map((v) => v.toFixed(1)).join(' ')}`);
  for (let k = 0; k < 60 * 5 && !m.finished; k++) m.step([N, N]);
  assert.ok(m.finished, 'finished once they have gone off');
});

test('shooting foot: facing right of the goal he uses his right foot, facing left of it his left', () => {
  const foot = (y, faceOff) => {
    const m = scene([true, false]);
    const T = m.teams[0], dir = T.dir, c = m.players[T.players[9]];
    c.x = dir * 36; c.y = y;
    const toGoal = Math.atan2(-y, dir * PITCH.HL - c.x);
    c.face = toGoal + faceOff; give(m, c); T.cursor = c.id;
    act.startKick(m, c, 'shoot', 0.6, Math.cos(c.face), Math.sin(c.face));
    return c.pending.foot;
  };
  // "Right of the goal": turned clockwise from it on screen, i.e. the goal is on his left. Angles
  // grow toward his right in the pitch frame (y toward the camera), so that's a positive offset.
  for (const y of [-12, 0, 12]) {
    assert.equal(foot(y, 0.3), 0, `y ${y}: facing right of goal -> right foot`);
    assert.equal(foot(y, -0.3), 1, `y ${y}: facing left of goal -> left foot`);
  }
});

test('a tap of L1 on the ball sends the teammate you face on a forward run; L1 held for a one-two does not', () => {
  const run = (withPass) => {
    const m = scene([true, false]);
    const T = m.teams[0], dir = T.dir, c = m.players[T.players[6]], q = m.players[T.players[9]];
    c.x = -dir * 5; c.y = 0; c.face = Math.atan2(0, dir); give(m, c); T.cursor = c.id;
    q.x = dir * 10; q.y = 4;
    const x0 = q.x;
    const L1 = 1 << BTN.SWITCH;
    m.step([{ mx: 0, my: 0, held: L1, ev: [[BTN.SWITCH, 0, 0]] }, N]);
    if (withPass) {
      m.step([{ mx: 0, my: 0, held: L1, ev: [[BTN.PASS, 0, 0]] }, N]);
      m.step([{ mx: 0, my: 0, held: L1, ev: [[BTN.PASS, 1, 0.1]] }, N]);
    }
    m.step([{ mx: 0, my: 0, held: 0, ev: [[BTN.SWITCH, 1, 0]] }, N]);
    const called = q.runT > 0 && !!q.runTarget;
    if (!withPass) for (let i = 0; i < 120; i++) m.step([N, N]);
    return { called, gained: (q.x - x0) * dir };
  };
  const tap = run(false), oneTwo = run(true);
  assert.ok(tap.called, 'run called');
  assert.ok(tap.gained > 10, `he ran ${tap.gained.toFixed(1)} m forward in 2 s`);
  assert.ok(!oneTwo.called, 'no run called when L1 was held for a one-two');
});

test('a side-foot pass across the body: to his right with the left foot, to his left with the right', () => {
  const foot = (off) => {
    const m = scene([true, false]);
    const T = m.teams[0], c = m.players[T.players[6]], q = m.players[T.players[8]];
    c.x = 0; c.y = 0; c.face = 0; give(m, c); T.cursor = c.id;
    q.x = Math.cos(off) * 12; q.y = Math.sin(off) * 12; // angle grows toward his right
    act.startKick(m, c, 'pass', 0, Math.cos(off), Math.sin(off), { mate: q.id });
    return c.pending.foot;
  };
  assert.equal(foot(0.9), 1, 'to his right: left foot');
  assert.equal(foot(-0.9), 0, 'to his left: right foot');
});

test('R1 + □ chips the keeper: it pays when he is off his line, not when he is on it; R1 alone is not sprint', () => {
  const run = (chip, gkOut, dist) => {
    let goals = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const m = scene([true, false], seed);
      const T = m.teams[0], dir = T.dir, c = m.players[T.players[9]];
      for (const p of m.players) if (p.role !== 'GK') p.x = -dir * 40;
      c.x = dir * (PITCH.HL - dist); c.y = (seed % 3 - 1) * 2; c.face = dir > 0 ? 0 : Math.PI; give(m, c); T.cursor = c.id;
      const gk = m.players[m.teams[1].keeper]; gk.x = dir * (PITCH.HL - gkOut); gk.y = 0;
      const held = chip ? 1 << BTN.R1 : 0;
      m.step([{ mx: dir, my: 0, held, ev: [[BTN.SHOOT, 0, 0]] }, N]);
      m.step([{ mx: dir, my: 0, held, ev: [[BTN.SHOOT, 1, 0.45]] }, N]);
      for (let i = 0; i < 360 && m.phase === PHASE.PLAY; i++) m.step([N, N]);
      if (T.score) goals++;
    }
    return goals;
  };
  const offChip = run(true, 7, 18), offShot = run(false, 7, 18);
  assert.ok(offChip >= offShot + 3, `keeper 7 m off his line: chip ${offChip}/12, shot ${offShot}/12`);
  const onChip = run(true, 0.5, 14), onShot = run(false, 0.5, 14);
  assert.ok(onChip <= onShot, `keeper on his line: chip ${onChip}/12, shot ${onShot}/12`);
  // R1 held while running is not a sprint.
  const m = scene([true, false]);
  const T = m.teams[0], c = m.players[T.players[9]];
  c.x = 0; c.y = 0; T.cursor = c.id;
  for (let i = 0; i < 90; i++) m.step([{ mx: T.dir, my: 0, held: 1 << BTN.R1, ev: [] }, N]);
  const withR1 = Math.hypot(c.vx, c.vy);
  for (let i = 0; i < 90; i++) m.step([{ mx: T.dir, my: 0, held: 1 << BTN.SPRINT, ev: [] }, N]);
  assert.ok(Math.hypot(c.vx, c.vy) > withR1 + 1, `R1 ${withR1.toFixed(1)} m/s, sprint ${Math.hypot(c.vx, c.vy).toFixed(1)} m/s`);
});

test('modifiers count only if held when the kick button is pressed, not when it is released', () => {
  const kick = (btn, modBtn, heldAtPress, heldAtRelease) => {
    const m = scene([true, false]);
    const T = m.teams[0], dir = T.dir, c = m.players[T.players[9]];
    c.x = dir * 30; c.y = 0; c.face = dir > 0 ? 0 : Math.PI; give(m, c); T.cursor = c.id;
    const q = m.players[T.players[8]]; q.x = dir * 40; q.y = 6;
    let info = null; const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, inf) => { if (!info) info = { vz, v: Math.hypot(vx, vy), kind: inf.kind }; return kb(p, vx, vy, vz, inf); };
    const M = (on) => (on ? 1 << modBtn : 0);
    m.step([{ mx: dir, my: 0, held: M(heldAtPress) | (1 << btn), ev: [[btn, 0, 0]] }, N]);
    for (let i = 0; i < 10; i++) m.step([{ mx: dir, my: 0, held: M(heldAtRelease) | (1 << btn), ev: [] }, N]);
    m.step([{ mx: dir, my: 0, held: M(heldAtRelease), ev: [[btn, 1, 0.5]] }, N]);
    for (let i = 0; i < 40 && !info; i++) m.step([N, N]);
    return { info, oneTwo: c.oneTwo };
  };
  // R1 + shoot: chip only if R1 was down when □ was pressed.
  assert.ok(kick(BTN.SHOOT, BTN.R1, true, false).info.v < 18, 'R1 held at press, let go before release: chip');
  assert.ok(kick(BTN.SHOOT, BTN.R1, false, true).info.v > 20, 'R1 pressed only after: normal shot');
  // L1 + through: chipped through ball likewise.
  assert.ok(kick(BTN.THROUGH, BTN.SWITCH, true, false).info.vz > 3, 'L1 held at press: chipped through ball');
  assert.ok(kick(BTN.THROUGH, BTN.SWITCH, false, true).info.vz < 1, 'L1 pressed only after: along the ground');
  // L1 + pass: one-two likewise.
  assert.ok(kick(BTN.PASS, BTN.SWITCH, true, false).oneTwo, 'L1 held at press: one-two');
  assert.ok(!kick(BTN.PASS, BTN.SWITCH, false, true).oneTwo, 'L1 pressed only after: plain pass');
});

test('winning the ball back: the button you won it with needs a fresh press before it plays the ball', () => {
  const setup = () => {
    const m = scene([true, false]);
    const T = m.teams[0], dir = T.dir;
    const me = m.players[T.players[6]], opp = m.players[m.teams[1].players[7]];
    me.x = 0; me.y = 0; opp.x = dir * 1.2; opp.y = 0; opp.face = dir > 0 ? Math.PI : 0;
    give(m, opp); T.cursor = me.id;
    const mate = m.players[T.players[8]]; mate.x = dir * 15; mate.y = 3;
    let kicks = []; const kb = m.kickBall.bind(m);
    m.kickBall = (p, vx, vy, vz, info) => { if (p.team === 0) kicks.push(info.kind); return kb(p, vx, vy, vz, info); };
    return { m, T, me, opp, kicks: () => kicks };
  };
  for (const btn of [BTN.PASS, BTN.SHOOT]) {
    // Win it outright while the button is held, then let go: nothing is played.
    let s = setup();
    s.m.step([{ mx: 0, my: 0, held: 1 << btn, ev: [[btn, 0, 0]] }, N]);
    s.m.possess(s.me, true);
    Object.assign(s.opp, { state: 'down', stateT: 5 }); // beaten: he can't win it straight back
    for (let i = 0; i < 5; i++) s.m.step([{ mx: 0, my: 0, held: 1 << btn, ev: [] }, N]);
    s.m.step([{ mx: 0, my: 0, held: 0, ev: [[btn, 1, 0.3]] }, N]);
    for (let i = 0; i < 40; i++) s.m.step([N, N]);
    assert.equal(s.kicks().length, 0, `${btn}: won it and let go -> nothing played`);
    // A fresh press does play it.
    s.m.step([{ mx: 0, my: 0, held: 1 << btn, ev: [[btn, 0, 0]] }, N]);
    s.m.step([{ mx: 0, my: 0, held: 0, ev: [[btn, 1, 0.3]] }, N]);
    for (let i = 0; i < 40; i++) s.m.step([N, N]);
    assert.ok(s.kicks().length >= 1, `${btn}: fresh press plays it`);
    // Tackle pokes it loose; button let go while it's loose: no first-time kick when he collects it.
    s = setup();
    s.m.step([{ mx: 0, my: 0, held: 1 << btn, ev: [[btn, 0, 0]] }, N]);
    s.m.releaseBall(s.opp, 0, 0, 0); s.opp.kickCd = 1; Object.assign(s.m.ball, { x: s.me.x + 0.9, y: 0, vx: -0.5, vy: 0, lastTeam: 1, lastTouch: s.opp.id });
    s.m.step([{ mx: 0, my: 0, held: 0, ev: [[btn, 1, 0.3]] }, N]);
    for (let i = 0; i < 60; i++) s.m.step([N, N]);
    assert.equal(s.kicks().length, 0, `${btn}: let go while it was loose after a tackle -> nothing played on collecting it`);
  }
  // A first-time press for a teammate's pass still works.
  const m = scene([true, false]);
  const T = m.teams[0], dir = T.dir, a = m.players[T.players[6]], r = m.players[T.players[8]];
  a.x = 0; a.y = 0; a.face = Math.atan2(0, dir); r.x = dir * 12; r.y = 0;
  give(m, a); T.cursor = a.id;
  act.startKick(m, a, 'pass', 0, dir, 0, { mate: r.id });
  for (let i = 0; i < 15; i++) m.step([N, N]);
  let shot = false; const kb = m.kickBall.bind(m);
  m.kickBall = (p, vx, vy, vz, info) => { if (p.id === r.id) shot = true; return kb(p, vx, vy, vz, info); };
  m.step([{ mx: dir, my: 0, held: 1 << BTN.SHOOT, ev: [[BTN.SHOOT, 0, 0]] }, N]);
  m.step([{ mx: dir, my: 0, held: 0, ev: [[BTN.SHOOT, 1, 0.4]] }, N]);
  for (let i = 0; i < 90 && !shot; i++) m.step([N, N]);
  assert.ok(shot, 'first-time shot from a teammate\'s pass still fires');
});

test('after a knock-on he stays locked to the ball and collects it, even sprinting with the stick held', () => {
  let got = 0, overran = 0, n = 0;
  for (const off of [0, 0.6, -0.6, 1.1, -1.1]) for (let seed = 1; seed <= 4; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0], dir = T.dir, c = m.players[T.players[9]];
    c.x = -dir * 15; c.y = 0; c.face = dir > 0 ? 0 : Math.PI; give(m, c); T.cursor = c.id;
    const fwd = dir > 0 ? 0 : Math.PI, k = fwd + off;
    const inp = (ev) => ({ mx: Math.cos(k), my: Math.sin(k), held: 1 << BTN.SPRINT, ev });
    for (let i = 0; i < 50; i++) m.step([{ mx: Math.cos(fwd), my: Math.sin(fwd), held: 1 << BTN.SPRINT, ev: [] }, N]);
    m.step([inp([[BTN.KNOCK, 0, Math.round((((k / (2 * Math.PI)) % 1) + 1) % 1 * 1000) / 1000]]), N]);
    let ahead = false;
    for (let i = 0; i < 150 && m.ball.owner !== c.id; i++) {
      m.step([inp([]), N]);
      if ((c.x - m.ball.x) * Math.cos(k) + (c.y - m.ball.y) * Math.sin(k) > 1) ahead = true;
    }
    n++; if (m.ball.owner === c.id) got++; if (ahead) overran++;
  }
  assert.equal(got, n, `collected ${got}/${n}`);
  assert.equal(overran, 0, `ran past it ${overran}/${n}`);
});

test('your player locks onto a loose ball near him even with the stick held away from it', () => {
  let got = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const m = scene([true, false], seed);
    const T = m.teams[0], c = m.players[T.players[6]];
    c.x = 0; c.y = 0; T.cursor = c.id;
    const a = seed * 0.63, va = seed * 1.7;
    Object.assign(m.ball, { owner: -1, hands: false, x: Math.cos(a) * 5, y: Math.sin(a) * 5, z: 0, vx: Math.cos(va) * 4, vy: Math.sin(va) * 4, vz: 0, lastTeam: 1, lastTouch: m.teams[1].players[5], receiver: -1 });
    for (let i = 0; i < 240 && m.ball.owner < 0 && m.phase === PHASE.PLAY; i++) {
      const away = Math.atan2(m.ball.y - c.y, m.ball.x - c.x) + Math.PI;
      m.step([{ mx: Math.cos(away), my: Math.sin(away), held: 0, ev: [] }, N]);
    }
    if (m.ball.owner === c.id) got++;
  }
  assert.ok(got >= 9, `collected ${got}/10 with the stick pointing away`);
});
