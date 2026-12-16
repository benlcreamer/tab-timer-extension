// On-ball actions: assisted pass targeting, kicks, shots, headers, tackles.
// Every function takes the Match `m` as first argument and mutates it.

import { PITCH, PHYS, ANIM, BTN, CHARGE_FULL, DT, STRIKE } from '../constants.js';
import { clamp, angDiff, normAng, gauss, segDist } from '../util.js';
import { groundSpeedFor, groundTimeFor, groundDist, airSpeedFor, airTimeFor, launchVz } from './physics.js';

const { HL, HW, GOAL_HW } = PITCH;
const G = PHYS.G;

// ---------------------------------------------------------------------------------------------
// Helpers

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function nearestOpponentDist(m, p, x = p.x, y = p.y) {
  let best = Infinity;
  for (const o of m.teams[1 - p.team].players) {
    const q = m.players[o];
    const d = Math.hypot(q.x - x, q.y - y);
    if (d < best) best = d;
  }
  return best;
}

function inputAngle(p, dx, dy) {
  return Math.hypot(dx, dy) > 0.25 ? Math.atan2(dy, dx) : p.face;
}

function clampToPitch(pt, margin = 1.2) {
  pt.x = clamp(pt.x, -HL + margin, HL - margin);
  pt.y = clamp(pt.y, -HW + margin, HW - margin);
  return pt;
}

// Assisted target selection. Short passes (✕) have no gauge: the teammate most in line with the
// stick wins, nearer ones slightly preferred. Lobbed and through balls use the gauge to choose
// between near and far targets in that direction.
// Short pass (✕): teammates in the stick direction, nearest first. A tap goes to the first; the
// longer ✕ is held, the further down the list it goes (one step at each of these hold times, in
// seconds). Shared with the client, which marks the chosen receiver while ✕ is held.
export const PASS_RANK_AT = [0.2, 0.42, 0.65];
export function passRank(holdSec) {
  let r = 0;
  for (const t of PASS_RANK_AT) if (holdSec >= t) r++;
  return r;
}
// players: [{ id, team, x, y, down, gk }]
export function passCandidates(players, passer, ang) {
  for (const cone of [0.8, 1.35]) {
    const list = [];
    for (const q of players) {
      if (q.team !== passer.team || q.id === passer.id || q.down) continue;
      const dx = q.x - passer.x, dy = q.y - passer.y;
      const d = Math.hypot(dx, dy);
      if (d < 2.5) continue;
      const a = Math.abs(angDiff(ang, Math.atan2(dy, dx)));
      if (a > cone) continue;
      list.push({ q, key: d * (1 + a * 0.5) + (q.gk ? 30 : 0) });
    }
    if (list.length) return list.sort((u, v) => u.key - v.key).map((e) => e.q);
  }
  return [];
}
export const passAngle = (face, dx, dy) => (Math.hypot(dx, dy) > 0.25 ? Math.atan2(dy, dx) : face);

function passByRank(m, p, ang, power) {
  const list = passCandidates(m.players.map((q) => ({ id: q.id, team: q.team, x: q.x, y: q.y, down: q.state === 'down', gk: q.role === 'GK' })), p, ang);
  if (!list.length) return null;
  const rank = passRank(power * CHARGE_FULL[BTN.PASS]);
  return m.players[list[Math.min(rank, list.length - 1)].id];
}

// Through balls: the stick picks the runner. Each teammate is judged by where he'll be in a
// moment (so pointing just in front of a man running in behind picks him), the stick's angle
// counting far more than distance, and men making forward runs preferred. Pure, so the client
// can mark the same man while △ is held. players: [{ id, team, x, y, vx, vy, down, gk }]
export function throughCandidate(players, passer, dir, ang, power = 0.5) {
  // A tap looks to the man nearby (level with you, say); more gauge looks further afield.
  const pref = 8 + clamp(power / THROUGH_FULL, 0, 1) * 14;
  for (const cone of [0.7, 1.4]) {
    let best = null, bs = Infinity;
    for (const q of players) {
      if (q.team !== passer.team || q.id === passer.id || q.down || q.gk) continue;
      const px = q.x + (q.vx || 0) * 0.6, py = q.y + (q.vy || 0) * 0.6;
      const dx = px - passer.x, dy = py - passer.y, d = Math.hypot(dx, dy);
      if (d < 3) continue;
      const a = Math.abs(angDiff(ang, Math.atan2(dy, dx)));
      if (a > cone) continue;
      const fwd = ((q.vx || 0) * dir) / 8;
      const score = a * 3 + Math.abs(d - pref) / 25 + ((q.x - passer.x) * dir < -2 ? 0.8 : 0) - clamp(fwd, 0, 0.3);
      if (score < bs) { bs = score; best = q; }
    }
    if (best) return best.id;
  }
  return -1;
}

