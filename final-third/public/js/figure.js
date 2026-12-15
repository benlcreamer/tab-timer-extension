// Player figure: a small skeleton posed from the snapshot (gait phase, speed, action progress)
// in the player's own frame — f forward, s to his left, z up, in metres — and projected through
// the broadcast camera by the renderer, so limbs read correctly from every angle.
import { ANIM } from '../shared/constants.js';
import { clamp } from '../shared/util.js';

export const BONES = { thigh: 0.46, shin: 0.46, upper: 0.3, fore: 0.28 };

const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ease = (t) => t * t * (3 - 2 * t);

// Two-bone IK: the middle joint between `a` and `c`, bent toward `bend`. Returns [joint, end]
// (the end is pulled in if out of reach).
export function ik(a, c, l1, l2, bend) {
  let dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2];
  let d = Math.hypot(dx, dy, dz);
  const max = l1 + l2 - 1e-3;
  if (d > max) { const k = max / d; dx *= k; dy *= k; dz *= k; d = max; c = [a[0] + dx, a[1] + dy, a[2] + dz]; }
  if (d < 1e-4) return [[a[0] + bend[0] * l1, a[1] + bend[1] * l1, a[2] + bend[2] * l1], c];
  const ux = dx / d, uy = dy / d, uz = dz / d;
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const dot = bend[0] * ux + bend[1] * uy + bend[2] * uz;
  let nx = bend[0] - dot * ux, ny = bend[1] - dot * uy, nz = bend[2] - dot * uz;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  return [[a[0] + ux * x + nx * h, a[1] + uy * x + ny * h, a[2] + uz * x + nz * h], c];
}

// Upright body from a few targets: hip height, forward lean, both feet and both hands.
function upright(hipZ, lean, feet, hands, lift = 0) {
  const up = hipZ - 0.95 + lift;
  const hip = [[0, 0.1, hipZ + lift], [0, -0.1, hipZ + lift]];
  const sh = [[lean, 0.2, 1.45 + up], [lean, -0.2, 1.45 + up]];
  return {
    hip, sh,
    neck: [lean * 1.12, 0, 1.54 + up],
    head: [lean * 1.22 + 0.02, 0, 1.68 + up],
    feet: feet.map((f) => [f[0], f[1], f[2] + lift]),
    hands: hands.map((h) => [h[0], h[1], h[2] + lift]),
    kneeBend: [1, 0, 0.15], elbowBend: [-1, 0, -0.35],
  };
}

