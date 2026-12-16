// Canvas renderer: a broadcast-style side camera with true perspective, drawn in 2D.
// Everything is rendered from decoded snapshots, so local and online play look identical.

import { PITCH, PHASE, ANIM, BTN } from '../shared/constants.js';
import { THROUGH_FULL } from '../shared/sim/actions.js';
import { clamp } from '../shared/util.js';
import { pose, ik, BONES } from './figure.js';
import { Crowd } from './crowd.js';

const { HL, HW, GOAL_HW, GOAL_H, NET_D } = PITCH;
const CAM = { back: 64, height: 30, zoom: 2.05, followY: 0.5 };
const SKIN = ['#f1c7a5', '#e0ac85', '#c68863', '#8d5a3b', '#5e3b26'];
const BOOTS = ['#0b0b0b', '#f1f5f9', '#111827', '#1d4ed8', '#ea580c', '#0b0b0b', '#be123c'];
// Darken (k < 1) or lighten a colour given as #rrggbb or rgb(r,g,b).
function shade(col, k) {
  if (k === 1 || typeof col !== 'string') return col;
  let r, g, b;
  if (col[0] === '#' && col.length === 7) { r = parseInt(col.slice(1, 3), 16); g = parseInt(col.slice(3, 5), 16); b = parseInt(col.slice(5, 7), 16); }
  else { const m = col.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/); if (!m) return col; r = +m[1]; g = +m[2]; b = +m[3]; }
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}
const HAIR = ['#1f1b16', '#3b2a1a', '#6b4423', '#a0703a', '#d9b77a', '#111111'];
const CURSOR_COL = ['#38bdf8', '#fb7185'];
// Floodlight pylons at the four corners of the stadium (shadows point away from each).
const LIGHTS = [[-HL - 22, -HW - 30], [HL + 22, -HW - 30], [-HL - 22, HW + 30], [HL + 22, HW + 30]];
// Large faint tone variations across the grass: [x, y, rx, ry, colour].
const PATCHES = (() => {
  let seed = 11;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const out = [];
  for (let i = 0; i < 10; i++) {
    const light = r() < 0.5;
    out.push([(r() * 2 - 1) * (HL + 4), (r() * 2 - 1) * (HW + 2), 5 + r() * 8, 4 + r() * 6,
      light ? `rgba(190,215,120,${(0.04 + r() * 0.05).toFixed(3)})` : `rgba(10,40,15,${(0.05 + r() * 0.06).toFixed(3)})`]);
  }
  return out;
})();
const SPONSORS = ['KICKR', 'VOLTRA', 'NORTHWIND AIR', 'PITCHSIDE', 'OAKLEAF BANK', 'FIZZCO', 'TOUCHLINE TV', 'GRASSHOPPER'];

