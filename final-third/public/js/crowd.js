// The crowd in the far stand. Pre-drawn tiles of seated spectators (shirts mostly in the home
// colours, some in the away colours, the rest everyday clothes; heads, hair, the odd scarf or
// flag), seat rows, steps and aisles, in several frames: settling, shuffling, half the stand on
// its feet when an attack builds, and arms up and jumping for a goal. The stand is drawn in
// horizontal bands, each scaled for its distance from the camera, so the upper tier is smaller
// and the whole crowd moves with the camera like the rest of the stadium.

const R = 22;                 // tile resolution, pixels per metre
const SEAT_W = 0.56, ROW_D = 0.82;
const COLS = 48, ROWS = 8;    // a tile is 48 seats by 8 rows; aisles every 16 seats
const TW = Math.round(COLS * SEAT_W * R), TH = Math.round(ROWS * ROW_D * R);
const SKIN = ['#f1c7a5', '#e0ac85', '#c68863', '#8d5a3b', '#5e3b26'];
const HAIR = ['#1f1b16', '#3b2a1a', '#6b4423', '#a0703a', '#d9b77a', '#9ca3af', '#111111'];
const PLAIN = ['#e5e7eb', '#1f2937', '#374151', '#6b7280', '#1e3a8a', '#7c2d12', '#065f46', '#f8fafc', '#111827', '#b45309'];