// opt: { gk, ready (keeper set for a shot), time (seconds, for celebrations) }
export function pose(p, opt = {}) {
  const a = p.anim;
  const side = [1, -1];

  if (a === ANIM.SLIDE) {
    return {
      hip: [[0, 0.1, 0.3], [0, -0.1, 0.3]], sh: [[-0.42, 0.19, 0.64], [-0.42, -0.19, 0.64]],
      neck: [-0.5, 0, 0.72], head: [-0.6, 0, 0.84],
      feet: [[0.32, 0.17, 0.08], [0.86, -0.1, 0.12]],
      hands: [[-0.62, 0.42, 0.08], [-0.15, -0.4, 0.95]],
      kneeBend: [0.3, 0, 1], elbowBend: [0, 0, 1], pitch: 0.4,
    };
  }
  if (a === ANIM.DOWN) {
    return {
      hip: [[0, 0.1, 0.13], [0, -0.1, 0.13]], sh: [[-0.55, 0.19, 0.16], [-0.55, -0.19, 0.16]],
      neck: [-0.65, 0, 0.16], head: [-0.8, 0, 0.15],
      feet: [[0.88, 0.14, 0.1], [0.82, -0.12, 0.18]],
      hands: [[-0.32, 0.46, 0.08], [-0.4, -0.44, 0.1]],
      kneeBend: [0, 0, 1], elbowBend: [0, 0, 1], pitch: 1,
    };
  }
  if (a === ANIM.DIVE) {
    // Body laid out sideways along s, at the height of the save.
    const sd = opt.diveSide || 1;
    const h = Math.min(1.6, Math.abs(p.ex) / 100);
    const z0 = 0.32 + h * 0.55;
    return {
      hip: [[0.1, -sd * 0.05, z0], [-0.1, -sd * 0.05, z0]],
      sh: [[0.19, sd * 0.48, z0 + 0.08 + h * 0.15], [-0.19, sd * 0.48, z0 + 0.08 + h * 0.15]],
      neck: [0, sd * 0.58, z0 + 0.12 + h * 0.17], head: [0, sd * 0.74, z0 + 0.18 + h * 0.2],
      feet: [[0.2, -sd * 0.84, z0 - 0.08], [-0.02, -sd * 0.78, z0 + 0.06]],
      hands: [[0.3, sd * 1.18, z0 + 0.3 + h * 0.3], [0.12, sd * 1.2, z0 + 0.4 + h * 0.3]],
      kneeBend: [1, 0, 0], elbowBend: [0, 0, 1], pitch: 1,
    };
  }

  if (a === ANIM.KICK || a === ANIM.TACKLE) {
    const k = (p.ex % 1000) / 100;
    const str = [0.6, 0.85, 1][Math.floor(p.ex / 1000)] || 0.6;
    if (a === ANIM.TACKLE) {
      const t = ease(Math.min(1, k * 2));
      return upright(0.86 - 0.06 * t, 0.12, [[-0.12, 0.16, 0.08], lerp3([0.1, -0.1, 0.08], [0.68, -0.06, 0.1], t)],
        [[0.05, 0.42, 1.15], [-0.05, -0.42, 1.12]]);
    }
    let foot;
    if (k < 0.5) foot = lerp3([0, -0.12, 0.08], [-0.36 * str, -0.1, 0.12 + 0.42 * str], ease(k / 0.5));
    else foot = lerp3([0.3, -0.06, 0.12], [0.45 + 0.2 * str, -0.02, 0.22 + 0.55 * str * str], ease((k - 0.5) / 0.5));
    const lean = k < 0.5 ? -0.02 : 0.05 * str;
    return upright(0.93, lean, [[0.14, 0.17, 0.08], foot], [[0.15, 0.5, 1.2], [-0.25, -0.3, 1.0]]);
  }

  if (a === ANIM.THROW) {
    const k = (p.ex % 1000) / 100;
    const hz = k < 0.5 ? 2.0 : 1.9 - (k - 0.5) * 0.6;
    const hf = k < 0.5 ? -0.16 * ease(k / 0.5) : -0.16 + 0.6 * ease((k - 0.5) / 0.5);
    return upright(0.95, k < 0.5 ? -0.08 : 0.08, [[0.18, 0.13, 0.08], [-0.2, -0.13, 0.08]], [[hf, 0.13, hz], [hf, -0.13, hz]]);
  }
  if (a === ANIM.HOLD) {
    return upright(0.95, 0.04, [[0.03, 0.13, 0.08], [-0.03, -0.13, 0.08]], [[0.28, 0.1, 1.18], [0.28, -0.1, 1.18]]);
  }
  if (a === ANIM.JUMP) {
    const lift = Math.max(0, p.ex) / 100;
    return upright(0.95, 0.06, [[-0.08, 0.11, 0.3], [0.02, -0.11, 0.22]], [[0.05, 0.4, 1.55], [0.05, -0.4, 1.5]], lift);
  }
  if (a === ANIM.CELEB) {
    const t = opt.time || 0;
    const w = Math.sin(t * 7);
    const lift = Math.abs(Math.sin(t * 5)) * 0.18;
    return upright(0.95, 0.02, [[0.05, 0.16, 0.12], [-0.05, -0.16, 0.08]], [[0.12 + w * 0.05, 0.36, 2.05], [0.12 - w * 0.05, -0.36, 2.02]], lift);
  }

  // Run / jog / walk / stand.
  const sp = a === ANIM.RUN ? p.ex / 10 : 0;
  const moving = sp > 0.35;
  if (!moving) {
    if (opt.gk && opt.ready) {
      return upright(0.8, 0.13, [[0.08, 0.27, 0.08], [0.08, -0.27, 0.08]], [[0.32, 0.34, 1.0], [0.32, -0.34, 1.0]]);
    }
    const br = Math.sin((opt.time || 0) * 2.1 + (p.x + p.y)) * 0.006; // breathing
    return upright(0.955 + br, 0.03, [[0.04, 0.13, 0.08], [-0.02, -0.13, 0.08]], [[0.02, 0.27, 0.86 + br], [0.0, -0.27, 0.86 + br]]);
  }
  const run = clamp((sp - 2) / 6, 0, 1); // 0 walking .. 1 flat-out sprint
  const ph = p.ph * Math.PI * 2;
  const stride = clamp(0.1 + sp * 0.055, 0.12, 0.55);
  const lean = 0.03 + run * 0.13;
  const hipZ = 0.95 - run * 0.05 + Math.cos(ph * 2) * (0.01 + 0.025 * run);
  const feet = [], hands = [];
  for (let i = 0; i < 2; i++) {
    const q = ph + (i ? Math.PI : 0);
    const c = Math.cos(q), sn = Math.sin(q);
    const swing = sn < 0; // foot travelling forward through the air
    const liftZ = swing ? -sn * (0.05 + 0.18 * run) : 0;
    const heel = swing && c < 0 ? -c * -sn * run * 0.4 : 0; // heel kicks up behind at pace
    feet.push([c * stride - heel * 0.35, side[i] * 0.11, 0.08 + liftZ + heel]);
    // Arms opposite the legs, pumping from the shoulder with the elbow bent more as the pace rises.
    const amp = 0.1 + 0.22 * run;
    const hf = -c * amp;
    const fwd = Math.max(0, hf), bwd = Math.max(0, -hf);
    hands.push([lean + hf, side[i] * (0.24 - fwd * 0.18), 0.94 + run * 0.1 + fwd * (0.4 + run * 0.35) + bwd * 0.3 * run]);
  }
  const P = upright(hipZ, lean, feet, hands);
  P.elbowBend = [-1, 0, -0.25 + run * 0.2];
  P.heel = feet.map((f) => clamp((f[2] - 0.08) * 2, 0, 1));
  return P;
}
