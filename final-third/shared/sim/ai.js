// Team and player AI: shape, pressing, marking, support runs, CPU decisions, goalkeepers,
// set-piece decisions. Used for every player a human is not directly controlling.

import { PITCH, DT, PHASE } from '../constants.js';
import { clamp, lerp, angDiff, gauss, segDist } from '../util.js';
import * as act from './actions.js';
import { isWide } from './formations.js';
import { groundSpeedFor, groundTimeFor } from './physics.js';

const { HL, HW, GOAL_HW } = PITCH;

// --- Frames & speeds -------------------------------------------------------------------------

export const toFx = (T, x) => (x * T.dir + HL) / (2 * HL);
export const toFy = (T, y) => (y * T.dir) / HW;
export const fromFx = (T, fx) => T.dir * (fx * 2 * HL - HL);
export const fromFy = (T, fy) => T.dir * fy * HW;

export const jogSpeed = (p) => 4.9 + p.a.spd * 0.015;
export const sprintSpeed = (p) => 6.3 + p.a.spd * 0.03;

export function inOwnBox(T, x, y) {
  const gx = -T.dir * HL;
  return Math.abs(x - gx) < PITCH.BOX_D && Math.abs(y) < PITCH.BOX_HW && Math.sign(x) === Math.sign(gx);
}

export function seek(p, tx, ty, opt = {}) {
  const dx = tx - p.x, dy = ty - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.3) { p.dvx = 0; p.dvy = 0; p.sprint = false; return d; }
  const sprint = opt.sprint ?? d > 10;
  const max = sprint ? sprintSpeed(p) : jogSpeed(p) * (opt.pace ?? 1);
  const sp = opt.arrive === false ? max : Math.min(max, d * 1.8);
  p.dvx = (dx / d) * sp; p.dvy = (dy / d) * sp;
  p.sprint = sprint && sp > jogSpeed(p);
  return d;
}

// --- Per-tick team context -------------------------------------------------------------------

function rawShapeFx(T, p, inPoss) {
  let fx = p.home.fx + (T.ballFx - 0.5) * (inPoss ? 0.75 : 0.7) + (inPoss ? 0.05 : -0.06);
  if (!inPoss) fx = lerp(fx, T.ballFx, 0.12);
  return fx;
}

// Height of the back four (team frame, 0 = own goal line). It steps up with the ball: about 18 m
// from goal with the ball 21 m out (the edge of the box), 37 m with the ball on halfway, 48 m with
// the ball deep in the opposition half. In possession it sits higher and the full-backs push on.
export function defLineFx(T, inPoss) {
  const b = T.ballFx;
  const press = (T.style ? T.style.press : 0.5) - 0.5;
  if (inPoss) return clamp(0.2 + (b - 0.3) * 0.65 + press * 0.04, 0.15, 0.56);
  return clamp(0.17 + (b - 0.2) * 0.62 + press * 0.05, 0.08, 0.46);
}

function offsideLine(m, T) {
  const O = m.teams[1 - T.index];
  const xs = O.players.map((id) => toFx(T, m.players[id].x)).sort((a, b) => b - a);
  return Math.max(xs[1], 0.5, T.ballFx);
}

export function prepare(m) {
  const b = m.ball;
  for (const T of m.teams) {
    T.inPoss = m.possTeam === T.index;
    T.ballFx = toFx(T, b.x);
    T.ballFy = toFy(T, b.y);
    T.offLine = offsideLine(m, T);
    T.defLine = defLineFx(T, T.inPoss);
    T.marks = null;
  }
  m.chaser = [-1, -1]; m.chaseT = [99, 99]; m.chasePt = [null, null];
  m.presser = [-1, -1]; m.cover = [-1, -1];
  if (m.phase !== PHASE.PLAY) return;
  if (b.owner < 0) computeChasers(m);
  else if (!b.hands) {
    const c = m.players[b.owner];
    const D = m.teams[1 - c.team];
    const human = m.isHuman(D.index);
    const cands = D.players
      .map((id) => m.players[id])
      .filter((p) => p.role !== 'GK' && p.state === 'normal' && !(human && p.id === D.cursor))
      .map((p) => [p, Math.hypot(p.x - b.x, p.y - b.y) - (toFx(D, p.x) < toFx(D, b.x) ? 1.5 : 0)])
      .sort((a, z) => a[1] - z[1]);
    if (cands[0]) m.presser[D.index] = cands[0][0].id;
    if (cands[1] && (!human || D.mateHeld || toFx(D, b.x) > 0.3)) m.cover[D.index] = cands[1][0].id;
    assignMarks(m, D, c);
  }
}

// Defender reaction to a pass: the passer's opponents start for the ball PASS_REACT after it's
// played (a teammate expecting it gets the usual 0.1 s).
export const PASS_REACT = 0.38;
function computeChasers(m) {
  const path = m.ballPath;
  const k = m.kickInfo;
  const since = k ? (m.tick - k.tick) * DT : 99;
  for (const T of m.teams) {
    const react = k && k.kind === 'pass' && k.team !== T.index ? Math.max(0.1, PASS_REACT - since) : 0.1;
    let best = -1, bestT = 99, bestPt = null;
    for (const id of T.players) {
      const p = m.players[id];
      if (p.state !== 'normal' || p.kickCd > 0.05) continue;
      const isGK = p.role === 'GK';
      const sp = sprintSpeed(p) * 0.92;
      let t = 99, pt = null;
      for (const s of path) {
        if (s.z > (isGK ? 2.5 : 1.9)) continue;
        if (isGK && !inOwnBox(T, s.x, s.y)) continue;
        const d = Math.hypot(s.x - p.x, s.y - p.y) - 0.7;
        if (d <= sp * Math.max(0, s.t - react)) { t = s.t; pt = s; break; }
      }
      if (!pt) {
        if (isGK) continue;
        const s = path[path.length - 1];
        pt = s; t = s.t + Math.hypot(s.x - p.x, s.y - p.y) / sp;
      }
      if (p.id === m.ball.receiver) t -= 0.4;
      if (isGK) t -= 0.15;
      if (t < bestT) { bestT = t; best = p.id; bestPt = pt; }
    }
    m.chaser[T.index] = best; m.chaseT[T.index] = bestT; m.chasePt[T.index] = bestPt;
  }
}