function rng(seed) { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

function shadeHex(col, k) {
  if (col[0] !== '#' || col.length !== 7) return col;
  const c = (i) => Math.max(0, Math.min(255, Math.round(parseInt(col.slice(i, i + 2), 16) * k)));
  return `rgb(${c(1)},${c(3)},${c(5)})`;
}

export class Crowd {
  constructor(ctx, homeKit, awayKit) {
    this.ctx = ctx;
    const r = rng(1234);
    // One fixed set of people, drawn in each frame's state.
    this.people = [];
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        if (col % 16 === 15) continue; // aisle
        if (r() < 0.04) continue;      // empty seat
        const u = r();
        const kit = u < 0.58 ? homeKit : u < 0.72 ? awayKit : null;
        const shirt = kit ? (r() < 0.8 ? kit.shirt : kit.sleeve) : PLAIN[Math.floor(r() * PLAIN.length)];
        this.people.push({
          row, col, shirt, kit,
          skin: SKIN[Math.floor(r() * SKIN.length)], hair: HAIR[Math.floor(r() * HAIR.length)],
          bald: r() < 0.08, scarf: kit && r() < 0.18, flag: kit && r() < 0.025,
          w: 0.4 + r() * 0.08, jit: r() * Math.PI * 2, eager: r(),
        });
      }
    }
    // Frames: 0-2 seated (shuffling), 3-4 half the stand up (attack), 5-6 everyone up, arms up (goal).
    this.frames = [];
    for (let f = 0; f < 3; f++) this.frames.push(this.tile({ up: 0, arms: 0, f }));
    for (let f = 0; f < 2; f++) this.frames.push(this.tile({ up: 0.5, arms: 0.15, f }));
    for (let f = 0; f < 2; f++) this.frames.push(this.tile({ up: 1, arms: 0.7, f, jump: f }));
    this.patterns = this.frames.map((c) => ctx.createPattern(c, 'repeat'));
    this.goalT = 0;
  }

  tile({ up, arms, f, jump = 0 }) {
    const c = document.createElement('canvas');
    c.width = TW; c.height = TH;
    const g = c.getContext('2d');
    // Concrete terrace and seat rows.
    g.fillStyle = '#20283a'; g.fillRect(0, 0, TW, TH);
    for (let row = 0; row < ROWS; row++) {
      const y = row * ROW_D * R;
      g.fillStyle = '#2b3448'; g.fillRect(0, y + ROW_D * R * 0.72, TW, ROW_D * R * 0.28); // step
      g.fillStyle = '#1d4ed8';                                                              // seat backs
      for (let col = 0; col < COLS; col++) {
        if (col % 16 === 15) continue;
        g.fillRect(col * SEAT_W * R + 1.5, y + ROW_D * R * 0.42, SEAT_W * R - 3, ROW_D * R * 0.22);
      }
    }
    // Aisle steps.
    for (let col = 15; col < COLS; col += 16) {
      g.fillStyle = '#394257'; g.fillRect(col * SEAT_W * R, 0, SEAT_W * R, TH);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      for (let y = 0; y < TH; y += ROW_D * R / 2) g.fillRect(col * SEAT_W * R, y, SEAT_W * R, 1);
    }
    const r = rng(77 + f * 31);
    // Each person is drawn three times, a tile-height apart, so the ones at the tile's edges wrap
    // round seamlessly when it repeats.
    const people = [];
    for (const dy of [-1, 0, 1]) for (const p of this.people) people.push({ ...p, row: p.row + dy * ROWS });
    for (const p of people) {
      const standing = up >= 1 || (up > 0 && p.eager < up);
      const cx = (p.col + 0.5) * SEAT_W * R + Math.sin(p.jit + f * 2.1) * 0.6;
      const seatY = (p.row + 0.62) * ROW_D * R;
      const lift = (standing ? 0.34 * R : 0) + (jump && standing ? (r() < 0.6 ? 0.1 * R : 0) : 0) + (r() < 0.2 ? 0.6 : 0);
      const bodyH = (standing ? 0.62 : 0.44) * R, bodyW = p.w * R;
      const top = seatY - bodyH - lift;
      // Body: shirt with a lit left side and a darker right.
      g.fillStyle = shadeHex(p.shirt, 0.92);
      g.beginPath(); g.roundRect(cx - bodyW / 2, top, bodyW, bodyH + lift, bodyW * 0.3); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(cx, top + 2, bodyW / 2 - 1, bodyH + lift - 2);
      if (p.scarf) { g.fillStyle = p.kit.trim || '#fff'; g.fillRect(cx - bodyW / 2, top + 1.5, bodyW, 2); }
      // Arms: raised for a goal (some clapping overhead), or by the sides.
      const armsUp = standing && (r() < arms || (arms > 0.5 && p.eager > 0.3));
      if (armsUp) {
        g.strokeStyle = p.skin; g.lineWidth = 1.6; g.lineCap = 'round';
        const sw = (r() - 0.5) * 2;
        g.beginPath(); g.moveTo(cx - bodyW / 2 + 1, top + 2); g.lineTo(cx - bodyW / 2 - 1 + sw, top - 0.45 * R); g.stroke();
        g.beginPath(); g.moveTo(cx + bodyW / 2 - 1, top + 2); g.lineTo(cx + bodyW / 2 + 1 - sw, top - 0.45 * R); g.stroke();
      }
      // Head.
      const hr = 0.11 * R, hy = top - hr * 0.9;
      g.fillStyle = p.skin; g.beginPath(); g.arc(cx, hy, hr, 0, Math.PI * 2); g.fill();
      if (!p.bald) { g.fillStyle = p.hair; g.beginPath(); g.arc(cx, hy - hr * 0.25, hr * 0.95, Math.PI * 1.05, Math.PI * 1.95); g.fill(); }
      if (p.flag && standing) {
        g.strokeStyle = '#d1d5db'; g.lineWidth = 1; g.beginPath(); g.moveTo(cx + bodyW / 2, top); g.lineTo(cx + bodyW / 2, top - 0.9 * R); g.stroke();
        const wv = Math.sin(f * 2.5 + p.jit) * 2;
        g.fillStyle = p.kit.shirt; g.fillRect(cx + bodyW / 2, top - 0.9 * R + wv * 0.3, 0.55 * R, 0.32 * R);
        g.fillStyle = p.kit.trim || '#fff'; g.fillRect(cx + bodyW / 2, top - 0.9 * R + 0.12 * R + wv * 0.3, 0.55 * R, 0.07 * R);
      }
    }
    return c;
  }

  onGoal() { this.goalT = 6; }

  // Which frame to show now: excitement 0..1 (the ball near a goal) brings them to their feet.
  frame(time, dt, exc) {
    this.goalT = Math.max(0, this.goalT - dt);
    if (this.goalT > 0) return 5 + (Math.floor(time * 6) & 1);
    if (exc > 0.55) return 3 + (Math.floor(time * 2.5) & 1);
    return Math.floor(time * 0.8) % 3;
  }

  // Fill the stand (screen polygon from the renderer) band by band. P: world -> screen.
  draw(ren, x0, x1, yb, depth, height, frame) {
    const ctx = ren.ctx;
    const pat = this.patterns[frame];
    const slope = Math.hypot(depth, height);
    const bands = 9;
    for (let i = 0; i < bands; i++) {
      const u0 = i / bands, u1 = (i + 1) / bands;
      const p0 = ren.P(ren.camX, yb - depth * u0, 0.9 + height * u0);
      const p1 = ren.P(ren.camX, yb - depth * u1, 0.9 + height * u1);
      const um = (u0 + u1) / 2;
      const pm = ren.P(ren.camX, yb - depth * um, 0.9 + height * um);
      const sx = pm.s / R;                                // horizontal: metres at this distance
      const sy = (p0.y - p1.y) / (slope * (u1 - u0) * R);  // vertical: this band's slope on screen
      if (!(sx > 0) || !(sy > 0)) continue;
      // Anchor the pattern to the world: a seat's x stays put as the camera pans; rows run on
      // continuously up the slope from the front of the stand.
      const ox = pm.x - ren.camX * pm.s;
      const oy = p0.y + slope * u0 * R * sy;
      pat.setTransform(new DOMMatrix().translate(ox, oy).scale(sx, sy));
      ctx.fillStyle = pat;
      const L = ren.P(x0, yb - depth * um, 0.9 + height * um), Rr = ren.P(x1, yb - depth * um, 0.9 + height * um);
      ctx.fillRect(Math.min(L.x, Rr.x) - 2, p1.y - 0.5, Math.abs(Rr.x - L.x) + 4, p0.y - p1.y + 1);
    }
  }
}