export function selectMate(m, p, ang, power, mode) {
  if (mode === 'through') {
    const id = throughCandidate(m.players.map((q) => ({ id: q.id, team: q.team, x: q.x, y: q.y, vx: q.vx, vy: q.vy, down: q.state === 'down', gk: q.role === 'GK' })), p, m.teams[p.team].dir, ang, power);
    return id >= 0 ? m.players[id] : null;
  }
  // Through balls: the stick picks the runner (power only sets how far ahead of him it goes).
  const pref = mode === 'lob' ? 16 + power * 42 : mode === 'through' ? 18 : 13;
  const T = m.teams[p.team];
  let best = null, bestScore = Infinity;
  for (const cone of [0.8, 1.35]) {
    for (const id of T.players) {
      if (id === p.id) continue;
      const q = m.players[id];
      if (q.state === 'down') continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 3) continue;
      const a = Math.abs(angDiff(ang, Math.atan2(dy, dx)));
      if (a > cone) continue;
      let score = mode === 'pass'
        ? a * 2.0 + Math.abs(d - pref) / 45 + Math.max(0, d - 32) * 0.04
        : a * 1.7 + (Math.abs(d - pref) / (pref + 6)) * 1.1;
      if (q.role === 'GK') score += mode === 'pass' ? 0.6 : 3;
      if (mode === 'through') score -= clamp(((q.x - p.x) * T.dir) / 30, -0.3, 0.4);
      if (score < bestScore) { bestScore = score; best = q; }
    }
    if (best) break;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Starting a kick. Targets are picked on release (like the real thing); the strike itself
// happens after a short wind-up during which the player turns to face the kick.

export function startKick(m, p, type, power, dx, dy, opts = {}) {
  if (p.pending || m.ball.owner !== p.id) return false;
  power = clamp(power, 0, 1);
  const ang = inputAngle(p, dx, dy);
  const plan = { type, power, ang, dx, dy, first: !!opts.first, restart: opts.restart || null, mate: -1, chip: type === 'through' && !!opts.chip, chipShot: type === 'shoot' && !!opts.chipShot && opts.restart !== 'penalty' };

  if (type === 'pass' || type === 'through' || type === 'lob') {
    const mode = type === 'lob' ? 'lob' : type;
    if (type === 'lob' && isCrossPosition(m, p)) plan.type = 'cross';
    else {
      const mate = opts.mate != null ? m.players[opts.mate]
        : type === 'pass' ? passByRank(m, p, ang, power) : selectMate(m, p, ang, power, mode);
      if (mate) plan.mate = mate.id;
    }
  }
  if (opts.target) plan.target = opts.target;

  // Wind-up grows with how far the player must turn and with the kind of kick.
  if (plan.type === 'shoot' && !opts.restart) plan.aimY = shotAimY(m.teams[p.team].dir, m.ball.x, m.ball.y, dx, dy, p.face);
  const kickAng = plan.type === 'shoot' ? (plan.aimY != null ? Math.atan2(plan.aimY - m.ball.y, m.teams[p.team].dir * HL - m.ball.x) : angleToGoal(m, p)) : plan.mate >= 0 ? Math.atan2(m.players[plan.mate].y - p.y, m.players[plan.mate].x - p.x) : ang;
  const turn = Math.abs(angDiff(p.face, kickAng)) / Math.PI;
  // Wind-ups long enough that the back-lift shows before contact.
  const base = { pass: 0.08, through: 0.09, lob: 0.12, cross: 0.12, shoot: 0.14 }[plan.type];
  plan.t = opts.instant ? 0 : (opts.first ? 0.02 : plan.chip ? 0.12 : base) + turn * 0.22;
  plan.t0 = plan.t;
  plan.kickAng = kickAng;
  // How it's struck (for the animation) and with which foot.
  const dMate = plan.mate >= 0 ? Math.hypot(m.players[plan.mate].x - p.x, m.players[plan.mate].y - p.y) : 14;
  plan.vis = plan.chipShot ? STRIKE.CHIP : plan.type === 'shoot' ? (m.ball.z > 0.35 ? STRIKE.VOLLEY : plan.power < 0.4 && !opts.restart ? STRIKE.SIDE : STRIKE.LACES)
    : plan.type === 'cross' ? STRIKE.WHIP
    : plan.type === 'lob' ? (m.ball.hands && p.role === 'GK' ? STRIKE.VOLLEY : STRIKE.LOFT)
    : plan.type === 'through' ? (plan.chip ? STRIKE.CHIP : plan.power > 0.5 ? STRIKE.DRIVEN : STRIKE.SIDE)
    : dMate > 24 ? STRIKE.DRIVEN : STRIKE.SIDE;
  plan.foot = plan.type === 'shoot' && !opts.restart ? shootingFoot(m, p) : strikeFoot(p, angDiff(p.face, kickAng));
  p.pending = plan;
  return true;
}

// Finishing cone: where on the goal line a shot is aimed. The stick (or, with it released, the way
// the player faces) is read relative to the line to the middle of the goal: straight at goal aims
// at the middle, about 40 degrees either side (or more) aims just inside that post, and everything
// in between is spread across the mouth. Shared with the client, which draws the aim.
export const SHOT_INSET = 0.55;
export function shotAimY(dir, bx, by, dx, dy, face) {
  const gx = dir * HL;
  const ang = Math.hypot(dx, dy) > 0.3 ? Math.atan2(dy, dx) : face;
  const ex = gx - bx;
  const a0 = Math.atan2(-by, ex);
  const inner = GOAL_HW - SHOT_INSET;
  const dA = angDiff(a0, Math.atan2(inner - by, ex)), dB = angDiff(a0, Math.atan2(-inner - by, ex));
  const t = clamp(angDiff(a0, ang) / 0.7, -1, 1);
  const a = a0 + Math.abs(t) * (t > 0 ? (dA > 0 ? dA : dB) : (dA < 0 ? dA : dB));
  return clamp(by + ex * Math.tan(a), -inner, inner);
}

const sprintOf = (p) => 6.3 + p.a.spd * 0.03;

// How contestable a through ball to pt is: 1 if an opponent reaches the spot before the runner
// (with a little to spare) or can step into the ball's path on the way, scaled down as the margin
// grows. 0 means it's the runner's; above 1, how badly it's lost (so the least bad option wins).
// Ground pass pace on arrival: firm, so it's at the man before a defender can step across, but
// still within a first touch. Through balls get THROUGH_EXTRA on top, so over the same distance
// they always leave the foot quicker than a pass.
export const passArrive = (d) => clamp(12 + d * 0.1, 12.5, 15);
export const THROUGH_EXTRA = 2.5;

// Through ball pace: fizzed in at a pass's arrival pace plus THROUGH_EXTRA, unless that gets it to
// the spot so far ahead of the runner that he can never catch it; then just quick enough to be
// there a moment before him.
// Never slower than a pass to his feet plus THROUGH_EXTRA, so △ always leaves the foot quicker
// than ✕ to the same man; if that beats him to the spot he takes it in his stride further on.
// How far a ball played from (sx, sy) through pt can run before it crosses a touchline or byline.
function roomAlong(sx, sy, pt, touchOnly = false) {
  const dx = pt.x - sx, dy = pt.y - sy, d = Math.hypot(dx, dy) || 1;
  const ux = dx / d, uy = dy / d;
  let t = Infinity;
  if (!touchOnly) { if (ux > 1e-6) t = Math.min(t, (HL - sx) / ux); else if (ux < -1e-6) t = Math.min(t, (-HL - sx) / ux); }
  if (uy > 1e-6) t = Math.min(t, (HW - sy) / uy); else if (uy < -1e-6) t = Math.min(t, (-HW - sy) / uy);
  return t;
}

// Never so hard that, if he doesn't get to it, it runs out of play: it would stop short of the line.
// Never so hard that, if he doesn't get to it, it runs out over a touchline: it would stop short
// of the line. (Toward the byline the danger is the keeper, which the receiver allows for.)
function throughV0(m, mate, sx, sy, pt) {
  const raw = throughV0Raw(m, mate, sx, sy, pt);
  const d = Math.hypot(pt.x - sx, pt.y - sy);
  const beyond = Math.max(1, roomAlong(sx, sy, pt, true) - d - 1.5);
  return Math.min(raw, 30, groundSpeedFor(d + beyond, 0));
}

function throughV0Raw(m, mate, sx, sy, pt) {
  const d = Math.hypot(pt.x - sx, pt.y - sy);
  let v0 = Math.min(groundSpeedFor(d, passArrive(d) + THROUGH_EXTRA), 30);
  if (!mate) return v0;
  const dm = Math.hypot(mate.x - sx, mate.y - sy);
  const floor = Math.min(groundSpeedFor(dm, passArrive(dm)) + THROUGH_EXTRA, 30);
  const want = runnerTime(mate, pt) - 0.15;
  if (groundTimeFor(d, v0) >= want) return v0;
  let lo = 5, hi = passArrive(d) + THROUGH_EXTRA;
  for (let i = 0; i < 14; i++) {
    const va = (lo + hi) / 2;
    if (groundTimeFor(d, groundSpeedFor(d, va)) < want) hi = va; else lo = va;
  }
  return Math.min(Math.max(groundSpeedFor(d, lo), floor), 30);
}

// How long the runner takes to get to a spot, allowing for getting up to speed from where he is.
function runnerTime(mate, pt) {
  const v = sprintOf(mate);
  const dx = pt.x - mate.x, dy = pt.y - mate.y, dl = Math.hypot(dx, dy);
  const along = dl > 0.1 ? Math.max(0, (mate.vx * dx + mate.vy * dy) / dl) : 0;
  return Math.max(0, dl - 0.5) / v + 0.55 * (1 - Math.min(1, along / v));
}

// A chipped ball can be taken anywhere on the way down once it's below head height, not just
// where it lands: who gets to some point of that descent first (and when the runner can take it).
const CHIP_REACH = 2.9;
function chipDescent(sx, sy, pt, air, reach = CHIP_REACH) {
  const apex = 9.81 * air * air / 8;
  const out = [];
  for (const u of [0.7, 0.78, 0.86, 0.93, 1]) {
    const z = 4 * apex * u * (1 - u);
    if (z <= reach) out.push({ x: sx + (pt.x - sx) * u, y: sy + (pt.y - sy) * u, t: air * u });
  }
  return out.length ? out : [{ x: pt.x, y: pt.y, t: air }];
}
// How high a player can head the ball, jumping: set by his aerial rating.
export const headReach = (p) => 1.88 + (p.a.aer ?? p.a.phy) * 0.009;

// Hang time for a chip to pt: as flat as it can be while still clearing, with a little to spare,
// the head of anyone standing near its path.
function chipTime(m, p, sx, sy, pt) {
  const lx = pt.x - sx, ly = pt.y - sy, ll = Math.hypot(lx, ly) || 1;
  let apex = 1.6 + ll * 0.03;
  for (const id of m.teams[1 - p.team].players) {
    const o = m.players[id];
    if (o.state !== 'normal') continue;
    const u = ((o.x - sx) * lx + (o.y - sy) * ly) / (ll * ll);
    if (u < 0.04 || u > 0.9) continue;
    if (Math.hypot(o.x - (sx + lx * u), o.y - (sy + ly * u)) > 1.8) continue;
    // He can get to it from a stride either side of where he stands.
    const ua = Math.max(0.02, u - 1.5 / ll), ub = Math.min(0.98, u + 1.5 / ll);
    apex = Math.max(apex, (headReach(o) + 0.25) / (4 * Math.min(ua * (1 - ua), ub * (1 - ub))));
  }
  return clamp(Math.sqrt(8 * apex / 9.81), 0.9, 2.4);
}

function chipRace(m, p, mate, sx, sy, pt, air) {
  // Defenders can head it clear from high up; the runner wants it at chest height or lower.
  const pts = chipDescent(sx, sy, pt, air);
  const mine = chipDescent(sx, sy, pt, air, 1.7);
  let tWin = Infinity, at = mine[mine.length - 1], late = Infinity;
  for (const q of mine) {
    const tr = mate ? runnerTime(mate, q) : 1.5;
    late = Math.min(late, Math.max(0, tr - q.t - 0.45)); // backspin: it sits up for him a moment
    const t = Math.max(tr, q.t);
    if (t < tWin) { tWin = t; at = q; }
  }
  // Landing before he gets there, it skips on away from him.
  let risk = clamp(late / 0.35, 0, 3);
  for (const id of m.teams[1 - p.team].players) {
    const o = m.players[id];
    if (o.state !== 'normal') continue;
    const so = sprintOf(o);
    let tO = Infinity;
    for (const q of pts) {
      const dq = Math.hypot(q.x - o.x, q.y - o.y);
      // Facing the ball, he has to turn to chase one dropping behind him.
      // A chip takes a moment longer to read than a ball along the ground.
      const turn = dq > 0.5 ? 0.45 * (1 - (Math.cos(o.face) * (q.x - o.x) + Math.sin(o.face) * (q.y - o.y)) / dq) / 2 : 0;
      tO = Math.min(tO, Math.max(Math.max(0, dq - 0.8) / so + 0.55 + turn, q.t));
    }
    risk = Math.max(risk, clamp((tWin + 0.15 - tO) / 0.5, 0, 3));
  }
  return { risk, at };
}

function throughRisk(m, p, mate, sx, sy, pt, v0, air = 0) {
  if (air) return chipRace(m, p, mate, sx, sy, pt, air).risk;
  const tR = mate ? runnerTime(mate, pt) : 1.5;
  const tBall = air || groundTimeFor(Math.hypot(pt.x - sx, pt.y - sy), v0);
  // When he can take it: once he's there and the ball is (he steps toward it, so a little early).
  const tArrive = Math.max(tR, (isFinite(tBall) ? tBall : 3) * 0.7);
  const lx = pt.x - sx, ly = pt.y - sy, ll = Math.hypot(lx, ly) || 1;
  let risk = 0;
  for (const id of m.teams[1 - p.team].players) {
    const o = m.players[id];
    if (o.state !== 'normal') continue;
    const so = sprintOf(o);
    // To the spot.
    const tO = Math.max(0, Math.hypot(pt.x - o.x, pt.y - o.y) - 0.8) / so + 0.35;
    risk = Math.max(risk, clamp((tArrive + 0.35 - tO) / 0.5, 0, 3));
    // Across the ball's path on the way.
    const u = clamp(((o.x - sx) * lx + (o.y - sy) * ly) / (ll * ll), 0, 1);
    if (u <= 0 || u >= 0.98) continue;
    const qx = sx + lx * u, qy = sy + ly * u;
    const tq = groundTimeFor(ll * u, v0);
    const reach = Math.hypot(o.x - qx, o.y - qy) - 0.7;
    risk = Math.max(risk, clamp((so * Math.max(0, (isFinite(tq) ? tq : 2) - 0.35) + 0.2 - reach) / 1.2, 0, 3));
  }
  return risk;
}

// Through balls. Into the runner's path for him to run onto: along the way he's running if he's on
// the move (turned toward goal if he's going backwards), goal-side if he's standing. Up to 80% of
// the gauge (THROUGH_FULL) sets how far ahead, from about 3 m (a tap: into his feet as he sets
// off) to 18 m (a race in behind); above that it's overhit, further and quicker than you'd want,
// and the passer stops picking his spot round defenders. If an opponent would reach the spot first
// or cut it out on the way, a shorter or angled spot that the runner wins is chosen instead; how
// carefully depends on the passer's passing, which also sets how close to the spot it ends up.
// L1 held: chipped over the top, dropping on the spot so only the race to it matters.
export const THROUGH_FULL = 0.8;
export function throughLead(power) {
  const over = clamp((power - THROUGH_FULL) / (1 - THROUGH_FULL), 0, 1);
  return { lead: 3 + clamp(power / THROUGH_FULL, 0, 1) * 15 + over * 10, over };
}

function throughBall(m, p, plan, mate, sx, sy, noOffside) {
  const T = m.teams[p.team];
  const b = m.ball;
  const skill = clamp((p.a.pas - 45) / 45, 0, 1);
  const anchor = mate || { x: sx + Math.cos(plan.ang) * 14, y: sy + Math.sin(plan.ang) * 14, vx: 0, vy: 0 };
  const gx = T.dir * HL - anchor.x, gy = clamp(-anchor.y, -GOAL_HW * 3, GOAL_HW * 3);
  const gl = Math.hypot(gx, gy) || 1;
  // Standing: goal-side, angled a little toward goal and the stick.
  let rx = T.dir * 1.0 + (gx / gl) * 0.6 + Math.cos(plan.ang) * 0.25;
  let ry = (gy / gl) * 0.6 + Math.sin(plan.ang) * 0.25;
  let rl = Math.hypot(rx, ry) || 1; rx /= rl; ry /= rl;
  // On the move: his path, unless that's back toward his own goal.
  const sp = Math.hypot(anchor.vx, anchor.vy);
  if (sp > 1.5 && (anchor.vx * T.dir) / sp > -0.3) {
    const w = clamp((sp - 1.5) / 3.5, 0, 1) * 0.85;
    rx = rx * (1 - w) + (anchor.vx / sp) * w; ry = ry * (1 - w) + (anchor.vy / sp) * w;
    rl = Math.hypot(rx, ry) || 1; rx /= rl; ry /= rl;
  }
  let { lead, over } = throughLead(plan.power);
  const room = (T.dir * HL - 3 - anchor.x) * T.dir; // don't play it out over the goal line...
  if (rx * T.dir > 0.1 && !over) lead = Math.max(1.5, Math.min(lead, room / (rx * T.dir))); // ...unless overhit
  const ra = Math.atan2(ry, rx);
  // How hard he looks for the safe spot: a good passer weighs the risk heavily, an overhit ball not at all.
  const care = (4 + skill * 8) * (1 - over);
  let pick = null, pickScore = Infinity;
  for (const f of [1, 0.8, 1.2, 0.6, 0.4, 3 / lead, 1.5 / lead]) {
    for (const off of [0, -0.3, 0.3, -0.6, 0.6]) {
      const L = Math.max(1.5, lead * f);
      const pt = clampToPitch({ x: anchor.x + Math.cos(ra + off) * L, y: anchor.y + Math.sin(ra + off) * L }, over ? 0.3 : 2);
      if ((pt.x - anchor.x) * T.dir < -0.5) continue; // never behind the runner
      const d = Math.hypot(pt.x - sx, pt.y - sy);
      const v0 = plan.chip ? 0 : throughV0(m, mate, sx, sy, pt);
      const risk = throughRisk(m, p, mate, sx, sy, pt, v0, plan.chip ? chipTime(m, p, sx, sy, pt) : 0);
      const score = risk * care + Math.abs(L - lead) * 0.12 + Math.abs(off) * 1.5;
      if (score < pickScore) { pickScore = score; pick = pt; pick.v0 = v0; }
    }
  }
  if (!pick) { pick = clampToPitch({ x: anchor.x + rx * lead, y: anchor.y + ry * lead }, 2); pick.v0 = throughV0(m, mate, sx, sy, pick); }
  // Execution: how far off the spot it ends up (direction and length) comes from his passing,
  // pressure and body shape; overhit balls are wilder too.
  const err = kickError(m, p, Math.atan2(pick.y - sy, pick.x - sx), p.a.pas) * (1 + over * 1.5);
  let d = Math.hypot(pick.x - sx, pick.y - sy);
  const a = Math.atan2(pick.y - sy, pick.x - sx) + gauss(m.rand) * err * 0.035 * (2 - skill);
  const len = 1 + gauss(m.rand) * err * (0.03 + (1 - skill) * 0.1);
  if (plan.chip) {
    // Lofted to drop on the spot and run on into his stride.
    d = Math.max(4, d * len);
    const Tf = chipTime(m, p, sx, sy, { x: sx + Math.cos(a) * d, y: sy + Math.sin(a) * d });
    const hs = airSpeedFor(d, Tf) * (1 + over * 0.15);
    const tx = sx + Math.cos(a) * d, ty = sy + Math.sin(a) * d;
    const z0 = b.z > 0.2 ? b.z : PHYS.BALL_R;
    m.kickBall(p, Math.cos(a) * hs, Math.sin(a) * hs, launchVz(0, Tf, z0), { receiver: mate ? mate.id : -1, target: { x: tx, y: ty }, noOffside, power: plan.power, kind: 'pass', eta: Tf, urgent: true, back: 0.45 });
    if (mate) { const at = chipRace(m, p, mate, sx, sy, { x: tx, y: ty }, Tf).at; mate.runTo = { x: at.x, y: at.y, t: Tf + 1.5 }; }
    return;
  }
  const v0 = Math.min(30, pick.v0 * len + over * 4);
  const tx = sx + Math.cos(a) * d * len, ty = sy + Math.sin(a) * d * len;
  m.kickBall(p, Math.cos(a) * v0, Math.sin(a) * v0, 0, { receiver: mate ? mate.id : -1, target: { x: tx, y: ty }, noOffside, power: plan.power, kind: 'pass', eta: groundTimeFor(d, v0), urgent: true });
  if (mate) mate.runTo = { x: tx, y: ty, t: 3 };
}

// The wide quarters near the byline: outside the width of the box (give or take), in the last
// 30 m or so. Corners included.
export function isCrossSpot(dir, x, y) {
  const fx = (x * dir + HL) / (2 * HL);
  return fx > 0.71 && Math.abs(y) > PITCH.BOX_HW - 4;
}
export function isCrossPosition(m, p) {
  return isCrossSpot(m.teams[p.team].dir, p.x, p.y);
}

export function angleToGoal(m, p) {
  const gx = m.teams[p.team].dir * HL;
  return Math.atan2(-p.y * 0.6, gx - p.x);
}

// Pressure and body shape feed every kick's error.
function kickError(m, p, kickAng, skill) {
  const press = clamp((2.6 - nearestOpponentDist(m, p)) / 2.6, 0, 1);
  const body = Math.abs(angDiff(p.face, kickAng)) / Math.PI;
  const tired = 1 + (1 - p.stamina) * 0.4;
  return (0.6 + (100 - skill) * 0.012) * (1 + press * 0.7) * (1 + body * 1.4) * tired * m.errMul(p.team);
}

// Execute a planned kick (called when the wind-up finishes).
export function executeKick(m, p, plan) {
  const T = m.teams[p.team];
  const b = m.ball;
  const sx = b.x, sy = b.y;
  const restart = plan.restart;
  const noOffside = restart === 'throw' || restart === 'corner' || restart === 'goalkick';
  const fromHands = b.hands;

  if (plan.type === 'shoot') return shoot(m, p, plan);

  if (plan.type === 'cross') return cross(m, p, plan, noOffside);

  const mate = plan.mate >= 0 ? m.players[plan.mate] : null;
  let tx, ty;

  if (plan.type === 'through') return throughBall(m, p, plan, mate, sx, sy, noOffside);

  if (plan.type === 'lob') {
    let d;
    if (mate) {
      const est = 0.6 + Math.hypot(mate.x - sx, mate.y - sy) * 0.03;
      tx = mate.x + mate.vx * est * 0.8; ty = mate.y + mate.vy * est * 0.8;
    } else if (plan.target) { tx = plan.target.x; ty = plan.target.y; }
    else {
      const len = 16 + plan.power * 40;
      tx = sx + Math.cos(plan.ang) * len; ty = sy + Math.sin(plan.ang) * len;
    }
    ({ x: tx, y: ty } = clampToPitch({ x: tx, y: ty }, 1.5));
    d = Math.hypot(tx - sx, ty - sy);
    let Tf = 0.55 + d * 0.03;
    let hs = airSpeedFor(d, Tf);
    if (fromHands && restart === 'throw') { hs = Math.min(hs, 17); Tf = airTimeFor(d, hs); if (!isFinite(Tf)) Tf = 1.6; }
    const err = kickError(m, p, Math.atan2(ty - sy, tx - sx), p.a.pas) * 0.03;
    const a = Math.atan2(ty - sy, tx - sx) + gauss(m.rand) * err;
    hs *= 1 + gauss(m.rand) * err * 0.6;
    const z0 = b.z > 0.2 ? b.z : PHYS.BALL_R;
    const vz = launchVz(0, Tf, z0);
    m.kickBall(p, Math.cos(a) * hs, Math.sin(a) * hs, vz, { receiver: mate ? mate.id : -1, target: { x: tx, y: ty }, noOffside, power: plan.power, kind: 'pass', eta: Tf });
    if (mate) mate.runTo = { x: tx, y: ty, t: Tf + 0.5 };
    return;
  }

  // Ground pass (or keeper throw / short throw-in). No gauge: the pace comes from the distance,
  // firm enough to beat a lazy defender, soft enough to arrive under control. The receiver is
  // locked onto it and comes to meet it (see Match.updateReceiver), so it is aimed only slightly
  // ahead of where he is running.
  if (mate) {
    let t = 0.8;
    for (let i = 0; i < 3; i++) {
      tx = mate.x + mate.vx * t * 0.4; ty = mate.y + mate.vy * t * 0.4;
      const d = Math.hypot(tx - sx, ty - sy);
      t = groundTimeFor(d, groundSpeedFor(d, passArrive(d)));
      if (!isFinite(t)) t = 1.5;
    }
  } else if (plan.target) { tx = plan.target.x; ty = plan.target.y; }
  else {
    tx = sx + Math.cos(plan.ang) * 11; ty = sy + Math.sin(plan.ang) * 11;
  }
  const d = Math.hypot(tx - sx, ty - sy);
  let v0 = Math.min(groundSpeedFor(d, passArrive(d)), 29);
  const err = kickError(m, p, Math.atan2(ty - sy, tx - sx), p.a.pas) * 0.028;
  const a = Math.atan2(ty - sy, tx - sx) + gauss(m.rand) * err;
  v0 *= 1 + gauss(m.rand) * err * 0.5;
  if (fromHands) {
    // Thrown: leaves the hands at chest/head height and drops quickly.
    const z0 = b.z;
    v0 = Math.min(v0, restart === 'throw' ? 14 : 18);
    m.kickBall(p, Math.cos(a) * v0, Math.sin(a) * v0, launchVz(0, Math.max(0.35, d / v0 * 0.55), z0), { receiver: mate ? mate.id : -1, noOffside, power: plan.power, kind: 'pass', eta: d / v0 * 1.3 });
  } else {
    m.kickBall(p, Math.cos(a) * v0, Math.sin(a) * v0, 0, { receiver: mate ? mate.id : -1, noOffside, power: plan.power, kind: 'pass', eta: groundTimeFor(d, v0) });
  }
}

// Where a cross is aimed before any error: the near-post (short press) or back-post (long press)
// zone, pulled toward the best-placed teammate. Pure, so the client can draw the same spot as a
// reticle. mates: [{ id, x, y, vx, vy, gk, down }] of the crosser's team, crosser excluded.
export const CROSS_FAR_POWER = 0.5;
export function crossAim(dir, bx, by, far, dy, mates) {
  const side = Math.sign(by) || 1;
  // Near post: just in front of the near post. Back post: beyond the far post. Far enough apart
  // to be two clearly different balls, whoever is standing where.
  const zx = dir * (HL - (far ? 5.5 : 4.5));
  const zy = (far ? -side * 5.5 : side * 3) + (Math.abs(dy) > 0.3 ? Math.sign(dy) * 1.5 : 0);
  let best = null, bs = Infinity;
  for (const q of mates) {
    if (q.gk || q.down) continue;
    const qx = q.x + (q.vx || 0) * 0.8, qy = q.y + (q.vy || 0) * 0.8;
    if ((dir * HL - qx) * dir > PITCH.BOX_D + 4 || Math.abs(qy) > PITCH.BOX_HW + 2) continue;
    const v = Math.hypot(qx - zx, qy - zy);
    if (v < bs && v < 8) { bs = v; best = q; }
  }
  let tx = zx, ty = zy;
  if (best) {
    const d0 = Math.hypot(best.x - bx, best.y - by);
    const t0 = 0.75 + d0 * 0.022;
    // Onto him if he's attacking that zone; toward him, but still into the zone, if he's further off.
    tx = best.x + (best.vx || 0) * t0 * 0.25; ty = best.y + (best.vy || 0) * t0 * 0.25;
    // Toward him, but the zone wins: never more than 3 m off it.
    const w = clamp(0.75 - Math.hypot(tx - zx, ty - zy) * 0.08, 0.15, 0.6);
    tx = tx * w + zx * (1 - w); ty = ty * w + zy * (1 - w);
    const off = Math.hypot(tx - zx, ty - zy);
    if (off > 3) { tx = zx + (tx - zx) * 3 / off; ty = zy + (ty - zy) * 3 / off; }
    const gl = dir * HL;
    if ((gl - tx) * dir < 3) tx = gl - dir * 3;
    ty = clamp(ty, -PITCH.BOX_HW + 2, PITCH.BOX_HW - 2);
  }
  return { x: tx, y: ty, best: best ? best.id : -1 };
}

function cross(m, p, plan, noOffside) {
  const T = m.teams[p.team];
  const b = m.ball;
  // Always into the box, whatever the stick says. A short press aims at the near post, a long
  // one at the back post; up/down on the stick nudges it along the goal line.
  const mates = T.players.filter((id) => id !== p.id).map((id) => {
    const q = m.players[id];
    return { id, x: q.x, y: q.y, vx: q.vx, vy: q.vy, gk: q.role === 'GK', down: q.state !== 'normal' };
  });
  const aim = crossAim(T.dir, b.x, b.y, plan.power >= CROSS_FAR_POWER, plan.dy, mates);
  let tx = aim.x, ty = aim.y;
  const best = aim.best >= 0 ? m.players[aim.best] : null;
  // Delivery quality: the landing spot is off by about 1 m for a fine passer, 3 m for a poor one,
  // more under pressure or off balance.
  const err = kickError(m, p, Math.atan2(ty - b.y, tx - b.x), p.a.pas);
  const miss = (0.35 + (100 - p.a.pas) * 0.055) * (err / (0.6 + (100 - p.a.pas) * 0.012));
  tx += gauss(m.rand) * miss; ty += gauss(m.rand) * miss;
  const d = Math.hypot(tx - b.x, ty - b.y);
  const Tf = 0.75 + d * 0.022;
  const hs = airSpeedFor(d, Tf);
  const a = Math.atan2(ty - b.y, tx - b.x);
  const vz = launchVz(1.7 + gauss(m.rand) * 0.2 * (miss / 1.5), Tf, Math.max(b.z, PHYS.BALL_R));
  m.kickBall(p, Math.cos(a) * hs, Math.sin(a) * hs, vz, { receiver: best ? best.id : -1, target: { x: tx, y: ty }, noOffside, power: plan.power, kind: 'cross' });
  if (best) best.runTo = { x: tx, y: ty, t: Tf + 0.4 };
}

// Shooting: power sets pace and height (too much and it flies over), the stick picks a side.
// Chip shot (R1 + □): lofted over the keeper to drop under the bar. The arc is the flattest that
// clears him (about 3.4 m up where he stands, out of his reach, if he's off his line) and comes down at the goal at
// a height set by the gauge: soft drops it in at about 1.4 m, more toward the bar, overhit and
// it's over. Shooting skill, pressure and body shape set how far off it ends up.
function chipShot(m, p, plan) {
  const T = m.teams[p.team], b = m.ball;
  const gx = T.dir * HL;
  const O = m.teams[1 - p.team];
  const gk = O.keeper >= 0 ? m.players[O.keeper] : null;
  let aimY = plan.aimY != null ? plan.aimY : (m.rand() - 0.5) * 2;
  const err = kickError(m, p, Math.atan2(aimY - b.y, gx - b.x), p.a.sho) * (plan.first ? 1.25 : 1) * (m.isHuman(p.team) ? 1 : 2.2);
  const distG = Math.hypot(gx - b.x, aimY - b.y);
  aimY += gauss(m.rand) * (0.25 + distG * 0.045) * err;
  const tx = gx + T.dir * 0.4, ty = aimY;
  const d = Math.hypot(tx - b.x, ty - b.y);
  const over = Math.max(0, plan.power - 0.85) * 6;
  const hz = Math.max(0.6, 1.4 + plan.power * 0.85 + over + gauss(m.rand) * 0.25 * err); // height at the goal line
  // Where the keeper is along the ball's line.
  let dk = 0;
  if (gk) {
    const ux = (tx - b.x) / d, uy = (ty - b.y) / d;
    dk = clamp((gk.x - b.x) * ux + (gk.y - b.y) * uy, 0, d - 0.5);
  }
  const z0 = Math.max(b.z, PHYS.BALL_R), g = PHYS.G;
  let Tf = 0.9;
  const maxT = 1.2 + d * 0.035; // no higher than a real chip: a keeper on his line can't be cleared
  for (; Tf < maxT; Tf += 0.05) {
    const vz = launchVz(hz, Tf, z0);
    const tk = dk < 1 ? 0 : airTimeFor(dk, airSpeedFor(d, Tf)); // air drag slows it: he's reached later
    if (dk < 1 || !isFinite(tk) || z0 + vz * tk - 0.5 * g * tk * tk >= 3.4) break;
  }
  Tf *= 1 + gauss(m.rand) * 0.04 * err;
  const hs = airSpeedFor(d, Tf);
  const vz = launchVz(hz, Tf, z0);
  const a = Math.atan2(ty - b.y, tx - b.x) + gauss(m.rand) * 0.01 * err;
  m.kickBall(p, Math.cos(a) * hs, Math.sin(a) * hs, vz, { receiver: -1, power: plan.power, kind: 'shot' });
  T.stats.shots++;
  m.lastShot = { team: p.team, by: p.id, onTarget: Math.abs(aimY) < GOAL_HW && hz < PITCH.GOAL_H, chip: true };
  m.say('Chip shot — ' + p.name);
}

function shoot(m, p, plan) {
  if (plan.chipShot) return chipShot(m, p, plan);
  const T = m.teams[p.team];
  const b = m.ball;
  const gx = T.dir * HL;
  const distG = Math.hypot(gx - b.x, b.y);
  const power = plan.power;
  let aimY;
  if (plan.aimY != null) aimY = plan.aimY;
  else if (Math.abs(plan.dy) > 0.3) aimY = Math.sign(plan.dy) * (0.55 + Math.abs(plan.dy) * 0.45) * (GOAL_HW - 0.4);
  else aimY = (m.rand() - 0.5) * 2.2;
  if (plan.restart === 'penalty') aimY = Math.abs(plan.dy) > 0.3 ? Math.sign(plan.dy) * (GOAL_HW - 0.7) : (m.rand() - 0.5) * 1.2;
  const err = kickError(m, p, Math.atan2(aimY - b.y, gx - b.x), p.a.sho) * (plan.first ? 1.25 : 1);
  // CPU shooters pick their spot perfectly through the cone, so they get more spread than a person.
  const cpuSpread = m.isHuman(p.team) ? 1 : 2.8;
  const sigmaY = (0.35 + distG * 0.065) * err * cpuSpread + (power > 0.85 ? (power - 0.85) * 4 : 0);
  aimY += gauss(m.rand) * sigmaY;
  let h = 0.1 + Math.pow(power, 1.8) * 3.1 * (0.72 + distG / 60) + gauss(m.rand) * (0.22 + distG * 0.02) * err;
  if (plan.restart === 'penalty') h = 0.2 + Math.pow(power, 2) * 2.9 + gauss(m.rand) * 0.2;
  h = Math.max(0.05, h);
  const body = Math.abs(angDiff(p.face, Math.atan2(aimY - b.y, gx - b.x))) / Math.PI;
  const speed = (14 + power * 15 + p.a.sho * 0.06) * (1 - body * 0.35);
  const tx = gx + T.dir * 0.4, ty = aimY;
  const d = Math.hypot(tx - b.x, ty - b.y);
  let Tf = airTimeFor(d, speed);
  if (!isFinite(Tf)) Tf = d / speed * 1.4;
  const vz = Math.max(0, launchVz(h, Tf, Math.max(b.z, PHYS.BALL_R)));
  const a = Math.atan2(ty - b.y, tx - b.x);
  m.kickBall(p, Math.cos(a) * speed, Math.sin(a) * speed, vz, { receiver: -1, power, kind: 'shot', noOffside: plan.restart === 'penalty' });
  T.stats.shots++;
  m.lastShot = { team: p.team, by: p.id, onTarget: Math.abs(aimY) < GOAL_HW && h < PITCH.GOAL_H };
  m.say('shot', p);
}

// ---------------------------------------------------------------------------------------------
// Headers: shots near goal, clearances near your own, knock-downs elsewhere.

export function header(m, p, intent) {
  const T = m.teams[p.team];
  const b = m.ball;
  // Already in the air if he went up for it; otherwise a late jump from here.
  if (!(p.jumpT > 0)) { p.jumpT = 0.4; p.jumpT0 = 0.4; }
  p.anim = ANIM.JUMP; p.animT = 0; p.headT = 0.3; // nod into it
  const gx = T.dir * HL;
  const distOpp = Math.hypot(gx - p.x, p.y);
  const ownGoalDist = Math.hypot(-gx - p.x, p.y);
  const skill = (p.a.phy + p.a.sho) / 2;
  if (intent === 'cushion') {
    // Head it down into his own path: the way he's going (for you, the way the stick points),
    // or the way he faces if he's standing.
    const want = Math.hypot(p.dvx || 0, p.dvy || 0), sp = Math.hypot(p.vx, p.vy);
    const a = want > 1 ? Math.atan2(p.dvy, p.dvx) : sp > 1.5 ? Math.atan2(p.vy, p.vx) : p.face;
    m.kickBall(p, Math.cos(a) * 2.2 + p.vx * 0.4, Math.sin(a) * 2.2 + p.vy * 0.4, 0.8, { receiver: p.id, kind: 'touch', noOffside: true });
    p.kickCd = 0.22;
    return;
  }
  if (intent === 'shoot' || (intent == null && distOpp < 15 && Math.abs(p.y) < 12)) {
    const aimY = (m.rand() < 0.5 ? -1 : 1) * (GOAL_HW - 0.6) + gauss(m.rand) * (0.6 + (100 - skill) * 0.03);
    const h = clamp(0.3 + m.rand() * 1.4 + gauss(m.rand) * 0.3, 0.05, 3);
    const speed = 11 + p.a.phy * 0.07;
    const tx = gx + T.dir * 0.4;
    const d = Math.hypot(tx - b.x, aimY - b.y);
    const Tf = airTimeFor(d, speed) || d / speed;
    const a = Math.atan2(aimY - b.y, tx - b.x);
    m.kickBall(p, Math.cos(a) * speed, Math.sin(a) * speed, launchVz(h, Tf, b.z), { receiver: -1, kind: 'shot', power: 0.6, header: true });
    T.stats.shots++;
    m.lastShot = { team: p.team, by: p.id, onTarget: Math.abs(aimY) < GOAL_HW && h < PITCH.GOAL_H };
    return;
  }
  if (intent === 'clear' || (intent == null && ownGoalDist < 30)) {
    // Clearance: up and away from goal, angled wide.
    const a = Math.atan2((Math.sign(p.y) || 1) * 0.6 + gauss(m.rand) * 0.4, T.dir);
    const s = 13 + p.a.phy * 0.05;
    m.kickBall(p, Math.cos(a) * s, Math.sin(a) * s, 6 + m.rand() * 2, { receiver: -1, kind: 'clear', power: 0.7 });
    return;
  }
  // Header pass toward a teammate ahead.
  const ang = intent && intent.ang != null ? intent.ang : Math.atan2(0, T.dir);
  const mate = selectMate(m, p, ang, 0.35, 'pass');
  const tx = mate ? mate.x : p.x + Math.cos(ang) * 10, ty = mate ? mate.y : p.y + Math.sin(ang) * 10;
  const d = Math.hypot(tx - b.x, ty - b.y);
  const Tf = 0.35 + d * 0.03;
  const hs = airSpeedFor(d, Tf);
  const a = Math.atan2(ty - b.y, tx - b.x) + gauss(m.rand) * 0.12;
  m.kickBall(p, Math.cos(a) * hs, Math.sin(a) * hs, Math.min(launchVz(0, Tf, b.z), 2.5), { receiver: mate ? mate.id : -1, kind: 'header', power: 0.4 });
}

// ---------------------------------------------------------------------------------------------
// Defending

// Standing tackle. Success depends on defending vs dribbling, how far the ball is from the
// carrier's feet (mid-touch is the moment to nick it) and the angle of approach.
// Coming through the man to get at the ball: behind him (by his facing) with his body in the way
// of the ball. A poke from the side-rear, where the line to the ball misses him, is fair.
export function tackleFromBehind(m, d, c) {
  const b = m.ball;
  const vx = d.x - c.x, vy = d.y - c.y;
  const front = (Math.cos(c.face) * vx + Math.sin(c.face) * vy) / (Math.hypot(vx, vy) || 1);
  return front < -0.35 && segDist(c.x, c.y, d.x, d.y, b.x, b.y).d < 0.38;
}

export function tryTackle(m, d, c) {
  if (d.tackleCd > 0 || d.state !== 'normal' || c.state !== 'normal') return false;
  const b = m.ball;
  if (b.owner !== c.id || b.hands) return false;
  const reach = d.role === 'GK' ? 1.5 : 1.6;
  const dist = Math.hypot(b.x - d.x, b.y - d.y);
  if (dist > reach) return false;
  d.tackleCd = 0.45;
  d.anim = ANIM.TACKLE; d.animDur = d.animT = 0.3;
  const vx = d.x - c.x, vy = d.y - c.y;
  const vl = Math.hypot(vx, vy) || 1;
  const front = (Math.cos(c.face) * vx + Math.sin(c.face) * vy) / vl;
  const loose = clamp(c.touchExt / 0.45, 0, 1);
  const defSkill = d.role === 'GK' ? d.a.gk : d.a.def;
  const behind = tackleFromBehind(m, d, c);
  // A man standing on the ball isn't protecting it by running with it: easier to nick it off him.
  const still = 1 - clamp(Math.hypot(c.vx, c.vy) / 3, 0, 1);
  let p = 0.36 + (defSkill - c.a.dri) * 0.005 + loose * 0.3 + (front > 0.3 ? 0.08 : 0) + still * 0.14 + m.tackleBonus(d.team);
  // Each failed challenge on the same man wears him down: no long runs of bad luck.
  p += Math.min(0.2, (c.shieldN || 0) * 0.06);
  if (c.sprintT > 0.3) p += 0.05;
  if (behind) p -= 0.1;
  p *= 1 - clamp(dist - 1.0, 0, 0.6) * 0.6; // stretching for it
  p = clamp(p, 0.08, 0.85);
  const won = m.rand() < p;
  if (behind && m.rand() < (won ? 0.1 : 0.3)) { m.foul(d, c); return true; }
  if (won) {
    m.teams[d.team].stats.tackles++;
    c.slowT = 0.5;
    if (m.rand() < 0.5) {
      m.possess(d, true);
    } else {
      const a = Math.atan2(b.y - c.y, b.x - c.x) * 0.3 + Math.atan2(b.y - d.y, b.x - d.x) * 0.7 + gauss(m.rand) * 0.5;
      const s = 4 + m.rand() * 3;
      m.releaseBall(d, Math.cos(a) * s, Math.sin(a) * s, 0);
      c.kickCd = Math.max(c.kickCd, 0.45);
    }
    m.emit('tackle');
    return true;
  }
  d.slowT = 0.2;
  c.shieldN = (c.shieldN || 0) + 1;
  return false;
}

// Keeper going down at a striker's feet: a low dive at the ball. Whether he gets it is settled
// when his hands reach it (see resolveSmother).
export function smother(m, gk, c) {
  if (gk.state !== 'normal' || gk.tackleCd > 0) return false;
  const b = m.ball;
  const tx = b.x + c.vx * 0.22, ty = b.y + c.vy * 0.22;
  const dx = tx - gk.x, dy = ty - gk.y, d = Math.hypot(dx, dy) || 1;
  const dur = 0.3;
  const sp = Math.min(7, d / dur + 1);
  gk.state = 'dive'; gk.diveDur = dur; gk.diveEl = 0; gk.stateT = dur + 0.75;
  gk.diveH = 0.2;
  gk.diveDir = Math.sign(dy) || 1;
  gk.vx = (dx / d) * sp; gk.vy = (dy / d) * sp;
  gk.face = Math.atan2(dy, dx);
  gk.smother = { t: dur + 0.12, c: c.id };
  gk.tackleCd = 1.2;
  return true;
}

export function resolveSmother(m, gk) {
  const s = gk.smother;
  s.t -= DT;
  const b = m.ball;
  if (s.t <= 0 || (b.owner >= 0 && b.owner !== s.c)) { gk.smother = null; return; }
  // Hands are out ahead of him along the dive.
  const hx = gk.x + Math.cos(gk.face) * 0.9, hy = gk.y + Math.sin(gk.face) * 0.9;
  if (Math.hypot(b.x - hx, b.y - hy) > 1.0 || b.z > 0.9) return;
  gk.smother = null;
  const c = m.players[s.c];
  const loose = b.owner === c.id ? clamp(c.touchExt / 0.45, 0, 1) : 1;
  const slow = 1 - clamp(Math.hypot(c.vx, c.vy) / 7, 0, 1);
  const p = clamp(0.62 + (gk.a.gk - c.a.dri) * 0.006 + loose * 0.3 + slow * 0.15, 0.3, 0.93);
  if (m.rand() < p) {
    m.possess(gk, true, true);
    m.emit('save'); m.say('save', gk);
  } else if (m.rand() < 0.5) {
    // Gets a hand to it but can't hold it.
    const a = Math.atan2(b.y - gk.y, b.x - gk.x) + gauss(m.rand) * 0.8;
    const sp = 3 + m.rand() * 3;
    if (b.owner >= 0) m.releaseBall(gk, Math.cos(a) * sp, Math.sin(a) * sp, 0); else { b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp; }
    c.kickCd = Math.max(c.kickCd, 0.4);
  }
}

// Knock it on (right stick): a short push into space ahead to run onto at full pace. He's
// quicker without the ball at his feet and gets a burst for a moment, but until he catches it
// up the ball is loose and anyone can take it. The better the dribbler, the truer the touch.
export const KNOCK_DRAG = 4;
export function knockOn(m, p, ang) {
  const b = m.ball;
  if (b.owner !== p.id || b.hands || p.pending || p.state !== 'normal') return false;
  const sp = Math.hypot(p.vx, p.vy);
  // Pace for the gap: a soft touch that dies quickly on the grass (extra drag), so at its widest
  // the ball is about 1.5 m ahead from a standing start and 2.3 m at a sprint, and he's back on it
  // within about a second, running at full pace (and his burst) behind it.
  const err = (100 - p.a.dri) * 0.0025;
  const gap = (1.5 + Math.min(sp, 10) * 0.08) * (1 + gauss(m.rand) * err);
  const vr = sprintOf(p) * 1.05;
  const maxGap = (v0) => {
    let v = v0, x = 0, best = 0;
    for (let t = 0; t < 3 && v > 0; t += 0.02) {
      v = v * Math.exp(-PHYS.ROLL_K * 0.02) - (PHYS.ROLL_C + KNOCK_DRAG) * 0.02;
      x += Math.max(0, v) * 0.02;
      const tt = t + 0.02;
      const run = tt < 0.6 ? sp * tt + (vr - sp) * tt * tt / 1.2 : sp * 0.6 + (vr - sp) * 0.3 + vr * (tt - 0.6);
      best = Math.max(best, x - run);
    }
    return best;
  };
  let lo = Math.max(sp, 3), hi = 30;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (maxGap(mid) < gap) lo = mid; else hi = mid; }
  const v0 = lo;
  const a = ang + gauss(m.rand) * err;
  m.kickBall(p, Math.cos(a) * v0, Math.sin(a) * v0, 0, { receiver: p.id, kind: 'knock', noOffside: true, drag: KNOCK_DRAG });
  p.kickCd = 0.25;
  p.face = a;
  p.burstT = 0.9;
  p.knockLock = 3; // locked to it until he has it back (see Match.applyHuman)
  m.emit('touch');
  return true;
}

