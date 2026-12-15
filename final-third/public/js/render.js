// Canvas renderer: a broadcast-style side camera with true perspective, drawn in 2D.
// Everything is rendered from decoded snapshots, so local and online play look identical.

import { PITCH, ANIM, PHASE } from '../shared/constants.js';
import { clamp } from '../shared/util.js';

const { HL, HW, GOAL_HW, GOAL_H, NET_D } = PITCH;
const CAM = { back: 64, height: 30, zoom: 2.05, followY: 0.5 };
const SKIN = ['#f1c7a5', '#e0ac85', '#c68863', '#8d5a3b', '#5e3b26'];
const HAIR = ['#1f1b16', '#3b2a1a', '#6b4423', '#a0703a', '#d9b77a', '#111111'];
const CURSOR_COL = ['#38bdf8', '#fb7185'];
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
    this.W = w; this.H = h;
  }

  setSetup(setup) {
    this.setup = setup;
    this.camX = 0; this.camY = 0;
    this.bannerSeen = -1; this.captionSeen = -1;
  }

  onEvent(e) {
    if (e === 'cut') this.fade = 1;
    if (e === 'goal') this.shake = 0.6;
  }

  // --- Camera & projection -----------------------------------------------------------------
  updateCamera(s, dt, snap) {
    const b = s.ball;
    const f = this.H * CAM.zoom;
    const depth = Math.hypot(CAM.back, CAM.height);
    const halfW = (this.W / 2) * depth / f;
    const lim = Math.max(0, HL + 7 - halfW);
    const tx = clamp(b.x, -lim, lim);
    const ty = clamp(b.y * CAM.followY, -HW * 0.45, HW * 0.62);
    const k = snap ? 1 : 1 - Math.exp(-dt * 3.2);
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
    const sc = clamp((bot.s) / 14, 0.5, 2);
    ctx.translate(0, bot.y);
    ctx.scale(sc, sc);
    ctx.fillStyle = this.crowd;
    ctx.fillRect(-10, (top.y - bot.y) / sc - 10, this.W / sc + 20, (bot.y - top.y) / sc + 20);
    ctx.restore();
    // Shade the upper tier a touch.
    const g = ctx.createLinearGradient(0, top.y, 0, bot.y);
    g.addColorStop(0, 'rgba(5,8,15,0.55)'); g.addColorStop(1, 'rgba(5,8,15,0)');
    ctx.fillStyle = g;
    this.quad(pts, g);
    // Surround (darker grass) and far ad boards.
    this.quad([[x0, -HW - 6, 0], [x1, -HW - 6, 0], [x1, HW + 9, 0], [x0, HW + 9, 0]], '#2f6f35');
    this.drawBoards(-HW - 4.2, x0, x1);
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
    const n = 18, w = (2 * HL) / n;
    for (let i = 0; i < n; i++) {
      const xa = -HL + i * w, xb = xa + w;
      this.quad([[xa, -HW, 0], [xb, -HW, 0], [xb, HW, 0], [xa, HW, 0]], i % 2 ? '#3f8f45' : '#459a4b');
    }
    // Subtle vignette toward the far side.
    const far = this.P(0, -HW, 0), near = this.P(0, HW, 0);
    const g = ctx.createLinearGradient(0, far.y, 0, near.y);
    g.addColorStop(0, 'rgba(0,0,0,0.18)'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(255,255,255,0.04)');
    this.quad([[-HL, -HW, 0], [HL, -HW, 0], [HL, HW, 0], [-HL, HW, 0]], g);

    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineJoin = 'round';
    const L = (pts) => {
      ctx.beginPath();
      let s = 0;
      pts.forEach(([x, y], i) => { const p = this.P(x, y, 0); s += p.s; if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.lineWidth = Math.max(1, (s / pts.length) * 0.12);
      ctx.stroke();
    };
    L([[-HL, -HW], [HL, -HW], [HL, HW], [-HL, HW], [-HL, -HW]]);
    L([[0, -HW], [0, HW]]);
    L(arc(0, 0, PITCH.CIRCLE_R, 0, Math.PI * 2, 56));
    for (const sd of [-1, 1]) {
      const gx = sd * HL;
      L([[gx, -PITCH.BOX_HW], [gx - sd * PITCH.BOX_D, -PITCH.BOX_HW], [gx - sd * PITCH.BOX_D, PITCH.BOX_HW], [gx, PITCH.BOX_HW]]);
      L([[gx, -PITCH.SIX_HW], [gx - sd * PITCH.SIX_D, -PITCH.SIX_HW], [gx - sd * PITCH.SIX_D, PITCH.SIX_HW], [gx, PITCH.SIX_HW]]);
      const px = gx - sd * PITCH.PEN_SPOT;
      const half = Math.acos((PITCH.BOX_D - PITCH.PEN_SPOT) / PITCH.CIRCLE_R);
      const mid = sd > 0 ? Math.PI : 0;
      L(arc(px, 0, PITCH.CIRCLE_R, mid - half, mid + half, 20));
      const spot = this.P(px, 0, 0);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.ellipse(spot.x, spot.y, Math.max(1.5, spot.s * 0.15), Math.max(1, spot.s * 0.07), 0, 0, Math.PI * 2); ctx.fill();
      for (const sy of [-1, 1]) L(arc(gx, sy * HW, 1, sd > 0 ? (sy > 0 ? Math.PI : Math.PI / 2) : (sy > 0 ? -Math.PI / 2 : 0), sd > 0 ? (sy > 0 ? 1.5 * Math.PI : Math.PI) : (sy > 0 ? 0 : Math.PI / 2), 8));
    }
    const c = this.P(0, 0, 0);
    ctx.beginPath(); ctx.ellipse(c.x, c.y, Math.max(1.5, c.s * 0.15), Math.max(1, c.s * 0.07), 0, 0, Math.PI * 2); ctx.fill();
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
    s.players.forEach((p, i) => items.push({ y: p.y, i }));
    items.push({ y: s.ball.y + 0.01, ball: true });
    items.sort((a, z) => a.y - z.y);
    // Shadows first so nobody stands on someone else's shadow.
    const ctx = this.ctx;
    for (const it of items) {
      if (it.ball) continue;
      const p = s.players[it.i];
      const b = this.P(p.x, p.y, 0);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(b.x + b.s * 0.12, b.y, b.s * 0.42, b.s * 0.15, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const bs = this.P(s.ball.x, s.ball.y, 0);
    ctx.fillStyle = `rgba(0,0,0,${0.35 - Math.min(0.2, s.ball.z * 0.04)})`;
    ctx.beginPath(); ctx.ellipse(bs.x + s.ball.z * bs.s * 0.06, bs.y, Math.max(2, bs.s * 0.13), Math.max(1, bs.s * 0.06), 0, 0, Math.PI * 2); ctx.fill();

    for (const it of items) {
      if (it.ball) this.drawBall(s);
      else this.drawPlayer(s, it.i);
    }
    // Cursor markers on top of everything.
    for (let t = 0; t < 2; t++) {
      const showSeat = ui.humans[t];
      if (!showSeat) continue;
      const id = s.cursors[t];
      if (id == null || id < 0) continue;
      this.drawCursor(s, id, t, ui);
    }
  }

  drawPlayer(s, i) {
    const ctx = this.ctx;
    const p = s.players[i];
    const team = i < 11 ? 0 : 1;
    const idx = i % 11;
    const T = this.setup.teams[team];
    const meta = T.players[idx];
    const isGK = meta.pos === 'GK';
    const kit = isGK ? { shirt: T.gkColor, sleeve: T.gkColor, shorts: '#111827', socks: T.gkColor, pattern: 'plain', trim: '#ffffff' } : T.kit;
    const base = this.P(p.x, p.y, 0);
    const sc = base.s;
    if (base.x < -60 || base.x > this.W + 60) return;
    let lift = 0, rot = 0;
    if (p.anim === ANIM.JUMP) lift = p.ex / 100;
    if (p.anim === ANIM.CELEB) lift = Math.abs(Math.sin(performance.now() / 160)) * 0.25;
    const fx = Math.cos(p.face), fy = Math.sin(p.face);
    const dirX = fx >= 0 ? 1 : -1;
    const prof = Math.abs(fx);
    if (p.anim === ANIM.SLIDE) rot = dirX * 1.15;
    if (p.anim === ANIM.DOWN) rot = dirX * 1.45;
    if (p.anim === ANIM.DIVE) { rot = (p.ex >= 0 ? 1 : -1) * 1.35 * (fy > 0 ? -1 : 1) * dirX; lift = Math.abs(p.ex) / 100; }
    if (p.anim === ANIM.TACKLE) rot = dirX * 0.35;

    ctx.save();
    ctx.translate(base.x, base.y - lift * sc * 0.9);
    if (rot) { ctx.translate(0, -sc * 0.25); ctx.rotate(rot); ctx.translate(0, sc * 0.25); }
    const u = sc; // px per metre
    const skin = SKIN[(idx * 7 + team * 3) % SKIN.length];
    const hair = HAIR[(idx * 5 + team) % HAIR.length];

    // Leg swing
    const run = p.anim === ANIM.RUN;
    const speed = run ? p.ex / 10 : 0;
    const amp = run ? Math.min(1, speed / 7.5) : 0;
    const ph = p.ph * Math.PI * 2;
    const swing = Math.sin(ph) * amp * 0.42;
    const lift1 = Math.max(0, Math.cos(ph)) * amp * 0.18, lift2 = Math.max(0, -Math.cos(ph)) * amp * 0.18;
    const hipZ = 0.92;
    const legW = Math.max(2, u * 0.13);
    const torsoW = (0.42 - 0.13 * prof) * u;
    const hipSep = (0.1 - 0.05 * prof) * u;

    const leg = (side, sw, lf, kick) => {
      const hx = side * hipSep;
      let footX = hx + sw * u * prof * dirX;
      let footZ = lf;
      if (kick) { footX = hx + dirX * u * (0.55 * prof + 0.1); footZ = 0.35; }
      const kneeX = (hx + footX) / 2 + dirX * u * 0.05 * prof;
      const kneeZ = (hipZ + footZ) / 2 + 0.02;
      ctx.strokeStyle = kit.shorts; ctx.lineWidth = legW * 1.15;
      ctx.beginPath(); ctx.moveTo(hx, -hipZ * u); ctx.lineTo(kneeX, -kneeZ * u); ctx.stroke();
      ctx.strokeStyle = skin; ctx.lineWidth = legW;
      ctx.beginPath(); ctx.moveTo(kneeX, -kneeZ * u); ctx.lineTo(kneeX + (footX - kneeX) * 0.35, -(kneeZ + (footZ - kneeZ) * 0.35) * u); ctx.stroke();
      ctx.strokeStyle = kit.socks; ctx.lineWidth = legW;
      ctx.beginPath(); ctx.moveTo(kneeX + (footX - kneeX) * 0.3, -(kneeZ + (footZ - kneeZ) * 0.3) * u); ctx.lineTo(footX, -(footZ + 0.05) * u); ctx.stroke();
      ctx.fillStyle = '#0b0b0b';
      ctx.beginPath(); ctx.ellipse(footX + dirX * u * 0.06 * prof, -(footZ + 0.03) * u, Math.max(1.5, u * (0.06 + 0.06 * prof)), Math.max(1, u * 0.045), 0, 0, Math.PI * 2); ctx.fill();
    };
    const kicking = p.anim === ANIM.KICK || p.anim === ANIM.TACKLE || p.anim === ANIM.SLIDE;
    // Far leg first.
    leg(-1, -swing, lift2, false);
    leg(1, swing, lift1, kicking);

    // Shorts
    ctx.fillStyle = kit.shorts;
    roundRect(ctx, -torsoW * 0.48, -(hipZ + 0.08) * u, torsoW * 0.96, 0.24 * u, u * 0.04);
    ctx.fill();

    // Arms (back arm, then torso, then front arm)
    const armSwing = run ? -swing * 0.9 : 0;
    const armsUp = p.anim === ANIM.THROW || p.anim === ANIM.CELEB;
    const holding = p.anim === ANIM.HOLD;
    const arm = (side, sw) => {
      const sx = side * torsoW * 0.46, sz = 1.42;
      let hx = sx + sw * u * prof * dirX * 0.8, hz = 0.95;
      if (armsUp) { hx = sx * 0.7; hz = 1.95; }
      if (holding) { hx = dirX * u * 0.25 * prof + side * u * 0.08; hz = 1.12; }
      if (p.anim === ANIM.DIVE || p.anim === ANIM.SLIDE || p.anim === ANIM.DOWN) { hx = sx; hz = 1.9; }
      const ex = (sx + hx) / 2, ez = (sz + hz) / 2;
      ctx.strokeStyle = kit.sleeve; ctx.lineWidth = Math.max(2, u * 0.11);
      ctx.beginPath(); ctx.moveTo(sx, -sz * u); ctx.lineTo(ex, -ez * u); ctx.stroke();
      ctx.strokeStyle = skin; ctx.lineWidth = Math.max(1.6, u * 0.09);
      ctx.beginPath(); ctx.moveTo(ex, -ez * u); ctx.lineTo(hx, -hz * u); ctx.stroke();
      if (isGK) { ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(hx, -hz * u, Math.max(1.5, u * 0.06), 0, Math.PI * 2); ctx.fill(); }
    };
    arm(-1, -armSwing);

    // Torso with kit pattern
    const ty0 = -1.5 * u, th = 0.6 * u;
    ctx.save();
    roundRect(ctx, -torsoW / 2, ty0, torsoW, th, u * 0.07);
    ctx.fillStyle = kit.shirt; ctx.fill();
    ctx.clip();
    ctx.fillStyle = kit.sleeve;
    if (kit.pattern === 'stripes') {
      const n = 5;
      for (let k = 0; k < n; k += 2) ctx.fillRect(-torsoW / 2 + (k + 0.5) * torsoW / n, ty0, torsoW / n, th);
    } else if (kit.pattern === 'hoops') {
      for (let k = 0; k < 4; k += 2) ctx.fillRect(-torsoW / 2, ty0 + k * th / 4, torsoW, th / 4);
    } else if (kit.pattern === 'band') {
      ctx.fillRect(-torsoW * 0.16, ty0, torsoW * 0.32, th);
    }
    if (fy < -0.35 && u > 13) {
      ctx.fillStyle = kit.trim;
      ctx.font = `800 ${Math.round(u * 0.32)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(meta.num), 0, ty0 + th * 0.45);
    }
    ctx.restore();
    arm(1, armSwing);

    // Head
    const hr = Math.max(2.2, u * 0.125);
    const hz = 1.68;
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(dirX * prof * u * 0.02, -hz * u, hr, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = hair;
    ctx.beginPath();
    if (fy < -0.3) ctx.arc(0, -hz * u, hr, 0, Math.PI * 2);
    else ctx.arc(-dirX * prof * hr * 0.25, -hz * u - hr * 0.25, hr * 0.92, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.restore();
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
    }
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
