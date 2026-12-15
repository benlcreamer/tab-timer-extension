// Player figure: a small skeleton posed from the snapshot (gait phase, speed, action progress)
// in the player's own frame — f forward, s to his left, z up, in metres — and projected through
// the broadcast camera by the renderer, so limbs read correctly from every angle.
import { ANIM } from '../shared/constants.js';
import { clamp } from '../shared/util.js';

export const BONES = { thigh: 0.46, shin: 0.46, upper: 0.3, fore: 0.28 };

const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ease = (t) => t * t * (3 - 2 * t);
const lerpN = (a, b, t) => a + (b - a) * t;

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

// Goalkeeper dive, from the snapshot's extra field: side, save height and progress (0..1 in the
// air, 1..2 down on the grass). Push off the near leg, the body rolls from upright to laid out
// along the goal line with both arms stretched toward the ball, rising and falling on an arc;
// then he lands on his side and the arms come in.
function divePose(p, sd) {
  const v = Math.abs(p.ex);
  const h = Math.min(1.6, Math.floor(v / 100) / 10);       // save height above ~0.4 m
  const prog = (v % 100) / 49;
  const high = clamp(h / 1.6, 0, 1);
  // Body frame before rolling: an upright keeper with his arms up and out to the dive side.
  const air = Math.min(1, prog);
  const push = ease(clamp(air / 0.25, 0, 1));               // load and push off the near foot
  const lay = ease(clamp((air - 0.1) / 0.6, 0, 1));         // roll toward horizontal
  const land = ease(clamp((prog - 1) * 2.2, 0, 1));         // down on the grass
  const rollMax = (Math.PI / 2) * (1 - 0.32 * high);        // high dives stay more upright
  const roll = rollMax * lay + (Math.PI / 2 - rollMax) * land;
  // Hip height: crouch a little, spring up on an arc toward the height of the save, then fall.
  const peak = 0.5 + h * 0.65;
  const zAir = air < 0.2 ? 0.86 - 0.08 * push : lerpN(0.78, peak, ease(clamp((air - 0.2) / 0.45, 0, 1))) + 0.12 * Math.sin(Math.PI * clamp((air - 0.2) / 0.8, 0, 1));
  const zh = zAir * (1 - land) + 0.2 * land;
  // Limbs in the unrolled body frame (f forward, s to the dive side * sd, z up from the hip).
  const armUp = ease(clamp(air / 0.35, 0, 1));
  const body = {
    hip: [[0.05, 0.1, 0], [-0.05, -0.1, 0]],
    sh: [[0.06, 0.2, 0.5], [-0.04, -0.2, 0.5]],
    neck: [0.04, 0.02, 0.6], head: [0.06, 0.03, 0.74],
    feet: [[0.08, 0.22 - 0.12 * lay, -0.8 + 0.2 * push * (1 - lay)], [-0.06 - 0.1 * lay, -0.24 - 0.06 * lay, -0.8 + 0.06 * lay]],
    hands: [[0.3 - 0.12 * armUp, 0.32 - 0.12 * armUp, 0.05 + 1.05 * armUp - 0.35 * land], [0.3 - 0.16 * armUp, -0.28 + 0.36 * armUp, 0.05 + 1.08 * armUp - 0.4 * land]],
  };
  const c = Math.cos(roll), sn = Math.sin(roll);
  // Roll about the forward axis through the hip, toward the dive side.
  // Then turn the laid-out body a little forward (toward the ball, as keepers attack it) rather
  // than flat along the goal line.
  const yaw = 0.5 * lay, cy = Math.cos(-sd * yaw), sy = Math.sin(-sd * yaw);
  const R = ([f, s, z]) => {
    const s1 = s * sd;
    const s2 = s1 * c + sd * z * sn, z2 = zh + z * c - s * sn;
    return [f * cy - s2 * sy, f * sy + s2 * cy, z2];
  };
  const mapK = (arr) => arr.map(R);
  const out = {
    hip: mapK(body.hip), sh: mapK(body.sh), neck: R(body.neck), head: R(body.head),
    feet: mapK(body.feet), hands: mapK(body.hands),
    kneeBend: [1, 0, 0.2], elbowBend: [0, -sd * 0.4, -0.6], pitch: lay > 0.3 ? 1 : 0,
  };
  // Nothing below the grass.
  for (const k of ['feet', 'hands']) out[k] = out[k].map((q) => [q[0], q[1], Math.max(0.05, q[2])]);
  for (const k of ['hip', 'sh']) out[k] = out[k].map((q) => [q[0], q[1], Math.max(0.12, q[2])]);
  out.neck[2] = Math.max(0.14, out.neck[2]); out.head[2] = Math.max(0.15, out.head[2]);
  return out;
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
  if (a === ANIM.DIVE) return divePose(p, opt.diveSide || 1);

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
    // Header: dip and spring, arms swinging up and out for height, body arched back on the way
    // up; once he's made contact the head and shoulders snap forward through the ball and the
    // arms pull down. Knees tuck under him in the air, then he lands.
    const k = (Math.max(0, p.ex) % 100) / 99;
    const nod = p.ex >= 100;
    const dip = k < 0.15 ? Math.sin((k / 0.15) * Math.PI) * 0.12 : 0;
    const lift = k < 0.15 ? 0 : Math.sin(((k - 0.15) / 0.85) * Math.PI) * 0.5;
    const air = clamp(lift / 0.5, 0, 1);
    const lean = nod ? 0.26 : -0.1 * air + 0.08 * (dip / 0.12);
    const armUp = nod ? 0.2 : air;
    const feet = [[-0.1 - 0.12 * air, 0.12, 0.08 + 0.28 * air], [0.04 - 0.06 * air, -0.12, 0.08 + 0.16 * air]];
    const hands = [
      [0.12 + (nod ? -0.2 : 0), 0.38 + 0.12 * armUp, 1.0 + 0.45 * armUp],
      [0.12 + (nod ? -0.2 : 0), -0.38 - 0.12 * armUp, 1.0 + 0.42 * armUp],
    ];
    return upright(0.95 - dip, lean, feet, hands, lift);
  }
  if (a === ANIM.CELEB && p.ex > 10) {
    // Running away to celebrate: the full running gait, arms out wide like wings, then one fist
    // punched up as he slows toward the flag.
    const P = pose({ ...p, anim: ANIM.RUN }, opt);
    const t = opt.time || 0;
    const slow = clamp((3.5 - p.ex / 10) / 2, 0, 1);
    const bank = Math.sin(t * 3) * 0.12;
    P.hands = [
      [0.05, 0.85, 1.38 + bank + slow * 0.75],
      [0.05 + slow * 0.15, -0.85 + slow * 0.55, 1.38 - bank - slow * 0.25],
    ];
    P.elbowBend = [0, 0, -1];
    return P;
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
