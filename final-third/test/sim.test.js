import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../shared/sim/match.js';
import { PHASE, BTN, PITCH } from '../shared/constants.js';
import { allTeams, getTeam, resolveKits, LEAGUES } from '../shared/teams.js';
import { encodeSnapshot, decodeSnapshot } from '../shared/protocol.js';
import { mulberry32 } from '../shared/util.js';
import { groundSpeedFor, groundTimeFor, predictPath } from '../shared/sim/physics.js';

const finite = (m) => Number.isFinite(m.ball.x + m.ball.y + m.ball.z) && m.players.every((p) => Number.isFinite(p.x + p.y + p.face));

function runToEnd(m, inputFn, maxTicks = 60 * 60 * 30) {
  for (let i = 0; i < maxTicks && !m.finished; i++) {
    m.events.length = 0;
    m.step(inputFn ? inputFn(m, i) : [null, null]);
    if (!finite(m)) throw new Error(`non-finite state at tick ${m.tick}`);
  }
}

test('squads are deterministic, unique and complete', () => {
  assert.equal(LEAGUES[0].teams.length, 20);
  for (const def of allTeams()) {
    const a = getTeam(def.id), b = getTeam(def.id);
    assert.deepEqual(a.players, b.players);
    assert.equal(a.players.length, 11);
    assert.equal(new Set(a.players.map((p) => p.name)).size, 11);
    assert.equal(new Set(a.players.map((p) => p.num)).size, 11);
    assert.equal(a.players.filter((p) => p.role === 'GK').length, 1);
  }
});

test('kit resolution never leaves two identical shirts', () => {
  const ids = allTeams().map((t) => t.id);
  for (const h of ids) for (const a of ids) {
    const { kits, gk } = resolveKits(getTeam(h), getTeam(a));
    assert.notEqual(kits[0].shirt, kits[1].shirt, `${h} v ${a}`);
    assert.notEqual(gk[0], gk[1]);
  }
});

test('ground pass speed formula reaches the target distance', () => {
  for (const d of [5, 15, 30]) {
    const v0 = groundSpeedFor(d, 6);
    const t = groundTimeFor(d, v0);
    assert.ok(Number.isFinite(t) && t > 0);
    const path = predictPath({ x: 0, y: 0, z: 0, vx: v0, vy: 0, vz: 0 }, t + 0.05, 1);
    const end = path[path.length - 1];
    assert.ok(Math.abs(end.x - d) < 0.6, `d=${d} got ${end.x}`);
  }
});

test('CPU vs CPU match completes with sane state and stats', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 4, humans: [false, false], seed: 42 });
  runToEnd(m);
  assert.ok(m.finished);
  assert.equal(m.phase, PHASE.FULLTIME);
  assert.equal(m.period, 2);
  const s = m.summary();
  assert.equal(s.teams[0].possession + s.teams[1].possession, 100);
  assert.ok(s.teams[0].passes + s.teams[1].passes > 30);
  assert.equal(s.goals.length, s.score[0] + s.score[1]);
});

test('same seed and inputs give the same match', () => {
  const a = new Match({ home: 'mca', away: 'chs', minutes: 4, humans: [false, false], seed: 7 });
  const b = new Match({ home: 'mca', away: 'chs', minutes: 4, humans: [false, false], seed: 7 });
  for (let i = 0; i < 3000; i++) { a.step(); b.step(); }
  assert.deepEqual(encodeSnapshot(a, []), encodeSnapshot(b, []));
});

test('button-mashing humans on both sides never break the simulation', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const rand = mulberry32(seed * 99);
    const held = [0, 0];
    const m = new Match({ home: 'nwr', away: 'tva', minutes: 4, humans: [true, true], seed });
    runToEnd(m, () => [0, 1].map((t) => {
      const ev = [];
      for (let b = 0; b <= BTN.SPRINT; b++) {
        const isDown = (held[t] >> b) & 1;
        if (!isDown && rand() < 0.02) { held[t] |= 1 << b; ev.push([b, 0, 0]); }
        else if (isDown && rand() < 0.04) { held[t] &= ~(1 << b); ev.push([b, 1, rand()]); }
      }
      const a = rand() * Math.PI * 2;
      const mag = rand() < 0.2 ? 0 : 1;
      return { mx: Math.cos(a) * mag, my: Math.sin(a) * mag, held: held[t], ev };
    }));
    assert.ok(m.finished, `seed ${seed} finished`);
  }
});