// Greedy man-marking of dangerous attackers by defenders whose zone they're in.
function assignMarks(m, D, carrier) {
  const A = m.teams[1 - D.index];
  const marks = new Map();
  const free = D.players.map((id) => m.players[id])
    .filter((p) => p.role !== 'GK' && p.id !== m.presser[D.index] && p.id !== m.cover[D.index]);
  const threats = A.players.map((id) => m.players[id])
    .filter((q) => q.id !== carrier.id && q.role !== 'GK' && toFx(D, q.x) < 0.62)
    .sort((a, z) => toFx(D, a.x) - toFx(D, z.x));
  for (const q of threats) {
    let best = null, bd = 16;
    for (const p of free) {
      if (marks.has(p.id)) continue;
      const st = shapeTarget(m, p);
      const d = Math.hypot(st.x - q.x, st.y - q.y);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) marks.set(best.id, q.id);
  }
  D.marks = marks;
}

// --- Shape -----------------------------------------------------------------------------------

export function shapeTarget(m, p) {
  const T = m.teams[p.team];
  const inPoss = T.inPoss;
  let fx = rawShapeFx(T, p, inPoss);
  let fy = p.home.fy * (inPoss ? 0.97 : 0.72) + T.ballFy * (inPoss ? 0.12 : 0.3);
  if (p.role === 'DEF') {
    // Full-backs a little higher than centre-backs; the line itself comes from defLineFx.
    fx = T.defLine + (p.home.fx - 0.195) * (inPoss ? 1.6 : 0.6);
    if (!inPoss) fx = Math.min(fx, T.ballFx - 0.035);
    if (inPoss && (p.pos === 'LB' || p.pos === 'RB') && T.ballFx > 0.55) fx += 0.1 * (0.5 + T.style.press * 0.5);
    fx = Math.max(fx, 0.055);
  }
  if (inPoss && p.role !== 'DEF') fx = Math.min(fx, T.offLine - 0.012);
  fx = clamp(fx, 0.04, 0.96);
  fy = clamp(fy, -0.93, 0.93);
  return { x: fromFx(T, fx), y: fromFy(T, fy) };
}

// --- Off-ball behaviour ----------------------------------------------------------------------

// Meet a pass: get to the point on its path chosen by Match.updateReceiver just before the ball
// does, then settle and face it. No faster than needed, so he arrives balanced.
export function receive(m, p, pt = m.recv.pt) {
  const dx = pt.x - p.x, dy = pt.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.3) { p.dvx = 0; p.dvy = 0; p.sprint = false; return; }
  const need = d / Math.max(0.2, pt.t - 0.1);
  const sp = m.recv.sprint ? sprintSpeed(p) * (d > 1.5 ? 1 : 0.6)
    : Math.min(sprintSpeed(p), Math.max(need, Math.min(jogSpeed(p) * 0.7, d * 2.2)));
  p.dvx = (dx / d) * sp; p.dvy = (dy / d) * sp;
  p.sprint = sp > jogSpeed(p);
}

export function attackPoint(m, p) {
  const reach = headReach(p) - 0.05, v = sprintSpeed(p);
  let down = false, prevZ = m.ball.z;
  for (const s of m.ballPath) {
    if (s.z < prevZ - 1e-4) down = true;
    prevZ = s.z;
    if (!down || s.z > reach) continue;
    if (Math.hypot(s.x - p.x, s.y - p.y) - 0.5 <= v * Math.max(0, s.t - 0.1)) return s;
  }
  return null;
}

// Highest ball he can head: standing jump plus aerial ability.
export const headReach = act.headReach;
// Aerial duel strength: mostly heading ability, the rest strength.
export const aerialPower = (p) => (p.a.aer ?? p.a.phy) * 0.65 + p.a.phy * 0.35;

export function offBall(m, p) {
  const b = m.ball;
  const T = m.teams[p.team];
  // A long ball a defender is going up for: attack it in the air too rather than wait for it to drop.
  const cf0 = m.crossFlight;
  const contested = b.owner < 0 && cf0 && cf0.long && cf0.lock >= 0 && cf0.team === p.team && b.receiver === p.id;
  if (b.owner < 0 && !contested && m.recv && m.recv.id === p.id && m.recv.pt) { receive(m, p); return; }
  if (b.owner < 0) {
    // Attack a cross aimed at you: the earliest point on its way down you can get your head to.
    const apt = cf0 && cf0.team === p.team && b.receiver === p.id ? attackPoint(m, p) : null;
    if (apt) { seek(p, apt.x, apt.y, { sprint: Math.hypot(apt.x - p.x, apt.y - p.y) > 0.8, arrive: true }); return; }
    if (p.runTo && p.runTo.t > 0 && b.receiver === p.id && m.chaser[p.team] !== p.id) {
      seek(p, p.runTo.x, p.runTo.y, { sprint: true, arrive: false });
      return;
    }
    if (m.chaser[p.team] === p.id && m.chasePt[p.team]) {
      const pt = m.chasePt[p.team];
      seek(p, pt.x, pt.y, { sprint: Math.hypot(pt.x - p.x, pt.y - p.y) > 2.5, arrive: false });
      return;
    }
    // One-two: keep going for the return while the pass is on its way.
    if (p.oneTwo === 'run' && p.runT > 0 && p.runTarget && b.lastTeam === p.team) {
      seek(p, p.runTarget.x, p.runTarget.y, { sprint: true, arrive: false });
      return;
    }
    // Cross coming in: stay goal-side of the man you were marking when it was hit.
    const cf = m.crossFlight;
    const markId = cf && cf.team !== p.team && cf.marks ? cf.marks.get(p.id) : null;
    if (markId != null) {
      const q = m.players[markId];
      const gx = -T.dir * HL, vx = gx - q.x, vy = -q.y, l = Math.hypot(vx, vy) || 1;
      const tx = q.x + q.vx * 0.25 + (vx / l) * 1.0, ty = q.y + q.vy * 0.25 + (vy / l) * 1.0;
      seek(p, tx, ty, { sprint: Math.hypot(tx - p.x, ty - p.y) > 1.5 });
      return;
    }
    const t = shapeTarget(m, p);
    seek(p, t.x, t.y);
    return;
  }
  const c = m.players[b.owner];
  if (c.team !== p.team) defend(m, p, c, T);
  else support(m, p, c, T);
}