// Kicking foot: 0 his right, 1 his left. rel = angDiff(face, direction of the ball): in the pitch
// frame (x along the pitch, y toward the camera) an increasing angle turns toward his right, so
// rel > 0 means the ball is going off to his right. Across his body to the right he opens up the left foot, and vice versa; straight
// ahead, his stronger foot (about one player in four is left-footed).
export function strikeFoot(p, rel) {
  if (rel > 0.35) return 1;
  if (rel < -0.35) return 0;
  return (p.idx * 7 + p.team * 3) % 4 === 1 ? 1 : 0;
}

// Shooting foot: facing to the right of the goal (it's on his left) he shoots with his right
// foot; facing to the left of it, his left.
export function shootingFoot(m, p) {
  const T = m.teams[p.team], b = m.ball;
  return angDiff(p.face, Math.atan2(-b.y, T.dir * HL - b.x)) < 0 ? 0 : 1;
}

export function startSlide(m, p, ang) {
  if (p.state !== 'normal' || p.role === 'GK' || m.ball.owner === p.id) return false;
  const sp = Math.max(Math.hypot(p.vx, p.vy) + 2.5, 7.5);
  p.state = 'slide'; p.stateT = 0.7;
  p.face = ang;
  p.vx = Math.cos(ang) * sp; p.vy = Math.sin(ang) * sp;
  p.slideHit = false;
  p.anim = ANIM.SLIDE;
  return true;
}