test('snapshots round-trip through JSON', () => {
  const m = new Match({ home: 'bct', away: 'psl', minutes: 4, humans: [true, false], seed: 3 });
  for (let i = 0; i < 600; i++) m.step();
  const s = decodeSnapshot(JSON.parse(JSON.stringify(encodeSnapshot(m))));
  assert.equal(s.players.length, 22);
  assert.ok(Math.abs(s.ball.x - m.ball.x) < 0.01);
});

test('a shot into the empty net counts as a goal for the attacking side', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 4, humans: [false, false], seed: 11 });
  m.phase = PHASE.PLAY;
  const T = m.teams[0];
  for (const p of m.players) { p.x = -T.dir * 40; p.y = (p.idx - 5) * 3; }
  const b = m.ball;
  Object.assign(b, { x: T.dir * 45, y: 0, z: 0, vx: T.dir * 20, vy: 0, vz: 0, owner: -1, lastTeam: 0, lastTouch: T.players[9] });
  for (let i = 0; i < 120 && m.phase === PHASE.PLAY; i++) m.step();
  assert.equal(m.teams[0].score, 1);
  assert.equal(m.phase, PHASE.GOAL);
});

test('ball over the touchline gives a throw-in to the other side', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 4, humans: [false, false], seed: 12 });
  m.phase = PHASE.PLAY;
  for (const p of m.players) { p.x = 0; p.y = -20; }
  Object.assign(m.ball, { x: 10, y: PITCH.HW - 1, z: 0, vx: 0, vy: 15, vz: 0, owner: -1, lastTeam: 1, lastTouch: 15 });
  for (let i = 0; i < 30 && m.phase === PHASE.PLAY; i++) m.step();
  assert.equal(m.phase, PHASE.DEAD);
  assert.equal(m.pendingRestart.type, 'throw');
  assert.equal(m.pendingRestart.team, 0);
});

test('receiving in an offside position is penalised', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 4, humans: [false, false], seed: 13 });
  m.phase = PHASE.PLAY;
  const A = m.teams[0];
  const dir = A.dir;
  // Defenders' line at 30m (far side), attacker beyond it at 38m, passer level with the line.
  m.players.forEach((p) => { p.x = p.team === 0 ? -dir * 10 : dir * 30; p.y = p.team === 0 ? (p.idx - 5) * 4 : 6 + p.idx * 2; p.vx = 0; p.vy = 0; });
  const passer = m.players[A.players[5]];
  const runner = m.players[A.players[9]];
  passer.x = dir * 26; passer.y = -25;
  runner.x = dir * 38; runner.y = -25;
  m.ball.owner = passer.id; m.ball.hands = false;
  m.ball.x = passer.x + dir * 0.5; m.ball.y = passer.y; m.ball.z = 0;
  m.possTeam = 0;
  m.kickBall(passer, dir * 14, 0, 0, { receiver: runner.id, kind: 'pass' });
  assert.ok(m.offside && m.offside.flagged.has(runner.id));
  for (let i = 0; i < 240 && m.phase === PHASE.PLAY; i++) m.step();
  assert.equal(m.phase, PHASE.DEAD);
  assert.equal(m.pendingRestart.type, 'freekick');
  assert.equal(m.pendingRestart.team, 1);
  assert.equal(m.teams[0].stats.offsides, 1);
});

test('a human can take the kick-off with a tapped pass', () => {
  const m = new Match({ home: 'arf', away: 'lvh', minutes: 4, difficulty: 1, humans: [true, false], seed: 7 });
  m.setupKickoff(0, true);
  const N = { mx: 0, my: 0, held: 0, ev: [] };
  for (let i = 0; i < 40; i++) m.step([N, N]);
  assert.equal(m.phase, PHASE.KICKOFF);
  m.step([{ mx: 0, my: 0, held: 1, ev: [[BTN.PASS, 0]] }, N]);
  for (let i = 0; i < 6; i++) m.step([{ mx: 0, my: 0, held: 1, ev: [] }, N]);
  m.step([{ mx: 0, my: 0, held: 0, ev: [[BTN.PASS, 1, 0.2]] }, N]);
  for (let i = 0; i < 30; i++) m.step([N, N]);
  assert.equal(m.phase, PHASE.PLAY);
  assert.equal(m.teams[0].stats.passes, 1);
});