// Closing a carrier down (CPU presser): the same approach as a human holding ✕. Returns whether
// he is behind the man, where a tackle would go through him.
function closeDown(m, p, c, T, d) {
  const b = m.ball;
  const vmax = sprintSpeed(p);
  let ti = 0;
  for (let k = 0; k < 3; k++) {
    const px = b.x + c.vx * ti, py = b.y + c.vy * ti;
    ti = Math.min(1, Math.hypot(px - p.x, py - p.y) / vmax);
  }
  let tx = b.x + c.vx * ti, ty = b.y + c.vy * ti;
  if (d > 1.4) {
    const gx = -T.dir * HL - tx, gy = -ty * 0.4, gl = Math.hypot(gx, gy) || 1;
    tx += (gx / gl) * 0.7; ty += (gy / gl) * 0.7;
  }
  const behind = act.tackleFromBehind(m, p, c);
  if (behind) {
    const s = Math.sign((p.x - c.x) * -Math.sin(c.face) + (p.y - c.y) * Math.cos(c.face)) || 1;
    tx = c.x + c.vx * 0.2 - Math.sin(c.face) * s * 0.9; ty = c.y + c.vy * 0.2 + Math.cos(c.face) * s * 0.9;
  }
  seek(p, tx, ty, { sprint: behind || d > 2.5, arrive: false });
  if (d < 2.4 && !behind) {
    // Close: no faster than his pace plus a little, so he doesn't overrun the man.
    const cap = Math.max(jogSpeed(p) * 0.8, Math.hypot(c.vx, c.vy) + 1.5);
    const vl = Math.hypot(p.dvx, p.dvy);
    if (vl > cap) { p.dvx *= cap / vl; p.dvy *= cap / vl; }
  }
  return behind;
}

function defend(m, p, c, T) {
  const b = m.ball;
  const human = m.isHuman(T.index);
  const gx = -T.dir * HL;
  if (b.hands) { const t = shapeTarget(m, p); seek(p, t.x, t.y); return; }
  if (m.presser[T.index] === p.id) {
    const aggressive = !human || T.mateHeld;
    const d = Math.hypot(b.x - p.x, b.y - p.y);
    if (aggressive) {
      // Against a human on the ball: meet him where he's going, a step goal-side, so the challenge
      // comes from the front; from behind, go round to his side rather than through him. (CPU
      // carriers are still chased straight at the ball: their dribbling doesn't yet know how to
      // take on a man jockeying in front, and CPU-v-CPU games stall into sideways passing.)
      let behind = false;
      if (m.isHuman(c.team)) behind = closeDown(m, p, c, T, d);
      else { const lead = Math.min(0.35, d / 20); seek(p, b.x + c.vx * lead, b.y + c.vy * lead, { sprint: d > 2.5, arrive: false }); }
      if (d < 1.4 && !behind && m.rand() < m.tackleRate(T.index) * (Math.hypot(c.vx, c.vy) < 1.5 ? 1.6 : 1) * DT) act.tryTackle(m, p, c);
      if (!human && d < 2.4 && d > 1.0 && Math.hypot(c.vx, c.vy) > 5.5 && !inOwnBox(T, b.x, b.y)
        && m.rand() < 0.35 * m.cpuLevel(T.index) * DT) {
        act.startSlide(m, p, Math.atan2(b.y + c.vy * 0.15 - p.y, b.x + c.vx * 0.15 - p.x));
      }
    } else if (T.ballFx > 0.3) {
      // Your teammate nearest the ball, outside your own third: close him down from the front
      // (as the CPU does to you) and challenge.
      const behind = closeDown(m, p, c, T, d);
      if (d < 1.4 && !behind && m.rand() < 1.6 * DT) act.tryTackle(m, p, c);
    } else {
      // In your own third: get tight goal-side and challenge when it's there to win, rather than
      // backing off.
      const vx = gx - c.x, vy = -c.y;
      const l = Math.hypot(vx, vy) || 1;
      seek(p, c.x + (vx / l) * 1.1, c.y + (vy / l) * 1.1, { sprint: d > 3 });
      if (d < 1.4 && !act.tackleFromBehind(m, p, c) && m.rand() < 1.2 * DT) act.tryTackle(m, p, c);
    }
    return;
  }
  if (m.cover[T.index] === p.id) {
    // Second man: close behind the presser, nearer still outside your own third to squeeze him.
    const vx = gx - c.x, vy = -c.y;
    const l = Math.hypot(vx, vy) || 1;
    const k = T.ballFx > 0.3 ? 3.5 : 6;
    seek(p, c.x + (vx / l) * k, c.y + (vy / l) * k, { sprint: Math.hypot(p.x - c.x, p.y - c.y) > k + 6 });
    return;
  }
  const st = shapeTarget(m, p);
  const markId = T.marks && T.marks.get(p.id);
  if (markId != null) {
    const q = m.players[markId];
    const vx = gx - q.x, vy = -q.y;
    const l = Math.hypot(vx, vy) || 1;
    const mx = q.x + (vx / l) * 1.8, my = q.y + (vy / l) * 1.8;
    seek(p, lerp(st.x, mx, 0.7), lerp(st.y, my, 0.7));
    return;
  }
  seek(p, st.x, st.y);
}

const BOX_SPOTS = [[6, 2.5], [11, 0], [7, -4.5], [17, -2]];