export class Renderer {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.camX = 0; this.camY = 0;
    this.touch = false; // set by the touch pad: moves HUD pieces out from under the thumbs
    this.setup = null;
    this.fade = 0;
    this.shake = 0;
    this.bannerSeen = -1; this.bannerT = 99; this.banner = null;
    this.captionSeen = -1; this.captionT = 99; this.caption = '';
    this.crowd = makeCrowdPattern(this.ctx);
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.c.clientWidth || window.innerWidth, h = this.c.clientHeight || window.innerHeight;
    this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dpr = dpr;
    this.W = w; this.H = h;
  }

  setSetup(setup) {
    this.setup = setup;
    try { this.crowdSim = new Crowd(this.ctx, setup.teams[0].kit, setup.teams[1].kit); } catch (e) { this.crowdSim = null; }
    this.camX = 0; this.camY = 0;
    this.bannerSeen = -1; this.captionSeen = -1;
  }

  onEvent(e) {
    if (e === 'cut') this.fade = 1;
    if (e === 'goal') { this.shake = 0.6; if (this.crowdSim) this.crowdSim.onGoal(); }
  }

  // --- Camera & projection -----------------------------------------------------------------
  updateCamera(s, dt, snap) {
    const b = s.ball;
    const f = this.H * CAM.zoom;
    const depth = Math.hypot(CAM.back, CAM.height);
    const halfW = (this.W / 2) * depth / f;
    const lim = Math.max(0, HL + 7 - halfW);
    // Half and full time: drift over to the tunnel (halfway, far side) as they walk off.
    const off = s.phase === PHASE.HALFTIME || s.phase === PHASE.FULLTIME;
    const tx = off ? 0 : clamp(b.x, -lim, lim);
    const ty = off ? -HW * 0.45 : clamp(b.y * CAM.followY, -HW * 0.45, HW * 0.62);
    const k = snap ? 1 : 1 - Math.exp(-dt * (off ? 0.6 : 3.2));
    this.camX += (tx - this.camX) * k;
    this.camY += (ty - this.camY) * (snap ? 1 : 1 - Math.exp(-dt * 2.2));
    let sx = 0, sy = 0;
    if (this.shake > 0) { sx = (Math.random() - 0.5) * this.shake * 1.2; sy = (Math.random() - 0.5) * this.shake * 0.6; }
    this.C = { x: this.camX + sx, y: this.camY + CAM.back, z: CAM.height + sy };
    const fl = Math.hypot(CAM.back, CAM.height);
    this.fy = -CAM.back / fl; this.fz = -CAM.height / fl;
    this.uy = this.fz; this.uz = -this.fy;
    this.f = f; this.cx = this.W / 2; this.cy = this.H * 0.5;
  }

  P(x, y, z = 0) {
    const rx = x - this.C.x, ry = y - this.C.y, rz = z - this.C.z;
    const depth = ry * this.fy + rz * this.fz;
    const s = this.f / Math.max(depth, 0.5);
    return { x: this.cx + rx * s, y: this.cy - (ry * this.uy + rz * this.uz) * s, s };
  }

  // --- Frame ---------------------------------------------------------------------------------
  frame(s, dt, ui) {
    const ctx = this.ctx;
    if (!this.setup || !s) return;
    this.time = performance.now() / 1000;
    this.dt = dt;
    this.exc = (this.exc || 0) * 0.95 + Math.max(0, Math.min(1, (Math.abs(s.ball.x) - 25) / 27)) * 0.05;
    this.updateCamera(s, dt, ui.snapCamera);
    this.fade = Math.max(0, this.fade - dt * 3.5);
    this.shake = Math.max(0, this.shake - dt);
    if (s.banner.id !== this.bannerSeen) { this.bannerSeen = s.banner.id; this.banner = s.banner; this.bannerT = 0; }
    this.bannerT += dt;
    if (s.caption.id !== this.captionSeen) { this.captionSeen = s.caption.id; this.caption = s.caption.text; this.captionT = 0; }
    this.captionT += dt;

    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, this.W, this.H);
    this.drawStadium();
    this.drawPitch();
    this.drawGoal(-1, true); this.drawGoal(1, true);
    this.drawActors(s, ui);
    this.drawGoal(-1, false); this.drawGoal(1, false);
    this.drawNearBoards();
    this.drawHUD(s, ui);
    if (this.fade > 0) { ctx.fillStyle = `rgba(0,0,0,${Math.min(1, this.fade) * 0.85})`; ctx.fillRect(0, 0, this.W, this.H); }
  }

  quad(pts, fill) {
    const ctx = this.ctx;
    ctx.beginPath();
    pts.forEach(([x, y, z], i) => { const p = this.P(x, y, z); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  drawStadium() {
    const ctx = this.ctx;
    const x0 = this.camX - 140, x1 = this.camX + 140;
    // Stand rising behind the far touchline.
    const yb = -HW - 6;
    const pts = [[x0, yb, 0.9], [x1, yb, 0.9], [x1, yb - 40, 26], [x0, yb - 40, 26]];
    ctx.save();
    this.quad(pts, '#1c2333');
    ctx.clip();
    const top = this.P(this.camX, yb - 40, 26), bot = this.P(this.camX, yb, 0.9);
    if (this.crowdSim) {
      this.crowdSim.draw(this, x0, x1, yb, 40, 25.1, this.crowdSim.frame(this.time, this.dt || 0.016, this.exc || 0));
    } else {
      const sc = clamp((bot.s) / 14, 0.5, 2);
      ctx.translate(0, bot.y);
      ctx.scale(sc, sc);
      ctx.fillStyle = this.crowd;
      ctx.fillRect(-10, (top.y - bot.y) / sc - 10, this.W / sc + 20, (bot.y - top.y) / sc + 20);
    }
    ctx.restore();
    // Shade the upper tier a touch.
    const g = ctx.createLinearGradient(0, top.y, 0, bot.y);
    g.addColorStop(0, 'rgba(5,8,15,0.55)'); g.addColorStop(1, 'rgba(5,8,15,0)');
    ctx.fillStyle = g;
    this.quad(pts, g);
    // Surround (darker grass) and far ad boards.
    this.quad([[x0, -HW - 6, 0], [x1, -HW - 6, 0], [x1, HW + 9, 0], [x0, HW + 9, 0]], '#2e5a35');
    this.drawBoards(-HW - 4.2, x0, x1);
    this.drawTunnel();
  }

  // Players' tunnel at halfway on the far side: a covered walkway coming out through the boards
  // from under the stand, with the dark mouth facing the pitch.
  drawTunnel() {
    const y0 = -HW - 6.2, y1 = -HW - 3.2, hw = 2.1, h = 2.5;
    const wall = '#2a3242', roof = '#3b4456', trim = '#cbd5e1';
    this.quad([[-hw, y0, 0], [-hw, y1, 0], [-hw, y1, h], [-hw, y0, h]], wall);
    this.quad([[hw, y0, 0], [hw, y1, 0], [hw, y1, h], [hw, y0, h]], wall);
    this.quad([[-hw, y0, h], [hw, y0, h], [hw, y1, h + 0.25], [-hw, y1, h + 0.25]], roof);
    this.quad([[-hw, y1, 0], [hw, y1, 0], [hw, y1, h + 0.25], [-hw, y1, h + 0.25]], trim);
    this.quad([[-hw + 0.25, y1 + 0.01, 0], [hw - 0.25, y1 + 0.01, 0], [hw - 0.25, y1 + 0.01, h - 0.15], [-hw + 0.25, y1 + 0.01, h - 0.15]], '#06080d');
  }

  drawBoards(y, x0, x1) {
    const ctx = this.ctx;
    this.quad([[x0, y, 0], [x1, y, 0], [x1, y, 0.95], [x0, y, 0.95]], '#0f172a');
    const a = this.P(0, y, 0.95), b = this.P(0, y, 0);
    const h = b.y - a.y;
    const s = a.s;
    ctx.save();
    ctx.font = `800 ${Math.max(6, h * 0.62)}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const seg = 22;
    const start = Math.floor(x0 / seg) * seg;
    for (let x = start; x < x1; x += seg) {
      const i = ((Math.round(x / seg) % SPONSORS.length) + SPONSORS.length) % SPONSORS.length;
      const p = this.P(x, y, 0.47);
      ctx.fillStyle = i % 2 ? '#1d4ed8' : '#0f766e';
      ctx.fillRect(p.x, a.y, seg * s - 2, h);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(SPONSORS[i], p.x + 6, p.y);
    }
    ctx.restore();
  }

  drawNearBoards() {
    const y = HW + 5;
    const p = this.P(this.camX, y, 0);
    if (p.y > this.H + 5) return;
    this.drawBoards(y, this.camX - 140, this.camX + 140);
  }

  drawPitch() {
    const ctx = this.ctx;
    const X0 = -HL - 10, X1 = HL + 10, Y0 = -HW - 4.2, Y1 = HW + 5;
    // Mowing stripes run right out to the boards, as on a real pitch.
    const n = 18, w = (2 * HL) / n;
    for (let k = Math.floor((X0 + HL) / w); k < Math.ceil((X1 + HL) / w); k++) {
      const xa = Math.max(X0, -HL + k * w), xb = Math.min(X1, -HL + (k + 1) * w);
      const a = this.P(xb, Y1, 0), b = this.P(xb, Y0, 0), c = this.P(xa, Y0, 0), d = this.P(xa, Y1, 0);
      if (Math.max(a.x, b.x) < 0 || Math.min(c.x, d.x) > this.W) continue;
      this.quad([[xa, Y0, 0], [xb, Y0, 0], [xb, Y1, 0], [xa, Y1, 0]], k & 1 ? '#3e7845' : '#47844d');
    }
    const grass = [[X0, Y0, 0], [X1, Y0, 0], [X1, Y1, 0], [X0, Y1, 0]];
    // Uneven tone and worn areas: goalmouths, penalty spots and the centre circle take the most wear.
    for (const pt of PATCHES) this.groundBlob(pt[0], pt[1], pt[2], pt[3], pt[4]);
    for (const sd of [-1, 1]) {
      this.groundBlob(sd * (HL - 2.6), 0, 3.2, 4.2, 'rgba(176,160,96,0.34)');
      this.groundBlob(sd * (HL - 1.2), 0, 1.6, 2.6, 'rgba(160,140,82,0.32)');
      this.groundBlob(sd * (HL - PITCH.PEN_SPOT), 0, 1.3, 1.1, 'rgba(170,155,95,0.26)');
    }
    this.groundBlob(0, 0, 3.4, 2.8, 'rgba(170,160,96,0.16)');
    // Floodlight falloff: a touch darker toward the far stand and the corners.
    const far = this.P(0, Y0, 0), near = this.P(0, Y1, 0);
    const g = ctx.createLinearGradient(0, far.y, 0, near.y);
    g.addColorStop(0, 'rgba(0,0,0,0.22)'); g.addColorStop(0.45, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(255,255,240,0.05)');
    this.quad(grass, g);

    // Markings: 12 cm wide on the ground, so they foreshorten with distance like painted lines do.
    ctx.fillStyle = 'rgba(240,246,238,0.92)';
    const M = (pts, closed) => this.groundLine(pts, closed);
    M([[-HL, -HW], [HL, -HW], [HL, HW], [-HL, HW]], true);
    M([[0, -HW], [0, HW]]);
    M(arc(0, 0, PITCH.CIRCLE_R, 0, Math.PI * 2, 64).slice(0, -1), true);
    for (const sd of [-1, 1]) {
      const gx = sd * HL;
      M([[gx, -PITCH.BOX_HW], [gx - sd * PITCH.BOX_D, -PITCH.BOX_HW], [gx - sd * PITCH.BOX_D, PITCH.BOX_HW], [gx, PITCH.BOX_HW]]);
      M([[gx, -PITCH.SIX_HW], [gx - sd * PITCH.SIX_D, -PITCH.SIX_HW], [gx - sd * PITCH.SIX_D, PITCH.SIX_HW], [gx, PITCH.SIX_HW]]);
      const px = gx - sd * PITCH.PEN_SPOT;
      const half = Math.acos((PITCH.BOX_D - PITCH.PEN_SPOT) / PITCH.CIRCLE_R);
      const mid = sd > 0 ? Math.PI : 0;
      M(arc(px, 0, PITCH.CIRCLE_R, mid - half, mid + half, 24));
      this.groundSpot(px, 0, 0.12);
      for (const sy of [-1, 1]) {
        const a0 = Math.atan2(-sy, -sd); // quarter circle facing into the pitch
        M(arc(gx, sy * HW, 1, a0 - Math.PI / 4, a0 + Math.PI / 4, 8));
      }
    }
    this.groundSpot(0, 0, 0.12);
    this.drawFlags(-1);
  }

  // A soft elliptical patch on the grass (rx along the pitch, ry across it).
  groundBlob(x, y, rx, ry, col) {
    const ctx = this.ctx;
    const c = this.P(x, y, 0);
    if (c.x < -rx * c.s * 1.2 || c.x > this.W + rx * c.s * 1.2) return;
    const r = rx * c.s, ryPx = Math.abs(this.P(x, y + ry, 0).y - c.y);
    ctx.save();
    ctx.translate(c.x, c.y); ctx.scale(1, Math.max(0.02, ryPx / r));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, col); g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // A painted line of world width 0.12 m along a polyline on the ground (mitred corners, square
  // ends), never thinner than about a pixel on screen so far lines don't shimmer away.
  groundLine(pts, closed = false) {
    const ctx = this.ctx;
    const nPts = pts.length;
    const L = [], R = [];
    const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l, dx / l, dy / l]; };
    for (let i = 0; i < nPts; i++) {
      const prev = closed ? pts[(i - 1 + nPts) % nPts] : pts[i - 1];
      const next = closed ? pts[(i + 1) % nPts] : pts[i + 1];
      let ox, oy, tx = 0, ty = 0;
      if (prev && next) {
        const a = nrm(prev, pts[i]), b = nrm(pts[i], next);
        let mx = a[0] + b[0], my = a[1] + b[1];
        const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
        const d = Math.max(0.35, mx * a[0] + my * a[1]);
        ox = mx / d; oy = my / d;
      } else {
        const a = prev ? nrm(prev, pts[i]) : nrm(pts[i], next);
        ox = a[0]; oy = a[1];
        const sgn = prev ? 1 : -1; tx = a[2] * sgn; ty = a[3] * sgn; // square cap
      }
      const [x, y] = pts[i];
      const c = this.P(x, y, 0), q = this.P(x + ox * 0.06, y + oy * 0.06, 0);
      const px = Math.hypot(q.x - c.x, q.y - c.y);
      const w = 0.06 * Math.max(1, 0.55 / Math.max(px, 1e-3));
      const ex = x + tx * 0.06, ey = y + ty * 0.06;
      L.push(this.P(ex + ox * w, ey + oy * w, 0)); R.push(this.P(ex - ox * w, ey - oy * w, 0));
    }
    ctx.beginPath();
    if (closed) {
      L.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      R.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
      ctx.fill('evenodd');
    } else {
      L.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(R[i].x, R[i].y);
      ctx.closePath(); ctx.fill();
    }
  }

  groundSpot(x, y, r) {
    const ctx = this.ctx;
    const c = this.P(x, y, 0), e = this.P(x, y + r, 0);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, Math.max(1.4, r * c.s), Math.max(0.9, Math.abs(e.y - c.y)), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Corner flags: far ones go down with the pitch, near ones over the players.
  drawFlags(sy) {
    const ctx = this.ctx;
    for (const sd of [-1, 1]) {
      const x = sd * HL, y = sy * HW;
      const b = this.P(x, y, 0);
      if (b.x < -40 || b.x > this.W + 40) continue;
      const t = this.P(x, y, 1.5);
      ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = Math.max(1, b.s * 0.05);
      ctx.beginPath(); ctx.moveTo(b.x, b.y); const sh = this.P(x + 1.1, y + 0.6, 0); ctx.lineTo(sh.x, sh.y); ctx.stroke();
      ctx.strokeStyle = '#f1f5f9'; ctx.lineWidth = Math.max(1, b.s * 0.045);
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(t.x, t.y); ctx.stroke();
      const wave = Math.sin((this.time || 0) * 3 + sd * 2 + sy) * 0.06;
      const f1 = this.P(x - sd * 0.5, y, 1.42 + wave), f2 = this.P(x, y, 1.18);
      ctx.fillStyle = '#facc15';
      ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(f1.x, f1.y); ctx.lineTo(f2.x, f2.y); ctx.closePath(); ctx.fill();
    }
  }

  // Back half (net) is drawn before players, the frame after them.
  drawGoal(sd, back) {
    const ctx = this.ctx;
    const gx = sd * HL, bx = sd * (HL + NET_D);
    const topBack = GOAL_H * 0.82;
    if (back) {
      ctx.fillStyle = 'rgba(240,244,248,0.12)';
      this.quad([[gx, -GOAL_HW, GOAL_H], [bx, -GOAL_HW, topBack], [bx, GOAL_HW, topBack], [gx, GOAL_HW, GOAL_H]], 'rgba(240,244,248,0.10)');
      this.quad([[bx, -GOAL_HW, 0], [bx, GOAL_HW, 0], [bx, GOAL_HW, topBack], [bx, -GOAL_HW, topBack]], 'rgba(240,244,248,0.13)');
      this.quad([[gx, -GOAL_HW, 0], [bx, -GOAL_HW, 0], [bx, -GOAL_HW, topBack], [gx, -GOAL_HW, GOAL_H]], 'rgba(240,244,248,0.10)');
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 0.7;
      for (let i = 0; i <= 12; i++) {
        const y = -GOAL_HW + (i / 12) * GOAL_HW * 2;
        this.line3([[bx, y, 0], [bx, y, topBack], [gx, y, GOAL_H]]);
      }
      for (let i = 0; i <= 5; i++) {
        const z = (i / 5) * topBack;
        this.line3([[bx, -GOAL_HW, z], [bx, GOAL_HW, z]]);
        this.line3([[gx, -GOAL_HW, z * GOAL_H / topBack], [bx, -GOAL_HW, z]]);
      }
      return;
    }
    const near = this.P(gx, GOAL_HW, 0);
    ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 0.7;
    for (let i = 0; i <= 5; i++) { const z = (i / 5) * topBack; this.line3([[gx, GOAL_HW, z * GOAL_H / topBack], [bx, GOAL_HW, z]]); }
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = Math.max(2, near.s * 0.12);
    ctx.lineCap = 'round';
    this.line3([[gx, -GOAL_HW, 0], [gx, -GOAL_HW, GOAL_H], [gx, GOAL_HW, GOAL_H], [gx, GOAL_HW, 0]]);
    ctx.lineWidth = Math.max(1, near.s * 0.05);
    this.line3([[gx, GOAL_HW, GOAL_H], [bx, GOAL_HW, topBack], [bx, GOAL_HW, 0]]);
    this.line3([[gx, -GOAL_HW, GOAL_H], [bx, -GOAL_HW, topBack], [bx, -GOAL_HW, 0]]);
    this.line3([[bx, -GOAL_HW, topBack], [bx, GOAL_HW, topBack]]);
    ctx.lineCap = 'butt';
  }

  line3(pts) {
    const ctx = this.ctx;
    ctx.beginPath();
    pts.forEach(([x, y, z], i) => { const p = this.P(x, y, z); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.stroke();
  }

  // --- Players & ball ------------------------------------------------------------------------
  drawActors(s, ui) {
    const items = [];
    s.players.forEach((p, i) => { if (p.y > -HW - 3.4) items.push({ y: p.y, i }); }); // through the mouth: in the tunnel
    items.push({ y: s.ball.y + 0.01, ball: true });
    items.sort((a, z) => a.y - z.y);
    // Shadows first so nobody stands on someone else's shadow.
    const ctx = this.ctx;
    for (const it of items) {
      if (it.ball) continue;
      const p = s.players[it.i];
      this.playerShadow(p.x, p.y, p.anim === ANIM.DOWN || p.anim === ANIM.SLIDE || p.anim === ANIM.DIVE ? 0.45 : 1);
    }
    const bs = this.P(s.ball.x, s.ball.y, 0);
    ctx.fillStyle = `rgba(0,0,0,${0.46 - Math.min(0.26, s.ball.z * 0.05)})`;
    ctx.beginPath(); ctx.ellipse(bs.x + s.ball.z * bs.s * 0.06, bs.y, Math.max(2, bs.s * 0.13), Math.max(1, bs.s * 0.06), 0, 0, Math.PI * 2); ctx.fill();

    if (ui.crossAim) this.drawCrossAim(s, ui.crossAim, CURSOR_COL[ui.mySeat]);
    for (const it of items) {
      if (it.ball) this.drawBall(s);
      else this.drawPlayer(s, it.i);
    }
    this.drawFlags(1);
    // Cursor markers on top of everything.
    for (let t = 0; t < 2; t++) {
      const showSeat = ui.humans[t];
      if (!showSeat) continue;
      const id = s.cursors[t];
      if (id == null || id < 0) continue;
      this.drawCursor(s, id, t, ui);
    }
    if (ui.passTarget >= 0) this.drawPassTarget(s, ui.passTarget, CURSOR_COL[ui.mySeat]);
    if (ui.shotAim) this.drawShotAim(s, ui.shotAim, CURSOR_COL[ui.mySeat]);
    if (ui.crossAim) this.drawCrossLabel(ui.crossAim, CURSOR_COL[ui.mySeat]);
  }

  // Four faint shadows, one from each floodlight pylon, plus a darker contact patch under the feet.
  playerShadow(x, y, h) {
    const ctx = this.ctx;
    const c = this.P(x, y, 0);
    if (c.x < -120 || c.x > this.W + 120) return;
    ctx.fillStyle = 'rgba(0,0,0,0.11)';
    for (const [lx, ly] of LIGHTS) {
      let dx = x - lx, dy = y - ly;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d; dy /= d;
      const len = clamp((1.8 * h * d) / 50, 0.5, 2.8), nx = -dy, ny = dx;
      const pts = [[0, 0.15], [len * 0.55, 0.2], [len, 0.11], [len, -0.11], [len * 0.55, -0.2], [0, -0.15]]
        .map(([a, b]) => this.P(x + dx * a + nx * b, y + dy * a + ny * b, 0));
      ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath(); ctx.fill();
    }
    const e = this.P(x, y + 0.16, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(c.x, c.y, c.s * 0.3, Math.max(1, e.y - c.y), 0, 0, Math.PI * 2); ctx.fill();
  }

  // Players are drawn live each frame from the posed skeleton: shaded round limbs, lit faces,
  // kit detail. (Pre-drawn frames were tried and measured: players change facing, pace and stride
  // so constantly that a frame cache missed hundreds of times a second and ran 2-3x slower than
  // drawing live.)
  drawPlayer(s, i) { this.drawPlayerLive(s, i); }

  drawPlayerLive(s, i, baking = false) {
    const ctx = this.ctx;
    const p = s.players[i];
    const team = i < 11 ? 0 : 1;
    const idx = i % 11;
    const T = this.setup.teams[team];
    const meta = T.players[idx];
    const isGK = meta.pos === 'GK';
    const kit = isGK ? { shirt: T.gkColor, sleeve: T.gkColor, shorts: '#111827', socks: T.gkColor, pattern: 'plain', trim: '#ffffff' } : T.kit;
    const base = this.P(p.x, p.y, 0);
    if (!baking && (base.x < -80 || base.x > this.W + 80)) return;
    const u = base.s; // pixels per metre at this depth
    const skin = SKIN[(idx * 7 + team * 3) % SKIN.length];
    const hair = HAIR[(idx * 5 + team) % HAIR.length];
    const cf = Math.cos(p.face), sf = Math.sin(p.face);
    const ownerTeam = s.owner >= 0 ? (s.owner < 11 ? 0 : 1) : -1;
    const ready = isGK && ownerTeam !== team && Math.hypot(s.ball.x - p.x, s.ball.y - p.y) < 28;
    const P = pose(p, { gk: isGK, ready, time: this.time, diveSide: (p.ex < 0 ? -1 : 1) * (cf >= 0 ? 1 : -1) });

    // Player frame (f forward, s left, z up) to screen.
    const W = (j) => this.P(p.x + cf * j[0] - sf * j[1], p.y + sf * j[0] + cf * j[1], j[2]);
    const legs = [0, 1].map((k) => ik(P.hip[k], P.feet[k], BONES.thigh, BONES.shin, P.kneeBend));
    const arms = [0, 1].map((k) => ik(P.sh[k], P.hands[k], BONES.upper, BONES.fore,
      [P.elbowBend[0], P.elbowBend[1] + (k ? -0.35 : 0.35), P.elbowBend[2]]));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const far = cf > 0 ? 1 : 0, near = 1 - far; // index 0 is his right side
    const ol = u > 9 ? 'rgba(10,14,20,0.42)' : null; // thin outline for definition at normal zoom
    // A limb segment, tapered from w0 to w1 (metres), with a soft outline.
    const seg = (a, b, w0, col, w1 = w0) => {
      const A = W(a), B = W(b);
      const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1e-3;
      const nx = -dy / L, ny = dx / L;
      const r0 = Math.max(0.6, w0 * u / 2), r1 = Math.max(0.6, w1 * u / 2);
      const trace = (g) => {
        ctx.beginPath();
        ctx.moveTo(A.x + nx * (r0 + g), A.y + ny * (r0 + g));
        ctx.lineTo(B.x + nx * (r1 + g), B.y + ny * (r1 + g));
        ctx.arc(B.x, B.y, r1 + g, Math.atan2(ny, nx), Math.atan2(-ny, -nx), true);
        ctx.lineTo(A.x - nx * (r0 + g), A.y - ny * (r0 + g));
        ctx.arc(A.x, A.y, r0 + g, Math.atan2(-ny, -nx), Math.atan2(ny, nx), true);
        ctx.closePath();
      };
      if (ol) { trace(0.7); ctx.fillStyle = ol; ctx.fill(); }
      trace(0);
      if (u > 7) {
        // Round limbs: light along the upper edge, shade along the lower.
        const sg = ny < 0 ? 1 : -1, rr = Math.max(r0, r1);
        const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
        const gr = ctx.createLinearGradient(mx + nx * rr * sg, my + ny * rr * sg, mx - nx * rr * sg, my - ny * rr * sg);
        gr.addColorStop(0, shade(col, 1.18)); gr.addColorStop(0.45, col); gr.addColorStop(1, shade(col, 0.7));
        ctx.fillStyle = gr;
      } else ctx.fillStyle = col;
      ctx.fill();
    };
    const dot = (j, r, col) => { const A = W(j); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(A.x, A.y, Math.max(1, r * u), 0, Math.PI * 2); ctx.fill(); };
    const boot = BOOTS[(idx * 3 + team * 5) % BOOTS.length];

    const leg = (k) => {
      const dim = k === far ? 0.8 : 1; // the far side of him is in his own shade
      const hip = P.hip[k], [knee, ankle] = legs[k];
      const m = mix(hip, knee, 0.5);
      seg(hip, m, 0.2, shade(kit.shorts, dim), 0.17);
      seg(m, knee, 0.15, shade(skin, dim), 0.12);
      seg(knee, mix(knee, ankle, 0.2), 0.125, shade(skin, dim), 0.12);
      seg(mix(knee, ankle, 0.16), ankle, 0.12, shade(kit.socks, dim), 0.085);
      seg(mix(knee, ankle, 0.16), mix(knee, ankle, 0.26), 0.125, shade(kit.trim, dim * 0.95), 0.122); // sock band
      const fp = P.heel ? P.heel[k] : 0; // foot pointing down as the heel comes up
      const td = P.toes && P.toes[k];
      const toe = td ? [ankle[0] + td[0], ankle[1] + td[1], ankle[2] + td[2]]
        : P.pitch ? [ankle[0] + 0.05, ankle[1], ankle[2] + 0.16]
          : [ankle[0] + 0.2 * (1 - 0.45 * fp), ankle[1], ankle[2] - 0.03 - 0.12 * fp];
      seg(ankle, toe, 0.1, shade(boot, dim), 0.075);
    };
    const arm = (k) => {
      const dim = k === far ? 0.8 : 1;
      const sh = P.sh[k], [elbow, hand] = arms[k];
      const cut = mix(sh, elbow, isGK ? 1 : 0.6);
      seg(sh, cut, 0.135, shade(kit.sleeve, dim), 0.12);
      if (!isGK) { seg(mix(sh, elbow, 0.55), cut, 0.122, shade(kit.trim, dim), 0.12); seg(cut, elbow, 0.1, shade(skin, dim), 0.09); }
      seg(elbow, hand, 0.09, shade(isGK ? kit.sleeve : skin, dim), 0.07);
      dot(hand, isGK ? 0.07 : 0.048, isGK ? shade('#e5e7eb', dim) : shade(skin, dim));
    };

    // Torso and shorts: outlines of the shoulder/hip box thickened along the chest normal, so the
    // body keeps its depth side-on.
    const shM = mix(P.sh[0], P.sh[1], 0.5), hipM = mix(P.hip[0], P.hip[1], 0.5);
    const n = norm(cross(sub(P.sh[0], P.sh[1]), sub(shM, hipM)));
    const wide = (j, c, k) => add(c, scale(sub(j, c), k));
    const hipW = [wide(P.hip[0], hipM, 1.45), wide(P.hip[1], hipM, 1.45)];
    const shW = [wide(P.sh[0], shM, 1.1), wide(P.sh[1], shM, 1.1)];
    const hull = (pts) => convexHull(pts.map(W));
    const thick = (j, t) => [add(j, scale(n, t)), add(j, scale(n, -t))];

    arm(far);
    leg(far);
    leg(near);
    const shortsPts = [...thick(hipW[0], 0.1), ...thick(hipW[1], 0.1),
      ...thick(mix(P.hip[0], legs[0][0], 0.3), 0.08), ...thick(mix(P.hip[1], legs[1][0], 0.3), 0.08)];
    const shortsHull = hull(shortsPts);
    if (ol) { tracePath(ctx, shortsHull); ctx.strokeStyle = ol; ctx.lineWidth = 1.4; ctx.stroke(); }
    fillPath(ctx, shortsHull, kit.shorts);
    const torso = hull([...thick(shW[0], 0.11), ...thick(shW[1], 0.11), ...thick(hipW[0], 0.09), ...thick(hipW[1], 0.09)]);
    if (ol) { tracePath(ctx, torso); ctx.strokeStyle = ol; ctx.lineWidth = 1.4; ctx.stroke(); }
    fillPath(ctx, torso, kit.shirt);
    ctx.save();
    tracePath(ctx, torso); ctx.clip();
    if (kit.pattern && kit.pattern !== 'plain') {
      const t0 = W(shW[0]), t1 = W(shW[1]), b0 = W(hipW[0]), b1 = W(hipW[1]);
      const at = (fa, fv) => { // fa across (0 left .. 1 right), fv down (0 shoulders .. 1 hips)
        const tx = t0.x + (t1.x - t0.x) * fa, ty = t0.y + (t1.y - t0.y) * fa;
        const bx = b0.x + (b1.x - b0.x) * fa, by = b0.y + (b1.y - b0.y) * fa;
        return { x: tx + (bx - tx) * fv, y: ty + (by - ty) * fv };
      };
      const bands = kit.pattern === 'stripes' ? [[0.1, 0.3], [0.5, 0.7], [0.9, 1.1]].map(([a0, a1]) => [at(a0, 0), at(a1, 0), at(a1, 1), at(a0, 1)])
        : kit.pattern === 'hoops' ? [[0, 0.25], [0.5, 0.75]].map(([v0, v1]) => [at(-0.2, v0), at(1.2, v0), at(1.2, v1), at(-0.2, v1)])
          : kit.pattern === 'band' ? [[at(0.34, 0), at(0.66, 0), at(0.66, 1), at(0.34, 1)]] : [];
      for (const b of bands) fillPath(ctx, b, kit.sleeve);
    }
    // Light from above and a touch from his near side: shoulders lit, far flank and waist in shade.
    {
      const nS = W(P.sh[near]), fS = W(P.sh[far]), top = W(shM), bot = W(hipM);
      const gx = ctx.createLinearGradient(nS.x, nS.y, fS.x, fS.y);
      gx.addColorStop(0, 'rgba(255,255,255,0.06)'); gx.addColorStop(0.55, 'rgba(0,0,0,0)'); gx.addColorStop(1, 'rgba(0,0,0,0.22)');
      fillPath(ctx, torso, gx);
      const gy = ctx.createLinearGradient(top.x, top.y, bot.x, bot.y);
      gy.addColorStop(0, 'rgba(255,255,255,0.1)'); gy.addColorStop(0.5, 'rgba(0,0,0,0)'); gy.addColorStop(1, 'rgba(0,0,0,0.16)');
      fillPath(ctx, torso, gy);
    }
    ctx.restore();
    // Collar in the trim colour.
    seg(mix(P.sh[0], P.neck, 0.55), mix(P.sh[1], P.neck, 0.55), 0.05, kit.trim);
    if (sf < -0.3 && u > 12 && !P.pitch) { // back to the camera: shirt number
      const c = W(mix(shM, hipM, 0.42));
      ctx.fillStyle = kit.trim;
      ctx.font = `800 ${Math.round(u * 0.3)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(meta.num), c.x, c.y);
    }
    arm(near);
    seg(shM, P.neck, 0.11, shade(skin, 0.88), 0.1);
    // Head: an oval a little taller than wide, hair as a cap over the crown and down the back,
    // ordered by which way he's looking; a soft shadow under the jaw.
    const hd = P.head;
    const H = W(hd), hr = Math.max(1.2, 0.112 * u);
    const back = W([hd[0] - 0.04, hd[1], hd[2] + 0.03]);
    const face = W([hd[0] + 0.035, hd[1], hd[2] - 0.01]);
    const headOval = (c, r, col) => {
      if (u > 7) {
        const gr = ctx.createRadialGradient(c.x - r * 0.35, c.y - r * 0.4, r * 0.1, c.x, c.y, r * 1.1);
        gr.addColorStop(0, shade(col, 1.15)); gr.addColorStop(0.6, col); gr.addColorStop(1, shade(col, 0.75));
        ctx.fillStyle = gr;
      } else ctx.fillStyle = col;
      ctx.beginPath(); ctx.ellipse(c.x, c.y, r * 0.92, r * 1.08, 0, 0, Math.PI * 2); ctx.fill();
    };
    if (ol) headOval(H, hr + 0.7, ol);
    if (sf < -0.25) { headOval(H, hr, skin); headOval(back, hr * 0.98, hair); }
    else {
      headOval(back, hr * 0.98, hair);
      headOval(face, hr * 0.93, skin);
      // Hairline over the forehead and a darker cheek on his far side.
      ctx.fillStyle = hair; ctx.beginPath(); ctx.ellipse(face.x, face.y - hr * 0.55, hr * 0.85, hr * 0.42, 0, Math.PI, Math.PI * 2); ctx.fill();
      const fs = W([hd[0] + 0.03, hd[1] + (far ? -0.05 : 0.05), hd[2] - 0.02]);
      ctx.fillStyle = 'rgba(0,0,0,0.14)'; ctx.beginPath(); ctx.ellipse(fs.x, fs.y, hr * 0.45, hr * 0.7, 0, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawCursor(s, id, t, ui) {
    const ctx = this.ctx;
    const p = s.players[id];
    const top = this.P(p.x, p.y, 2.25);
    const col = CURSOR_COL[t];
    const sz = clamp(top.s * 0.28, 6, 11);
    ctx.fillStyle = col;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(top.x - sz, top.y - sz * 1.3);
    ctx.lineTo(top.x + sz, top.y - sz * 1.3);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    const meta = this.setup.teams[t].players[id % 11];
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    const label = meta.name;
    ctx.strokeText(label, top.x, top.y - sz * 1.45);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, top.x, top.y - sz * 1.45);
    // Ring at the feet
    const f = this.P(p.x, p.y, 0);
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(f.x, f.y, f.s * 0.55, f.s * 0.2, 0, 0, Math.PI * 2); ctx.stroke();
    // Power gauge for the local player.
    if (t === ui.mySeat && ui.gauge) {
      const w = 54, h = 7;
      const gx = top.x - w / 2, gy = top.y - sz * 1.45 - 26;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      roundRect(ctx, gx - 2, gy - 2, w + 4, h + 4, 3); ctx.fill();
      const pw = ui.gauge.power;
      const grad = ctx.createLinearGradient(gx, 0, gx + w, 0);
      grad.addColorStop(0, '#facc15'); grad.addColorStop(0.7, '#f97316'); grad.addColorStop(1, '#ef4444');
      ctx.fillStyle = grad;
      ctx.fillRect(gx, gy, w * pw, h);
      if (ui.gauge.btn === BTN.THROUGH) {
        // Past this mark a through ball is overhit.
        ctx.fillStyle = '#fff';
        ctx.fillRect(gx + w * THROUGH_FULL - 1, gy - 2, 2, h + 4);
      }
    }
  }

  // Who the pass will go to while ✕ is held: a ring at his feet and a small chevron.
  drawShotAim(s, aim, col) {
    const ctx = this.ctx;
    const b = s.ball;
    const from = this.P(b.x, b.y, 0.2), to = this.P(aim.x, aim.y, 1.0);
    const g0 = this.P(aim.x, aim.y, 0), g1 = this.P(aim.x, aim.y, 2.0);
    ctx.save();
    ctx.strokeStyle = col; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    const r = clamp(Math.abs(g1.y - g0.y) * 0.3, 4, 14);
    ctx.lineWidth = 2; ctx.strokeStyle = '#fff';
    ctx.beginPath(); ctx.arc(to.x, to.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = col;
    ctx.beginPath(); ctx.moveTo(to.x - r * 1.5, to.y); ctx.lineTo(to.x + r * 1.5, to.y); ctx.moveTo(to.x, to.y - r * 1.5); ctx.lineTo(to.x, to.y + r * 1.5); ctx.stroke();
    ctx.restore();
  }

  // Cross / corner reticle: a target ring on the grass where it will come down, the flight drawn
  // as a dotted arc, and NEAR / BACK POST to say which the gauge has picked.
  drawCrossAim(s, aim, col) {
    const ctx = this.ctx;
    const b = s.ball;
    const pulse = 0.9 + 0.1 * Math.sin((this.time || 0) * 10);
    const d = Math.hypot(aim.x - b.x, aim.y - b.y);
    const apex = 2.2 + d * 0.11;
    ctx.save();
    ctx.fillStyle = col; ctx.globalAlpha = 0.65;
    for (let k = 1; k < 18; k++) {
      const u = k / 18;
      const q = this.P(b.x + (aim.x - b.x) * u, b.y + (aim.y - b.y) * u, 0.3 + 4 * apex * u * (1 - u));
      ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(1.2, q.s * 0.05), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    const c = this.P(aim.x, aim.y, 0);
    const rx = Math.max(16, c.s * 1.8 * pulse), ry = Math.max(6, c.s * 0.7 * pulse);
    ctx.fillStyle = col; ctx.globalAlpha = 0.18;
    ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(c.x, c.y + 1, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff';
    ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(c.x, c.y, rx * 0.45, ry * 0.45, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(c.x - rx * 1.3, c.y); ctx.lineTo(c.x - rx * 0.7, c.y);
    ctx.moveTo(c.x + rx * 0.7, c.y); ctx.lineTo(c.x + rx * 1.3, c.y);
    ctx.moveTo(c.x, c.y - ry * 1.3); ctx.lineTo(c.x, c.y - ry * 0.7);
    ctx.moveTo(c.x, c.y + ry * 0.7); ctx.lineTo(c.x, c.y + ry * 1.3);
    ctx.stroke();
    ctx.restore();
  }

  // NEAR / BACK POST tag over the reticle, drawn above the players so it stays readable.
  drawCrossLabel(aim, col) {
    const ctx = this.ctx;
    const t = this.P(aim.x, aim.y, 3.0), c = this.P(aim.x, aim.y, 0);
    const label = aim.far ? 'BACK POST' : 'NEAR POST';
    ctx.save();
    ctx.font = `700 ${Math.round(clamp(c.s * 0.55, 11, 15))}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(label).width + 12, h = Math.round(clamp(c.s * 0.55, 11, 15)) + 8;
    ctx.fillStyle = 'rgba(10,20,15,0.78)';
    ctx.beginPath(); ctx.roundRect(t.x - w / 2, t.y - h / 2, w, h, 4); ctx.fill();
    ctx.fillStyle = col; ctx.fillRect(t.x - w / 2, t.y + h / 2 - 2, w, 2);
    ctx.fillStyle = '#fff'; ctx.fillText(label, t.x, t.y);
    ctx.restore();
  }

  drawPassTarget(s, id, col) {
    const ctx = this.ctx;
    const p = s.players[id];
    const f = this.P(p.x, p.y, 0), top = this.P(p.x, p.y, 2.15);
    const pulse = 0.85 + 0.15 * Math.sin((this.time || 0) * 12);
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.ellipse(f.x, f.y, f.s * 0.6 * pulse, f.s * 0.22 * pulse, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    const sz = clamp(top.s * 0.2, 4, 8);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(top.x - sz, top.y - sz); ctx.lineTo(top.x + sz, top.y - sz); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  drawBall(s) {
    const ctx = this.ctx;
    const b = s.ball;
    const p = this.P(b.x, b.y, b.z + 0.11);
    const r = Math.max(2.6, p.s * 0.11 * 1.35);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(15,23,42,0.6)'; ctx.lineWidth = 1;
    ctx.stroke();
    const spin = (b.x + b.y) * 2.2;
    ctx.fillStyle = 'rgba(15,23,42,0.75)';
    for (let k = 0; k < 2; k++) {
      const a = spin + k * Math.PI;
      ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * r * 0.45, p.y + Math.sin(a) * r * 0.45, r * 0.28, 0, Math.PI * 2); ctx.fill();
    }
  }

  // --- HUD -------------------------------------------------------------------------------------
  drawHUD(s, ui) {
    const ctx = this.ctx;
    const T = this.setup.teams;
    // Scoreboard
    const min = Math.floor(s.clock / 60), sec = Math.floor(s.clock % 60);
    const clock = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    ctx.save();
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const x = 16, y = 16, h = 30;
    const parts = [T[0].short, `${s.score[0]} - ${s.score[1]}`, T[1].short];
    const wTeam = 46, wScore = 58, wClock = 66;
    const W = 8 + 8 + wTeam + wScore + wTeam + 8 + 8 + wClock;
    ctx.fillStyle = 'rgba(9,13,24,0.86)';
    roundRect(ctx, x, y, W, h, 6); ctx.fill();
    let cx = x + 6;
    ctx.fillStyle = T[0].kit.shirt; ctx.fillRect(cx, y + 6, 5, h - 12); cx += 10;
    ctx.fillStyle = '#e2e8f0'; ctx.textAlign = 'center';
    ctx.fillText(parts[0], cx + wTeam / 2, y + h / 2); cx += wTeam;
    ctx.fillStyle = '#fff'; ctx.fillText(parts[1], cx + wScore / 2, y + h / 2); cx += wScore;
    ctx.fillStyle = '#e2e8f0'; ctx.fillText(parts[2], cx + wTeam / 2, y + h / 2); cx += wTeam;
    ctx.fillStyle = T[1].kit.shirt; ctx.fillRect(cx, y + 6, 5, h - 12); cx += 13;
    ctx.fillStyle = '#facc15'; ctx.font = '700 14px ui-monospace, monospace';
    ctx.fillText(clock, cx + wClock / 2 - 4, y + h / 2);
    ctx.restore();

    if (ui.status) {
      ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(226,232,240,0.85)';
      ctx.fillText(ui.status, this.W - 16, 18);
    }

    // Banner
    if (this.banner && this.banner.text && this.bannerT < 2.4) {
      const a = Math.min(1, this.bannerT * 6, (2.4 - this.bannerT) * 3);
      const big = this.banner.text === 'GOAL!';
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const by = this.H * (big ? 0.36 : 0.3);
      ctx.fillStyle = 'rgba(9,13,24,0.72)';
      const bw = big ? 420 : 320;
      roundRect(ctx, this.W / 2 - bw / 2, by - 34, bw, this.banner.sub ? 78 : 60, 10); ctx.fill();
      ctx.fillStyle = big ? '#facc15' : '#f8fafc';
      ctx.font = `900 ${big ? 44 : 30}px system-ui, sans-serif`;
      ctx.fillText(this.banner.text, this.W / 2, by - 4);
      if (this.banner.sub) { ctx.font = '600 16px system-ui, sans-serif'; ctx.fillStyle = '#cbd5e1'; ctx.fillText(this.banner.sub, this.W / 2, by + 28); }
      ctx.restore();
    }

    // Caption (bottom-left) and my player's stamina
    if (this.caption && this.captionT < 2.2) {
      ctx.font = '600 14px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(9,13,24,0.75)';
      const w = ctx.measureText(this.caption).width + 20;
      const cy = this.touch ? 98 : this.H - 84; // touch: keep clear of the thumbs
      roundRect(ctx, 16, cy, w, 26, 6); ctx.fill();
      ctx.fillStyle = '#f1f5f9'; ctx.fillText(this.caption, 26, cy + 13);
    }
    if (ui.mySeat != null && s.cursors[ui.mySeat] >= 0) {
      const meta = T[ui.mySeat].players[s.cursors[ui.mySeat] % 11];
      const st = s.stamina[ui.mySeat] / 100;
      const by = this.touch ? 56 : this.H - 50;
      ctx.fillStyle = 'rgba(9,13,24,0.75)';
      roundRect(ctx, 16, by, 190, 34, 6); ctx.fill();
      ctx.fillStyle = CURSOR_COL[ui.mySeat];
      ctx.fillRect(22, by + 6, 4, 22);
      ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${meta.num}  ${meta.name}`, 32, by + 11);
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(32, by + 22, 160, 5);
      ctx.fillStyle = st > 0.5 ? '#4ade80' : st > 0.25 ? '#facc15' : '#f87171';
      ctx.fillRect(32, by + 22, 160 * st, 5);
    }
    this.drawRadar(s, ui);
    if (ui.hint) {
      ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(ui.hint).width + 24;
      ctx.fillStyle = 'rgba(9,13,24,0.8)';
      roundRect(ctx, this.W / 2 - w / 2, this.H * 0.14, w, 28, 6); ctx.fill();
      ctx.fillStyle = '#e2e8f0'; ctx.fillText(ui.hint, this.W / 2, this.H * 0.14 + 14);
    }
  }

  drawRadar(s, ui) {
    const ctx = this.ctx;
    // Touch screens: smaller, top-centre, so the on-screen buttons don't cover it.
    const w = this.touch ? 130 : 190, h = this.touch ? 85 : 124;
    const x = this.touch ? (this.W - w) / 2 : this.W - w - 16, y = this.touch ? 10 : this.H - h - 16;
    ctx.fillStyle = 'rgba(9,13,24,0.6)';
    roundRect(ctx, x - 4, y - 4, w + 8, h + 8, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.beginPath(); ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w / 2, y + h); ctx.stroke();
    ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, (PITCH.CIRCLE_R / (2 * HL)) * w, 0, Math.PI * 2); ctx.stroke();
    const bh = (PITCH.BOX_HW / HW) * h / 2, bd = (PITCH.BOX_D / (2 * HL)) * w;
    ctx.strokeRect(x, y + h / 2 - bh, bd, bh * 2);
    ctx.strokeRect(x + w - bd, y + h / 2 - bh, bd, bh * 2);
    const map = (px, py) => [x + ((px + HL) / (2 * HL)) * w, y + ((py + HW) / (2 * HW)) * h];
    s.players.forEach((p, i) => {
      const t = i < 11 ? 0 : 1;
      const [mx, my] = map(clamp(p.x, -HL, HL), clamp(p.y, -HW, HW));
      const cur = ui.humans[t] && s.cursors[t] === i;
      ctx.fillStyle = cur ? CURSOR_COL[t] : this.setup.teams[t].kit.shirt;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.beginPath(); ctx.arc(mx, my, cur ? 4 : 2.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    const [bx, by] = map(clamp(s.ball.x, -HL - 2, HL + 2), clamp(s.ball.y, -HW - 2, HW + 2));
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(bx, by, 2.4, 0, Math.PI * 2); ctx.fill();
  }
}

function arc(cx, cy, r, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return pts;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function makeCrowdPattern(ctx) {
  const c = document.createElement('canvas');
  c.width = 240; c.height = 120;
  const g = c.getContext('2d');
  g.fillStyle = '#1e2738'; g.fillRect(0, 0, c.width, c.height);
  const cols = ['#e2e8f0', '#94a3b8', '#ef4444', '#3b82f6', '#facc15', '#f97316', '#22c55e', '#a855f7', '#475569', '#0f172a'];
  let seed = 7;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let row = 0; row < 24; row++) {
    for (let i = 0; i < 60; i++) {
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      const x = i * 4 + (row % 2) * 2 + r() * 1.2, y = row * 5 + r();
      g.fillRect(x, y, 2.4, 2.6);
      g.fillStyle = 'rgba(241,200,160,0.8)';
      g.fillRect(x + 0.4, y - 1.2, 1.6, 1.4);
    }
  }
  return ctx.createPattern(c, 'repeat');
}

// --- Small vector and path helpers for the player figure ---------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
function tracePath(ctx, pts) {
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.closePath();
}
function fillPath(ctx, pts, col) { tracePath(ctx, pts); ctx.fillStyle = col; ctx.fill(); }