// Resolve a sliding player's contact with ball / carrier for this tick.
export function slideContact(m, p) {
  if (p.slideHit) return;
  const b = m.ball;
  const fx = p.x + Math.cos(p.face) * 0.85, fy = p.y + Math.sin(p.face) * 0.85;
  // The ball counts as won anywhere along the outstretched leg, not just at the boot.
  const tx = p.x + Math.cos(p.face) * 1.2, ty = p.y + Math.sin(p.face) * 1.2;
  const leg = segDist(b.x, b.y, p.x, p.y, tx, ty);
  let ballNear = leg.d < 0.55 && leg.t > 0.2 && b.z < 0.6;
  if (!ballNear && b.owner >= 0 && leg.d < 0.9 && leg.t > 0.2 && b.z < 0.6) {
    // Head-on, the ball is between the slider and the man: a block counts as winning it.
    const c = m.players[b.owner];
    const front = (Math.cos(c.face) * (p.x - c.x) + Math.sin(c.face) * (p.y - c.y)) / (Math.hypot(p.x - c.x, p.y - c.y) || 1);
    if (front > 0.3) ballNear = true;
  }
  if (b.owner < 0) {
    if (ballNear) {
      p.slideHit = true;
      const a = p.face + gauss(m.rand) * 0.35;
      const s = Math.max(6, Math.hypot(p.vx, p.vy) + 2);
      m.releaseBall(p, Math.cos(a) * s, Math.sin(a) * s, 0.5);
      m.emit('tackle');
    }
    return;
  }
  const c = m.players[b.owner];
  if (c.team === p.team || b.hands) return;
  const bodyHit = Math.hypot(c.x - p.x, c.y - p.y) < 0.85 || Math.hypot(c.x - fx, c.y - fy) < 0.5;
  if (ballNear) {
    p.slideHit = true;
    // Won the ball cleanly, but take the man as well sometimes.
    const vx = p.x - c.x, vy = p.y - c.y;
    const behind = (Math.cos(c.face) * vx + Math.sin(c.face) * vy) / (Math.hypot(vx, vy) || 1) < -0.5;
    if (behind && bodyHit && m.rand() < 0.45) { m.foul(p, c); return; }
    const a = p.face + gauss(m.rand) * 0.4;
    const s = 5 + m.rand() * 4;
    c.slowT = 0.6;
    m.releaseBall(p, Math.cos(a) * s, Math.sin(a) * s, 0.4);
    c.kickCd = Math.max(c.kickCd, 0.5); // knocked off it: no instant recovery
    m.teams[p.team].stats.tackles++;
    m.emit('tackle');
  } else if (bodyHit) {
    p.slideHit = true;
    const vx = p.x - c.x, vy = p.y - c.y;
    const front = (Math.cos(c.face) * vx + Math.sin(c.face) * vy) / (Math.hypot(vx, vy) || 1);
    const pf = front < -0.4 ? 0.95 : front < 0.3 ? 0.7 : 0.45;
    if (m.rand() < pf) m.foul(p, c);
  }
}

export { normAng };