function support(m, p, c, T) {
  if (p.id === c.id) return;
  if (p.runT > 0 && p.runTarget) { seek(p, p.runTarget.x, p.runTarget.y, { sprint: true, arrive: false }); return; }
  const fx = toFx(T, p.x);
  const cfx = toFx(T, c.x);
  // Attack the box when a cross is on.
  if (act.isCrossPosition(m, c) && (p.role === 'FWD' || p.pos === 'AM' || (p.role === 'MID' && Math.sign(p.y) !== Math.sign(c.y)))) {
    const order = T.players.filter((id) => { const q = m.players[id]; return q.role === 'FWD' || q.pos === 'AM' || q.role === 'MID'; }).indexOf(p.id);
    const [dx, dy] = BOX_SPOTS[order % BOX_SPOTS.length];
    const side = Math.sign(c.y) || 1;
    seek(p, T.dir * (HL - dx), dy * side, { sprint: true });
    return;
  }
  // Runs in behind from onside positions.
  const runner = p.role === 'FWD' || p.pos === 'AM' || (isWide(p.pos) && p.role === 'MID');
  if (runner && cfx > 0.3 && fx <= T.offLine + 0.004 && m.rand() < (0.16 + T.style.direct * 0.22) * DT) {
    const tfx = Math.min(0.93, T.offLine + 0.08 + m.rand() * 0.06);
    const tfy = clamp(toFy(T, p.y) * 0.75 + (m.rand() - 0.5) * 0.2, -0.7, 0.7);
    p.runT = 2.3;
    p.runTarget = { x: fromFx(T, tfx), y: fromFy(T, tfy) };
    return;
  }
  const st = shapeTarget(m, p);
  // Offer a short option to a pressured carrier.
  if (p.role === 'MID' && Math.hypot(p.x - c.x, p.y - c.y) < 18 && act.nearestOpponentDist(m, c) < 3) {
    const side = Math.sign(p.y - c.y) || 1;
    seek(p, lerp(st.x, c.x - T.dir * 3, 0.5), lerp(st.y, c.y + side * 9, 0.5));
    return;
  }
  seek(p, st.x, st.y);
}

// --- CPU ball carrier ------------------------------------------------------------------------

export function carrier(m, p) {
  const b = m.ball;
  if (b.hands) { keeperHold(m, p); return; }
  if (p.pending) { p.dvx = p.vx * 0.3; p.dvy = p.vy * 0.3; return; }
  p.decT -= DT;
  if (p.decT <= 0) {
    p.decT = m.decisionInterval(p.team) * (0.75 + m.rand() * 0.5);
    const c = decide(m, p);
    if (c.type !== 'dribble') {
      if (act.startKick(m, p, c.type, c.power, c.dx || 0, c.dy || 0, { mate: c.mate, target: c.target, chipShot: c.chipShot })) return;
    }
    p.dribbleSprint = !!c.sprint;
  }
  const a = dribbleAngle(m, p);
  const sp = p.dribbleSprint && p.stamina > 0.25 ? sprintSpeed(p) : jogSpeed(p);
  p.dvx = Math.cos(a) * sp; p.dvy = Math.sin(a) * sp;
  p.sprint = p.dribbleSprint;
}

function dribbleAngle(m, p) {
  const T = m.teams[p.team];
  const O = m.teams[1 - p.team];
  const fx = toFx(T, p.x);
  let gx = T.dir * HL - p.x, gy = -p.y * (fx > 0.68 ? 1 : 0.25);
  const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;
  // Men ahead are gone round, not run away from: the push is sideways (away from the side he's
  // on) with only a little check in pace, so a dribbler veers past a defender instead of turning
  // back from him.
  const nx = -gy, ny = gx; // left of the line to goal
  let lat = 0, slow = 0;
  for (const id of O.players) {
    const o = m.players[id];
    const dx = o.x - p.x, dy = o.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > 8 || d < 0.01) continue;
    const front = (dx * gx + dy * gy) / d;
    if (front < 0.2) continue; // nobody alongside or behind
    const w = ((8 - d) / 8) * (1 + front);
    const side = dx * nx + dy * ny;
    const away = Math.abs(side) > 0.3 ? -Math.sign(side) : (p.y * ny > 0 ? -1 : 1); // straight ahead: go infield
    lat += away * w * (1 - Math.min(1, Math.abs(side) / 3) * 0.5);
    slow += w * 0.25;
  }
  let ax = gx * Math.max(0.35, 1 - slow) + nx * lat * 1.2;
  let ay = gy * Math.max(0.35, 1 - slow) + ny * lat * 1.2;
  if (Math.abs(p.y) > HW - 6) ay -= Math.sign(p.y) * (Math.abs(p.y) - (HW - 6)) * 0.35;
  if (Math.abs(p.x) > HL - 3) ax -= Math.sign(p.x) * 0.8;
  return Math.atan2(ay, ax);
}

function nearestOpponent(m, q) {
  let best = null, bd = Infinity;
  for (const id of m.teams[1 - q.team].players) { const o = m.players[id]; const d = Math.hypot(o.x - q.x, o.y - q.y); if (d < bd) { bd = d; best = o; } }
  return best;
}

function laneRisk(m, p, tx, ty) {
  const O = m.teams[1 - p.team];
  const d = Math.hypot(tx - p.x, ty - p.y);
  const v0 = groundSpeedFor(d, 6);
  let risk = 0;
  let nearT = Infinity;
  for (const id of O.players) {
    const o = m.players[id];
    const s = segDist(o.x, o.y, p.x, p.y, tx, ty);
    const tb = groundTimeFor(Math.max(0.1, s.t * d), v0);
    const to = Math.max(0, s.d - 0.8) / 7 + 0.18;
    if (to < tb) risk = Math.max(risk, clamp(0.4 + (tb - to) * 1.5, 0, 1.2));
    nearT = Math.min(nearT, Math.hypot(o.x - tx, o.y - ty));
  }
  if (nearT < 2.2) risk = Math.max(risk, 0.55 - nearT * 0.2);
  return risk;
}

function spaceAhead(m, p) {
  const T = m.teams[p.team];
  const O = m.teams[1 - p.team];
  let best = 14;
  for (const id of O.players) {
    const o = m.players[id];
    const dx = o.x - p.x, dy = o.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > 14) continue;
    if ((dx * T.dir) / (d || 1) > 0.35) best = Math.min(best, d);
  }
  return best;
}

