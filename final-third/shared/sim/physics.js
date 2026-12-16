import { PHYS, DT } from '../constants.js';

const { G, ROLL_K, ROLL_C, AIR_K, BOUNCE, BOUNCE_FRICTION, STOP_SPEED, BALL_R } = PHYS;

// Advance a free (unowned) ball by dt. Returns true if it bounced this step.
export function stepBall(b, dt = DT) {
  let bounced = false;
  if (b.z > 0.001 || b.vz > 0.001) {
    b.vz -= G * dt;
    const k = Math.exp(-AIR_K * dt);
    b.vx *= k; b.vy *= k;
    if (b.spin) {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 1) {
        const nx = -b.vy / sp, ny = b.vx / sp;
        b.vx += nx * b.spin * dt;
        b.vy += ny * b.spin * dt;
      }
      b.spin *= Math.exp(-0.6 * dt);
    }
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.z <= 0) {
      b.z = 0;
      if (b.vz < -1.4) {
        b.vz = -b.vz * BOUNCE;
        b.vx *= BOUNCE_FRICTION; b.vy *= BOUNCE_FRICTION;
        if (b.back) { b.vx *= 1 - b.back; b.vy *= 1 - b.back; b.vz *= 0.8; b.back = 0; }
        bounced = true;
      } else b.vz = 0;
    }
  } else {
    b.z = 0; b.vz = 0; b.spin = 0;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 0) {
      const ns = sp * Math.exp(-ROLL_K * dt) - (ROLL_C + (b.drag || 0)) * dt; // drag: a soft touch dies quickly
      if (ns < STOP_SPEED) { b.vx = 0; b.vy = 0; } else { b.vx *= ns / sp; b.vy *= ns / sp; }
      b.x += b.vx * dt; b.y += b.vy * dt;
    }
  }
  return bounced;
}

// Predicted free-ball path: samples every `every` ticks for `seconds`.
export function predictPath(ball, seconds = 2.5, every = 3) {
  const b = { x: ball.x, y: ball.y, z: ball.z, vx: ball.vx, vy: ball.vy, vz: ball.vz, spin: ball.spin || 0, back: ball.back || 0, drag: ball.drag || 0 };
  const out = [{ x: b.x, y: b.y, z: b.z, t: 0 }];
  const n = Math.round(seconds / DT);
  for (let i = 1; i <= n; i++) {
    stepBall(b, DT);
    if (i % every === 0) out.push({ x: b.x, y: b.y, z: b.z, t: i * DT });
  }
  return out;
}

// Initial speed for a ground ball to cover distance d and still be moving at va on arrival.
export function groundSpeedFor(d, va) {
  const ck = ROLL_C / ROLL_K;
  let v0 = ROLL_K * d + va;
  for (let i = 0; i < 4; i++) {
    const T = Math.log((v0 + ck) / (va + ck)) / ROLL_K;
    v0 = va + ROLL_K * d + ROLL_C * T;
  }
  return v0;
}

// How far a ground ball launched at v0 has rolled after t seconds (it stops, it stays).
export function groundDist(v0, t) {
  const ck = ROLL_C / ROLL_K;
  const tStop = Math.log((v0 + ck) / ck) / ROLL_K;
  const tt = Math.min(t, tStop);
  return ((v0 + ck) / ROLL_K) * (1 - Math.exp(-ROLL_K * tt)) - ck * tt;
}

// Time a ground ball launched at v0 needs to travel d (Infinity if it stops first).
export function groundTimeFor(d, v0) {
  const ck = ROLL_C / ROLL_K;
  // distance(t) = (v0+ck)/k*(1-e^{-kt}) - ck*t ; solve numerically
  let lo = 0, hi = 8;
  const dist = (t) => ((v0 + ck) / ROLL_K) * (1 - Math.exp(-ROLL_K * t)) - ck * t;
  const tStop = Math.log((v0 + ck) / ck) / ROLL_K;
  if (dist(Math.min(tStop, hi)) < d) return Infinity;
  hi = Math.min(tStop, hi);
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (dist(mid) < d) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Horizontal speed that covers d in time T through air drag.
export function airSpeedFor(d, T) {
  return (d * AIR_K) / (1 - Math.exp(-AIR_K * T));
}

// Time an airborne ball at horizontal speed s needs to cover d.
export function airTimeFor(d, s) {
  const r = (d * AIR_K) / s;
  if (r >= 0.98) return Infinity;
  return -Math.log(1 - r) / AIR_K;
}

// Vertical launch speed so the ball is at height h after T seconds (from start height z0).
export function launchVz(h, T, z0 = BALL_R) {
  return (h - z0 + 0.5 * G * T * T) / T;
}