function decide(m, p) {
  const T = m.teams[p.team];
  const b = m.ball;
  const dir = T.dir;
  const gx = dir * HL;
  const press = act.nearestOpponentDist(m, p);
  const fx = toFx(T, p.x);
  const noise = m.decisionNoise(p.team);
  const opts = [];

  // Shoot
  const dG = Math.hypot(gx - p.x, p.y);
  if (dG < 30 && fx > 0.6) {
    const a1 = Math.atan2(-GOAL_HW - p.y, gx - p.x), a2 = Math.atan2(GOAL_HW - p.y, gx - p.x);
    const span = Math.abs(angDiff(a1, a2));
    let xg = clamp(1.15 - dG / 23, 0, 1) * clamp(span / 0.38, 0.15, 1);
    for (const id of m.teams[1 - p.team].players) {
      const o = m.players[id];
      if (o.role === 'GK') continue;
      if (segDist(o.x, o.y, p.x, p.y, gx, 0).d < 1.1) xg *= 0.6;
    }
    const gk = m.players[m.teams[1 - p.team].keeper];
    // Aim at a spot away from the keeper, by pointing the stick at it (read through the shot cone).
    const ty = (gk.y > 0 ? -1 : 1) * (0.3 + m.rand() * 0.6) * GOAL_HW;
    const ax = gx - p.x, ay = ty - p.y, al = Math.hypot(ax, ay) || 1;
    opts.push({ type: 'shoot', score: xg * 1.3 + (dG < 12 ? 0.25 : 0) - 0.05, power: clamp(0.42 + dG * 0.006 + gauss(m.rand) * 0.05, 0.32, 0.74), dx: ax / al, dy: ay / al });
    // Keeper well off his line: chip him.
    const gkOut = Math.abs(gx - gk.x);
    if (gkOut > 5 && dG > 10 && dG < 26 && Math.hypot(gk.x - p.x, gk.y - p.y) > 4) {
      opts.push({ type: 'shoot', chipShot: true, score: 0.3 + Math.min(gkOut - 5, 6) * 0.06 - dG * 0.004, power: 0.3 + m.rand() * 0.3, dx: ax / al, dy: ay / al });
    }
  }

  // Passes
  for (const id of T.players) {
    if (id === p.id) continue;
    const q = m.players[id];
    if (q.state !== 'normal') continue;
    if (q.role === 'GK' && !(press < 3 && fx < 0.3)) continue;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < 4 || d > 42) continue;
    const qfx = toFx(T, q.x);
    if (qfx > T.offLine + 0.004 && qfx > 0.5 && m.rand() > 0.15 * (2 - m.cpuLevel(p.team))) continue;
    const prog = (q.x - p.x) * dir;
    const open = act.nearestOpponentDist(m, q);
    const risk = laneRisk(m, p, q.x, q.y);
    const inBox = Math.abs(q.x - gx) < PITCH.BOX_D && Math.abs(q.y) < PITCH.BOX_HW;
    let s = 0.2 + prog * 0.02 + Math.min(open, 8) * 0.045 - risk * 1.5 - (d > 30 ? 0.12 : 0) + (inBox ? 0.15 : 0) + T.style.tempo * 0.05;
    if (q.role === 'GK') s -= 0.25;
    if (prog < -5 && fx > 0.55) s -= 0.1;
    opts.push({ type: 'pass', mate: q.id, score: s, power: clamp((d - 5) / 30, 0.1, 1) });
    if (d > 16 && risk > 0.3 && open > 3) {
      // A defender within about 10 m of him gets across to attack the ball in the air while it
      // hangs: only worth it with room to spare, or a clear edge in the air over that man.
      const marker = nearestOpponent(m, q);
      const contest = open < 11 && marker ? (11 - open) * 0.06 - (aerialPower(q) - aerialPower(marker)) * 0.006 : 0;
      opts.push({ type: 'lob', mate: q.id, score: 0.1 + prog * 0.018 + Math.min(open, 8) * 0.04 - 0.15 + T.style.direct * 0.12 - Math.max(0, contest), power: clamp((d - 16) / 42, 0, 1) });
    }
    // Through ball for runners
    if ((q.role === 'FWD' || q.role === 'MID') && qfx > fx - 0.05 && qfx <= T.offLine + 0.004) {
      const lead = 9 + m.rand() * 4;
      const tx = clamp(q.x + dir * lead, -HL + 3, HL - 3), ty = clamp(q.y * 0.9, -HW + 3, HW - 3);
      const oppNear = act.nearestOpponentDist(m, q, tx, ty);
      const myT = Math.hypot(tx - q.x, ty - q.y);
      if (oppNear > myT * 0.85 && toFx(T, tx) < 0.97) {
        const r = laneRisk(m, p, tx, ty);
        const pr = (tx - p.x) * dir;
        opts.push({ type: 'through', mate: q.id, score: 0.22 + pr * 0.022 - r + (q.runT > 0 ? 0.15 : 0), power: clamp((myT - 4) / 13, 0.1, 1) * act.THROUGH_FULL, dx: tx - p.x, dy: ty - p.y });
      }
    }
  }

  // Cross
  if (act.isCrossPosition(m, p)) {
    let n = 0;
    for (const id of T.players) {
      const q = m.players[id];
      if (Math.abs(q.x - gx) < PITCH.BOX_D && Math.abs(q.y) < PITCH.BOX_HW) n++;
    }
    if (n) opts.push({ type: 'lob', score: 0.18 + n * 0.12 - (press < 2 ? 0.05 : 0), power: [0.25, 0.55, 0.85][Math.floor(m.rand() * 3)], dx: 0, dy: 0 });
  }

  // Dribble
  const space = spaceAhead(m, p);
  let ds = 0.2 + clamp((space - 3) / 10, -0.3, 0.3) + (p.a.dri - 70) * 0.008 - (press < 1.8 ? 0.25 : 0) + (p.possT < 0.5 ? 0.18 : 0);
  if (fx > 0.86 && Math.abs(p.y) < 12) ds -= 0.15;
  if (p.role === 'GK') ds -= 0.5;
  opts.push({ type: 'dribble', score: ds, sprint: space > 6 });

  let best = opts[opts.length - 1], bs = -Infinity;
  for (const o of opts) {
    const s = o.score + gauss(m.rand) * noise;
    if (s > bs) { bs = s; best = o; }
  }
  void b;
  return best;
}

// --- Goalkeepers -----------------------------------------------------------------------------

function shotIncoming(m, T) {
  const b = m.ball;
  if (b.owner >= 0) return null;
  const toward = -T.dir;
  if (b.vx * toward < 4 || Math.hypot(b.vx, b.vy) < 6) return null;
  const goalLine = HL - 0.15;
  for (const s of m.ballPath) {
    if (s.x * toward >= goalLine) {
      if (Math.abs(s.y) < GOAL_HW + 0.7 && s.z < PITCH.GOAL_H + 0.4) return s;
      return null;
    }
  }
  return null;
}

function planSave(m, gk, T, cross) {
  const b = m.ball;
  const toward = -T.dir;
  const kx = gk.x * toward;
  let pt = null;
  for (const s of m.ballPath) { if (s.x * toward >= kx - 0.1) { pt = s; break; } }
  if (!pt) pt = cross;
  const dy = pt.y - gk.y, dz = pt.z;
  const speed = Math.hypot(b.vx, b.vy, b.vz);
  const g = gk.a.gk;
  const reaction = (0.3 - g * 0.0012) * m.gkReactMul(T.index);
  const tAvail = pt.t - reaction;
  // Lateral reach: about 1 m standing, up to about 3 m at full stretch after a dive of ~0.5 s.
  const diveSpeed = 3.7 + g * 0.012;
  const maxDive = 2.35 + g * 0.008;
  const reach = tAvail > 0 ? Math.min(maxDive, 0.9 + diveSpeed * tAvail) : 0.7;
  // Over his head where he stands (a chip, a looping header): he has to turn and get back to where
  // it drops within his reach, backpedalling slower than he sprints, and claw it away or, now and
  // then, catch it over his shoulder.
  const gkReach = 2.35 + g * 0.006;
  const behind = b.x * toward > kx + 0.3; // already past him
  if (!(m.penalty && m.penalty.active) && (pt.z > gkReach || behind)) {
    let back = null;
    for (const s of m.ballPath) if ((behind || s.t > pt.t) && s.x * toward >= kx + 0.3 && s.x * toward <= HL - 0.1 && s.z <= gkReach) { back = s; break; }
    if (!back) { gk.savePlan = null; return; }
    const dist = Math.hypot(back.x - gk.x, back.y - gk.y);
    const tNeed = reaction + 0.3 + Math.max(0, dist - 1.2) / (4.2 + g * 0.01);
    const margin = back.t - tNeed;
    const ok = margin > 0 && m.rand() < clamp(0.3 + margin * 0.7 + (g - 70) * 0.01, 0.08, 0.8);
    gk.savePlan = { t: back.t, x: back.x, y: back.y, z: back.z, success: ok, catch: ok && m.rand() < 0.3, seq: m.touchSeq, aimAt: back.y, reach, dive: false, retreat: true, diveDur: 0.3 };
    return;
  }
  let success, aimAt = pt.y;
  if (m.penalty && m.penalty.active) {
    // CPU keepers sometimes read the taker; human keepers dive where the stick was held.
    if (!m.isHuman(T.index) && !m.penalty.read) {
      m.penalty.read = true;
      if (m.rand() < g * 0.0035) m.penalty.dive = Math.abs(pt.y) < 0.9 ? 0 : Math.sign(pt.y);
    }
    const diveY = m.penalty.dive * 2.4;
    aimAt = diveY;
    success = Math.abs(pt.y - diveY) < 0.9 + g * 0.006 && pt.z < 2.2 && m.rand() < 0.78;
  } else {
    const need = Math.hypot(Math.abs(dy), Math.max(0, dz - 1.75));
    const margin = reach - need;
    const pSave = margin > 0
      ? clamp(0.4 + margin * 0.5 + (g - 70) * 0.01 - Math.max(0, speed - 20) * 0.025, 0.12, 0.96)
      : margin > -0.25 ? 0.06 : 0;
    success = m.rand() < pSave;
  }
  const catchIt = success && speed < 15 + g * 0.1 && Math.abs(dy) < 1.6 && dz < 2.0 && m.rand() < 0.5 + g * 0.004;
  gk.savePlan = { t: pt.t, x: pt.x, y: pt.y, z: pt.z, success, catch: catchIt, seq: m.touchSeq, aimAt, reach, dive: false };
  const lat = aimAt - gk.y;
  gk.savePlan.dive = Math.abs(lat) > 0.9 || dz > 1.9;
  gk.savePlan.diveDur = clamp(0.3 + Math.abs(lat) * 0.05 + Math.max(0, dz - 1.5) * 0.08, 0.3, 0.48);
  gk.diveDir = Math.sign(lat) || 1;
  gk.diveH = clamp(dz - 0.4, 0.2, 1.6);
}

// Between the shot and the dive: set, then shuffle across on the line of the ball (no more than a
// couple of metres a second), and go only in the last moment, so the dive itself is short and
// sharp rather than a long slide across the six-yard box.
function keeperSet(m, gk, plan) {
  if (plan.retreat) {
    // Back-pedalling toward where it drops, eyes on the ball.
    const dx = plan.x - gk.x, dy = plan.y - gk.y, d = Math.hypot(dx, dy) || 1;
    const sp = Math.min(4.2 + gk.a.gk * 0.01, d * 3);
    gk.dvx = (dx / d) * sp; gk.dvy = (dy / d) * sp;
    gk.face = Math.atan2(m.ball.y - gk.y, m.ball.x - gk.x);
    return;
  }
  if (plan.dive && plan.t <= plan.diveDur + 0.02) { startDive(m, gk, plan); return; }
  const tx = plan.x, ty = plan.dive ? plan.aimAt : plan.y;
  if (!plan.dive) { seek(gk, tx, ty, { sprint: true, arrive: false }); return; }
  const dx = tx - gk.x, dy = ty - gk.y;
  const step = 2.2 + gk.a.gk * 0.01;
  gk.dvx = clamp(dx * 3, -step, step);
  gk.dvy = clamp(dy * 3, -step, step);
  gk.face = Math.atan2(m.ball.y - gk.y, m.ball.x - gk.x);
}

function startDive(m, gk, plan) {
  const T = m.teams[gk.team];
  const dur = Math.max(0.16, Math.min(plan.diveDur, plan.t));
  // Across to the ball if he gets there, as far as he can reach if he doesn't.
  const lat = plan.aimAt - gk.y;
  const go = plan.success ? lat : Math.sign(lat) * Math.min(Math.abs(lat), Math.max(0.6, plan.reach * 0.75));
  gk.state = 'dive';
  gk.diveDur = dur; gk.diveEl = 0;
  gk.stateT = dur + 0.7; // in the air, then down on the grass for a moment
  gk.vx = clamp((plan.x - gk.x) / dur + T.dir * 1.4, -4, 4); // a little forward, attacking it
  gk.vy = clamp(go / dur, -9, 9);
  gk.diveDir = Math.sign(lat) || 1;
}

export function resolveSave(m, gk) {
  const plan = gk.savePlan;
  const b = m.ball;
  plan.t -= DT;
  if (plan.seq !== m.touchSeq || b.owner >= 0) { gk.savePlan = null; return; }
  const near = Math.hypot(b.x - plan.x, b.y - plan.y, b.z - plan.z) < 1.2;
  if (plan.t > 0.02 && !near) return;
  gk.savePlan = null;
  if (!plan.success) return;
  const T = m.teams[gk.team];
  if (m.lastShot && m.lastShot.team !== gk.team) { m.teams[m.lastShot.team].stats.onTarget++; m.lastShot = null; }
  if (plan.catch) {
    m.possess(gk, false, true);
    m.emit('save');
    m.say('save', gk);
    return;
  }
  // Parry: back into play, or tipped round the post / over the bar for a corner.
  const side = Math.sign(b.y - gk.y) || (m.rand() < 0.5 ? -1 : 1);
  const s = Math.hypot(b.vx, b.vy);
  if (m.rand() < 0.4) {
    const over = plan.z > 1.6;
    m.releaseBall(gk, b.vx * 0.35, over ? b.vy * 0.3 : side * (4 + m.rand() * 3), over ? 4 + m.rand() * 2 : 0.5 + m.rand());
  } else {
    // Palmed away toward the side he dived, out of the danger area where he can.
    const away = clamp((gk.a.gk - 60) / 35, 0, 1);
    const vx = T.dir * (1.5 + m.rand() * 3);
    const vy = side * (5 + m.rand() * 4 + away * 3) + b.vy * 0.15;
    m.releaseBall(gk, vx * (s > 20 ? 1.2 : 1), vy, 1 + m.rand() * 2.5);
  }
  gk.kickCd = 0.5;
  m.emit('save');
  m.say('save', gk);
}

export function keeper(m, gk) {
  const T = m.teams[gk.team];
  const b = m.ball;
  const gx = -T.dir * HL;
  if (b.owner === gk.id) {
    if (b.hands) keeperHold(m, gk); else carrier(m, gk);
    return;
  }
  if (gk.state !== 'normal') return;
  if (gk.savePlan) { keeperSet(m, gk, gk.savePlan); return; }
  if (m.phase === PHASE.PLAY) {
    const shot = shotIncoming(m, T);
    if (shot) { planSave(m, gk, T, shot); return; }
  }
  if (m.phase !== PHASE.PLAY) { positionKeeper(m, gk, T, gx); return; }
  if (b.owner < 0) {
    if (m.chaser[T.index] === gk.id && m.chasePt[T.index]) {
      const pt = m.chasePt[T.index];
      seek(gk, pt.x, pt.y, { sprint: true, arrive: false });
      return;
    }
    const sw = sweepPoint(m, gk, T, gx);
    if (sw) { seek(gk, sw.x, sw.y, { sprint: true, arrive: false }); return; }
  }
  if (b.owner >= 0 && !b.hands) {
    const c = m.players[b.owner];
    if (c.team !== gk.team) {
      const dGoal = Math.hypot(c.x - gx, c.y);
      const dGk = Math.hypot(b.x - gk.x, b.y - gk.y);
      const through = dGoal < 30 && Math.abs(c.y) < 22 && clearRun(m, T, c, gx);
      // Charge and go to ground: when told to (△), when he's close, or when the striker's touch
      // runs away from him.
      const box = inOwnBox(T, b.x, b.y);
      // In his box and bearing down on goal, he comes for it whether or not defenders are around.
      const charge = (T.gkRush && m.isHuman(T.index))
        || (through && (dGk < 3 || dGoal < 9 || (c.touchExt > 0.3 && dGk < 6)))
        || (box && (dGoal < 10 || dGk < 3.5));
      if (charge) {
        const d = seek(gk, b.x, b.y, { sprint: true, arrive: false });
        // Inside the box he goes down at the ball's feet; outside it, a standing challenge.
        if (box && d < 2.6 && m.rand() < 7 * DT) act.smother(m, gk, c);
        else if (!box && d < 1.6 && m.rand() < 5 * DT) act.tryTackle(m, gk, c);
        return;
      }
      if (through) { narrowAngle(gk, b, gx, dGoal); return; }
    }
  }
  positionKeeper(m, gk, T, gx);
}

// Striker through on goal: come off the line along the ball-goal line to cut down the angle,
// further out the closer he gets, without committing too early.
function narrowAngle(gk, b, gx, dGoal) {
  const vx = b.x - gx, vy = b.y;
  const dl = Math.hypot(vx, vy) || 1;
  const r = clamp(Math.min(1.5 + (30 - dGoal) * 0.3, dl - 3.5), 1.2, 6.5);
  seek(gk, gx + (vx / dl) * r, (vy / dl) * r, { sprint: true });
}

// A loose ball running toward his goal that he can reach well before any opponent, and before
// his own defenders: come off his line for it (outside the box he plays it with his feet).
function sweepPoint(m, gk, T, gx) {
  const O = m.teams[1 - T.index];
  const sp = sprintSpeed(gk) * 0.95;
  for (const s of m.ballPath) {
    if (Math.hypot(s.x - gx, s.y) > 26) continue;
    if (s.z > (inOwnBox(T, s.x, s.y) ? 2.4 : 1.0)) continue;
    const tk = Math.max(0, Math.hypot(s.x - gk.x, s.y - gk.y) - 0.7) / sp;
    if (tk > s.t) continue;
    let to = Infinity;
    for (const id of O.players) {
      const o = m.players[id];
      to = Math.min(to, Math.max(0, Math.hypot(s.x - o.x, s.y - o.y) - 0.7) / (sprintSpeed(o) * 0.95));
    }
    const mate = m.chaser[T.index] >= 0 && m.chaser[T.index] !== gk.id ? m.chaseT[T.index] : Infinity;
    if (Math.max(tk, s.t) + 0.35 < Math.max(to, s.t) && mate > s.t + 0.25) return s;
  }
  return null;
}

function clearRun(m, T, c, gx) {
  for (const id of T.players) {
    const p = m.players[id];
    if (p.role === 'GK') continue;
    if (segDist(p.x, p.y, c.x, c.y, gx, 0).d < 2.0) return false;
  }
  return true;
}

function positionKeeper(m, gk, T, gx) {
  const b = m.ball;
  const vx = b.x - gx, vy = b.y;
  const dl = Math.hypot(vx, vy) || 1;
  const r = clamp(0.8 + dl * 0.07, 0.8, 4.5);
  const tx = gx + (vx / dl) * r;
  const ty = clamp((vy / dl) * r, -GOAL_HW - 0.4, GOAL_HW + 0.4);
  seek(gk, tx, ty, { sprint: Math.hypot(tx - gk.x, ty - gk.y) > 3 });
}

export function keeperHold(m, gk) {
  gk.dvx = 0; gk.dvy = 0;
  gk.holdT += DT;
  const T = m.teams[gk.team];
  gk.face = Math.atan2(0, T.dir);
  if (m.isHuman(gk.team) && gk.holdT < 2.5) return;
  if (gk.holdT < 1.4 || gk.pending) return;
  // Throw to an open defender, otherwise kick long.
  let best = null, bs = -Infinity;
  for (const id of T.players) {
    const q = m.players[id];
    if (q.role === 'GK' || q.state !== 'normal') continue;
    const d = Math.hypot(q.x - gk.x, q.y - gk.y);
    if (d > 32) continue;
    const open = act.nearestOpponentDist(m, q);
    const s = open - d * 0.12 - laneRisk(m, gk, q.x, q.y) * 6;
    if (s > bs) { bs = s; best = q; }
  }
  if (best && bs > 3 && m.rand() > T.style.direct * 0.6) {
    act.startKick(m, gk, 'pass', 0.4, 0, 0, { mate: best.id });
  } else {
    const fwd = T.players.map((id) => m.players[id]).filter((q) => q.role === 'FWD' || q.pos === 'AM')
      .sort((a, z) => act.nearestOpponentDist(m, z) - act.nearestOpponentDist(m, a))[0];
    act.startKick(m, gk, 'lob', 0.8, T.dir, 0, { mate: fwd ? fwd.id : null });
  }
}

// --- Set pieces ------------------------------------------------------------------------------

export function restartDecision(m) {
  const R = m.restart;
  const p = m.players[R.taker];
  const T = m.teams[p.team];
  const dir = T.dir;
  const mates = T.players.map((id) => m.players[id]).filter((q) => q.id !== p.id && q.role !== 'GK');
  const byOpen = (list) => list.map((q) => [q, act.nearestOpponentDist(m, q) - Math.hypot(q.x - p.x, q.y - p.y) * 0.15])
    .sort((a, z) => z[1] - a[1]).map((x) => x[0]);
  const o = { restart: R.type, instant: true };
  switch (R.type) {
    case 'kickoff': {
      const q = mates.filter((x) => x.role === 'MID').sort((a, z) => Math.hypot(a.x, a.y) - Math.hypot(z.x, z.y))[0];
      return act.startKick(m, p, 'pass', 0.3, -dir, 0, { ...o, mate: q.id });
    }
    case 'throw': {
      const q = byOpen(mates.filter((x) => Math.hypot(x.x - p.x, x.y - p.y) < 22))[0] || mates[0];
      return act.startKick(m, p, 'pass', 0.5, 0, 0, { ...o, mate: q.id });
    }
    case 'corner': {
      if (m.rand() < 0.78) return act.startKick(m, p, 'lob', [0.25, 0.55, 0.85][Math.floor(m.rand() * 3)], 0, 0, o);
      const q = mates.sort((a, z) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(z.x - p.x, z.y - p.y))[0];
      return act.startKick(m, p, 'pass', 0.3, 0, 0, { ...o, mate: q.id });
    }
    case 'goalkick': {
      // Short only to a man who's free with a clear lane to him (the same test the keeper uses
      // in open play); otherwise long, to whoever has the most room where it comes down and the
      // edge in the air over the nearest opponent.
      let short = null, ss = -Infinity;
      for (const q of mates) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d > 32) continue;
        const sc = act.nearestOpponentDist(m, q) - d * 0.12 - laneRisk(m, p, q.x, q.y) * 6;
        if (sc > ss) { ss = sc; short = q; }
      }
      if (short && ss > 3 && m.rand() > T.style.direct * 0.6) return act.startKick(m, p, 'pass', 0.4, 0, 0, { ...o, mate: short.id });
      const O = m.teams[1 - p.team].players.map((id) => m.players[id]).filter((q) => q.role !== 'GK');
      let long = null, ls = -Infinity;
      for (const q of mates) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < 22 || d > 62) continue;
        let near = null, nd = Infinity;
        for (const r of O) { const e = Math.hypot(r.x - q.x, r.y - q.y); if (e < nd) { nd = e; near = r; } }
        const sc = Math.min(nd, 9) * 0.6 + (near ? (aerialPower(q) - aerialPower(near)) * 0.06 : 2) - Math.abs(d - 42) * 0.03;
        if (sc > ls) { ls = sc; long = q; }
      }
      long = long || byOpen(mates.filter((x) => x.role !== 'DEF'))[0];
      return act.startKick(m, p, 'lob', 0.8, dir, 0, { ...o, mate: long.id });
    }
    case 'penalty': {
      return act.startKick(m, p, 'shoot', 0.45 + m.rand() * 0.25, dir, (m.rand() < 0.5 ? -1 : 1) * (m.rand() < 0.25 ? 0 : 1), o);
    }
    case 'freekick': {
      const gx = dir * HL;
      const dG = Math.hypot(gx - p.x, p.y);
      if (R.direct && dG < 28 && Math.abs(p.y) < 16) {
        return act.startKick(m, p, 'shoot', clamp(0.48 + dG * 0.004, 0.45, 0.62), dir, m.rand() < 0.5 ? -1 : 1, o);
      }
      if (toFx(T, p.x) > 0.66) {
        const q = mates.filter((x) => Math.abs(x.x - gx) < 18).sort((a, z) => Math.abs(a.y) - Math.abs(z.y))[0];
        if (q) return act.startKick(m, p, 'lob', 0.6, 0, 0, { ...o, mate: q.id });
      }
      const q = byOpen(mates.filter((x) => Math.hypot(x.x - p.x, x.y - p.y) < 30 && (x.x - p.x) * dir > -8))[0] || mates[0];
      return act.startKick(m, p, 'pass', 0.5, 0, 0, { ...o, mate: q.id });
    }
  }
  return false;
}
