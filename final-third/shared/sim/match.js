// The match simulation. Deterministic given a seed and the same inputs; runs at 60 Hz in the
// browser (vs CPU) and on the server (online), where it is the single source of truth.

import { DT, PITCH, PHYS, BTN, PHASE, ANIM, STRIKE, STRIKE_DUR } from '../constants.js';
import { clamp, angDiff, turnToward, mulberry32, segDist } from '../util.js';
import { getTeam, resolveKits } from '../teams.js';
import { FORMATIONS, isWide } from './formations.js';
import { stepBall, predictPath } from './physics.js';
import * as act from './actions.js';
import * as ai from './ai.js';

const { HL, HW, GOAL_HW, GOAL_H } = PITCH;
const R = PHYS.BALL_R;
export const JUMP_T = 0.55, JUMP_LEAD = 0.3;
const NEUTRAL = Object.freeze({ mx: 0, my: 0, held: 0, ev: [] });
const KICK_TYPES = ['pass', 'lob', 'shoot', 'through'];

function makePlayer(id, team, idx, pd, form) {
  return {
    id, team, idx, name: pd.name, num: pd.num, pos: pd.pos, role: pd.role, a: { ...pd.a },
    home: { fx: form[1], fy: form[2] },
    x: 0, y: 0, vx: 0, vy: 0, face: 0, dvx: 0, dvy: 0, sprint: false,
    stamina: 1, state: 'normal', stateT: 0, kickCd: 0, tackleCd: 0, shieldN: 0, burstT: 0, knockLock: 0, slowT: 0, jumpT: 0, jumpT0: 0.45, headT: 0,
    anim: ANIM.IDLE, animT: 0, animDur: 0.3, runPhase: 0, touchPhase: 0, touchExt: 0, sprintT: 0, kickKind: 0, kickFoot: 1, kickVis: -1,
    pending: null, buffer: null, runTo: null, runT: 0, runTarget: null, decT: 0, possT: 0, holdT: 0,
    savePlan: null, smother: null, walkOff: null, diveDir: 0, diveH: 0, diveDur: 0, diveEl: 0, slideHit: false, humanCtl: false, dribbleSprint: false, spot: null,
  };
}

const accel = (p) => 6 + p.a.acc * 0.06;

export class Match {
  constructor(opts = {}) {
    const {
      home = 'arf', away = 'lvh', minutes = 6, difficulty = 1, humans = [true, false],
      seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0,
    } = opts;
    this.seed = seed >>> 0;
    this.rand = mulberry32(this.seed);
    this.difficulty = clamp(difficulty | 0, 0, 2);
    this.minutes = minutes;
    this.halfSeconds = minutes * 30;
    this.gameSecPerTick = ((45 * 60) / this.halfSeconds) * DT;
    const defs = [getTeam(home), getTeam(away)];
    const { kits, gk } = resolveKits(defs[0], defs[1]);
    this.players = [];
    this.teams = defs.map((def, ti) => {
      const T = {
        index: ti, id: def.id, name: def.name, short: def.short, style: def.style, rating: def.rating,
        kit: kits[ti], gkColor: gk[ti], dir: ti === 0 ? 1 : -1, score: 0, human: !!humans[ti],
        cursor: -1, players: [], keeper: -1, switchCd: 0, pressHeld: false, mateHeld: false, gkRush: false,
        possTime: 0, marks: null,
        stats: { shots: 0, onTarget: 0, passes: 0, passesDone: 0, fouls: 0, corners: 0, offsides: 0, tackles: 0 },
      };
      const form = FORMATIONS[def.formation];
      def.players.forEach((pd, i) => {
        const p = makePlayer(this.players.length, ti, i, pd, form[i]);
        this.players.push(p);
        T.players.push(p.id);
        if (p.role === 'GK') T.keeper = p.id;
      });
      return T;
    });
    this.ball = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, owner: -1, hands: false, lastTouch: -1, lastTeam: -1, receiver: -1, inNet: 0, cross: null };
    this.ballPath = [];
    this.possTeam = 0;
    this.touchSeq = 0;
    this.recv = null; // the teammate a pass is locked onto (see updateReceiver)
    this.crossFlight = null; // a cross in the air: who crossed it, the defenders' marks, the locked defender
    this.offside = null;
    this.lastPass = null;
    this.lastShot = null;
    this.penalty = null;
    this.chaser = [-1, -1]; this.chaseT = [99, 99]; this.chasePt = [null, null];
    this.presser = [-1, -1]; this.cover = [-1, -1];
    this.lastInput = [NEUTRAL, NEUTRAL];
    this.phase = PHASE.KICKOFF; this.phaseT = 0;
    this.period = 1; this.clock = 0; this.tick = 0;
    this.events = [];
    this.banner = { id: 0, text: '', sub: '' };
    this.caption = { id: 0, text: '' };
    this.restart = null;
    this.pendingRestart = null;
    this.finished = false;
    this.goals = [];
    this.scorer = -1;
    this.firstKickoff = this.rand() < 0.5 ? 0 : 1;
    this.setupKickoff(this.firstKickoff, true);
  }

  // --- Difficulty knobs (only CPU-controlled teams are affected) ----------------------------
  isHuman(t) { return this.teams[t].human; }
  cpuLevel(t) { return this.isHuman(t) ? 1 : this.difficulty; }
  errMul(t) { return this.isHuman(t) ? 1 : [1.35, 1.0, 0.82][this.difficulty]; }
  tackleBonus(t) { return this.isHuman(t) ? 0 : [-0.07, 0, 0.05][this.difficulty]; }
  tackleRate(t) { return this.isHuman(t) ? 2.2 : [1.0, 1.8, 2.6][this.difficulty]; }
  decisionInterval(t) { return [0.55, 0.36, 0.25][this.cpuLevel(t)]; }
  decisionNoise(t) { return [0.24, 0.13, 0.06][this.cpuLevel(t)]; }
  gkReactMul(t) { return this.isHuman(t) ? 1 : [1.25, 1.0, 0.88][this.difficulty]; }

  emit(e) { this.events.push(e); }
  setBanner(text, sub = '') { this.banner = { id: this.banner.id + 1, text, sub }; }
  say(kind, p) {
    const text = typeof kind === 'string' && !p ? kind
      : kind === 'shot' ? `Shot — ${p.name}` : kind === 'save' ? `Saved by ${p.name}` : `${kind} — ${p.name}`;
    this.caption = { id: this.caption.id + 1, text };
  }

  // --- Main step ----------------------------------------------------------------------------
  step(inputs = [null, null]) {
    this.tick++;
    if (this.setPieceT > 0) this.setPieceT -= DT;
    if (this.offside && (this.offside.t -= DT) <= 0) this.offside = null;
    for (const p of this.players) {
      p.kickCd -= DT; p.tackleCd -= DT; p.slowT -= DT; if (p.burstT > 0) p.burstT -= DT; if (p.knockLock > 0) p.knockLock -= DT; p.animT -= DT; p.jumpT -= DT; if (p.headT > 0) p.headT -= DT;
      if (p.runT > 0) p.runT -= DT;
      if (p.runTo) { p.runTo.t -= DT; if (p.runTo.t <= 0) p.runTo = null; }
      if (p.buffer) { p.buffer.ttl -= DT; if (p.buffer.ttl <= 0) p.buffer = null; }
      if (this.ball.owner === p.id) p.possT += DT;
      if (p.state !== 'normal') {
        p.stateT -= DT;
        if (p.stateT <= 0) {
          if (p.state === 'slide') { p.state = 'down'; p.stateT = 0.55; } else { p.state = 'normal'; p.diveDir = 0; }
        }
      }
      p.dvx = 0; p.dvy = 0; p.sprint = false;
    }
    for (const T of this.teams) T.switchCd -= DT;

    switch (this.phase) {
      case PHASE.PLAY: this.stepPlay(inputs); break;
      case PHASE.KICKOFF:
      case PHASE.RESTART: this.stepRestart(inputs); break;
      case PHASE.DEAD: this.stepDead(); break;
      case PHASE.GOAL: this.stepGoal(); break;
      case PHASE.HALFTIME: this.stepHalftime(); break;
      case PHASE.FULLTIME: this.stepFulltime(); break;
      default: break;
    }

    if (this.phase === PHASE.PLAY || this.phase === PHASE.DEAD || this.phase === PHASE.RESTART) {
      this.clock += this.gameSecPerTick;
      const end = this.period * 45 * 60;
      if (this.clock >= end && !this.playOn(end)) this.endPeriod();
    }
  }

  stepPlay(inputs) {
    const b = this.ball;
    this.ballPath = b.owner < 0 ? predictPath(b, 2.5, 3) : [];
    ai.prepare(this);
    this.updateReceiver();
    const cf = this.crossFlight;
    if (cf && (b.owner >= 0 || this.touchSeq !== cf.seq)) this.crossFlight = null;
    this.anticipateJumps();
    for (const p of this.players) p.humanCtl = false;
    for (let t = 0; t < 2; t++) if (this.teams[t].human) { this.autoCursor(t); this.applyHuman(t, inputs[t]); }
    if (this.phase !== PHASE.PLAY) return; // a human action (e.g. foul) stopped play
    for (const p of this.players) {
      if (p.humanCtl || p.state !== 'normal') continue;
      if (p.role === 'GK') ai.keeper(this, p);
      else if (b.owner === p.id) ai.carrier(this, p);
      else ai.offBall(this, p);
      if (this.phase !== PHASE.PLAY) return;
    }
    for (const T of this.teams) {
      const gk = this.players[T.keeper];
      if (gk.savePlan) ai.resolveSave(this, gk);
    }
    this.processPending();
    if (this.phase !== PHASE.PLAY) return;
    this.movePlayers();
    this.updateBall();
    this.checkBoundaries();
    if (this.phase !== PHASE.PLAY) return;
    for (const p of this.players) if (p.state === 'slide') { act.slideContact(this, p); if (this.phase !== PHASE.PLAY) return; }
    this.checkPossession();
    if (this.penalty && this.phaseT > 2.5) this.penalty = null;
    this.phaseT += DT;
    const owner = b.owner >= 0 ? this.players[b.owner].team : this.possTeam;
    this.teams[owner].possTime += DT;
  }

  // --- Human control ------------------------------------------------------------------------
  applyHuman(t, inp) {
    const T = this.teams[t];
    const b = this.ball;
    inp = inp || NEUTRAL;
    this.lastInput[t] = inp;
    const held = inp.held | 0;
    const active = Math.hypot(inp.mx || 0, inp.my || 0) > 0.15 || held || (inp.ev && inp.ev.length);
    T.idleT = active ? 0 : (T.idleT || 0) + DT;
    const sprint = !!((held >> BTN.SPRINT) & 1);
    const owner = b.owner >= 0 ? this.players[b.owner] : null;
    const defending = !!owner && owner.team !== t;
    T.pressHeld = defending && !!((held >> BTN.PASS) & 1);
    T.mateHeld = defending && !!((held >> BTN.SHOOT) & 1);
    T.gkRush = defending && !!((held >> BTN.THROUGH) & 1);
    if (!this.validCursor(T)) T.cursor = this.nearestToBall(t);

    for (const e of inp.ev || []) {
      const [btn, kind, power = 0] = e;
      if (btn === BTN.SWITCH) {
        // On the ball, a tap of L1 sends the teammate you're facing (or pointing the stick at) on a
        // forward run. Held for ✕ or △ it's the one-two or chip instead, and calls no run.
        const c0 = this.players[T.cursor];
        if (owner && owner.id === c0.id && !b.hands) {
          if (kind === 0) T.l1 = { used: false };
          else if (T.l1 && !T.l1.used) this.callRun(t, c0, inp);
          if (kind === 1) T.l1 = null;
        } else if (kind === 0) this.switchCursor(t);
        continue;
      }
      if (btn === BTN.KNOCK) {
        const c = this.players[T.cursor];
        if (owner && owner.id === c.id && this.phase === PHASE.PLAY) act.knockOn(this, c, kind === 1 ? c.face : power * Math.PI * 2);
        continue;
      }
      if (btn > BTN.THROUGH) continue; // sprint and R1 are held, not pressed
      const c = this.players[T.cursor];
      // Modifiers (L1: one-two, chipped through ball; R1: chip shot) count only if they were
      // already held when the kick button went down; what's held when it's let go doesn't matter.
      const MODS = (1 << BTN.SWITCH) | (1 << BTN.R1);
      if (kind === 0) {
        (T.mods || (T.mods = []))[btn] = held & MODS;
        if (((held >> BTN.SWITCH) & 1) && T.l1) T.l1.used = true; // L1 is for this kick, not a run call
      }
      const mods = kind === 1 && T.mods ? (T.mods[btn] || 0) : 0;
      if (kind === 1 && T.mods) T.mods[btn] = 0;
      // A button pressed while you haven't got the ball (pressing with ✕, a third man with □, a
      // challenge for a loose ball the opposition last touched) does nothing when it's let go,
      // even once you've won it: playing it needs a fresh press. Only a press for a ball your own
      // side played (a first-time pass, shot or cross) carries over.
      const ours = owner ? owner.team === t : b.lastTeam === t;
      if (kind === 0) (T.armed || (T.armed = []))[btn] = ours;
      if (kind === 1 && T.armed && T.armed[btn] === false) { T.armed[btn] = true; continue; }
      if (owner && owner.id === c.id) {
        if (kind === 1) {
          let type = KICK_TYPES[btn];
          if (b.hands && type === 'shoot') type = 'lob';
          // L1 held as you press pass: one-two (he sets off forward once it's played, for a return).
          // L1 held as you press through: chipped over the top. R1 held as you press shoot: chip shot.
          const l1 = !!((mods >> BTN.SWITCH) & 1);
          const r1 = !!((mods >> BTN.R1) & 1);
          if (act.startKick(this, c, type, power, inp.mx, inp.my, { chip: l1, chipShot: r1 }) && type === 'pass' && l1 && !b.hands) c.oneTwo = 'pending';
        }
        continue;
      }
      if (defending) {
        if (btn === BTN.LOB && kind === 0 && c.state === 'normal') {
          act.startSlide(this, c, this.slideAngle(c, inp));
        }
        continue;
      }
      if (b.owner < 0) {
        const locked = this.crossLocked(t, c);
        const incoming = locked || b.receiver === c.id || this.chaser[t] === c.id || Math.hypot(b.x - c.x, b.y - c.y) < 3.5;
        if (kind === 1 && incoming) c.buffer = { type: KICK_TYPES[btn], power, dx: inp.mx, dy: inp.my, ttl: locked ? 2.2 : 1.2, chip: !!((mods >> BTN.SWITCH) & 1), chipShot: !!((mods >> BTN.R1) & 1) };
        else if (kind === 0 && btn === BTN.LOB && !incoming && this.possTeam !== t && c.state === 'normal') {
          act.startSlide(this, c, this.slideAngle(c, inp));
        }
      }
    }
    if (this.phase !== PHASE.PLAY) return;

    const c = this.players[T.cursor];
    c.humanCtl = true;
    if (c.state !== 'normal') return;
    if (b.owner === c.id && b.hands) { ai.keeperHold(this, c); return; }
    // Keeper with the ball at his feet: if you leave him alone, he plays it himself.
    if (c.role === 'GK' && b.owner === c.id && T.idleT > 0.8) { c.humanCtl = false; return; }
    let mx = inp.mx || 0, my = inp.my || 0;
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    const speed = sprint ? ai.sprintSpeed(c) : ai.jogSpeed(c);

    // Shooting: while □ is held (and through the wind-up) the stick aims the shot, not the
    // player; he carries on the way he was going.
    const aiming = owner && owner.id === c.id && !b.hands && (((held >> BTN.SHOOT) & 1) || (c.pending && c.pending.type === 'shoot'));
    if (aiming) {
      if (T.shotLock == null) T.shotLock = Math.hypot(c.vx, c.vy) > 0.5 ? Math.atan2(c.vy, c.vx) : c.face;
      const sp = Math.min(Math.hypot(c.vx, c.vy), sprint ? ai.sprintSpeed(c) : ai.jogSpeed(c));
      c.dvx = Math.cos(T.shotLock) * sp; c.dvy = Math.sin(T.shotLock) * sp;
      c.sprint = sprint;
      return;
    }
    T.shotLock = null;
    if (T.pressHeld && owner && owner.team !== t) {
      this.humanPress(T, c, owner, sprint, ml > 0.2 ? [mx * speed, my * speed] : null);
      return;
    }
    // Opposition cross: the defender you were switched to runs to where it comes down, goal-side
    // of the man it's aimed at; the stick only nudges him. Press a button to direct the header.
    if (b.owner < 0 && this.crossLocked(t, c)) {
      const s = this.crossSpot(t, c);
      const d = Math.hypot(s.x - c.x, s.y - c.y);
      ai.seek(c, s.x, s.y, { sprint: d > 1.2, arrive: true });
      if (ml > 0.2) { c.dvx = c.dvx * 0.7 + mx * speed * 0.3; c.dvy = c.dvy * 0.7 + my * speed * 0.3; }
      return;
    }
    // Your cross (or header) is aimed at him: he attacks the earliest point on its way down he can
    // get his head to, whatever the stick says; the stick only nudges him. A button sets what he
    // does with it.
    if (b.owner < 0 && this.crossFlight && this.crossFlight.team === t && b.receiver === c.id) {
      const apt = ai.attackPoint(this, c) || (c.runTo && c.runTo.t > 0 ? c.runTo : null);
      if (apt) {
        const d = Math.hypot(apt.x - c.x, apt.y - c.y);
        ai.seek(c, apt.x, apt.y, { sprint: d > 0.8, arrive: true });
        if (ml > 0.2) { c.dvx = c.dvx * 0.7 + mx * speed * 0.3; c.dvy = c.dvy * 0.7 + my * speed * 0.3; }
        return;
      }
    }
    // Locked receiver: he comes to meet the pass whatever the stick says; the stick only nudges
    // him (up to 30%), and he re-aims at the ball's path every tick so it still reaches him.
    if (b.owner < 0 && this.recv && this.recv.id === c.id && this.recv.pt) {
      ai.receive(this, c, this.receiverPoint(c, ml > 0.2 ? mx : 0, ml > 0.2 ? my : 0));
      return;
    }
    // Knocked it on: he's locked to the ball until it's back at his feet (or someone else touches
    // it). Whatever the stick says, he can't run past it; the stick only nudges him to one side.
    if (b.owner < 0 && c.knockLock > 0 && b.lastTouch === c.id) {
      const pt = this.looseTarget(c) || { x: b.x, y: b.y, t: 0 };
      this.chaseBall(c, pt, sprint, ml > 0.2 ? [mx, my] : null);
      return;
    }
    // Loose ball. Near him (within 8 m) or one he's the nearest of his side to: he's locked onto
    // it whatever the stick says (the stick only nudges him to one side), running to the first
    // point he can get it at chest height or below without running past it. An opposition pass
    // going near him he goes for if you point him at it (or leave the stick and he's the one to
    // get there).
    if (b.owner < 0 && !b.hands && (b.receiver < 0 || this.players[b.receiver].team !== t)) {
      const pt = this.looseTarget(c);
      if (pt) {
        const loose = b.receiver < 0;
        const near = Math.hypot(b.x - c.x, b.y - c.y) < 8 || this.chaser[t] === c.id;
        if (loose && near) { this.chaseBall(c, pt, sprint, ml > 0.2 ? [mx, my] : null); return; }
        const toPt = Math.atan2(pt.y - c.y, pt.x - c.x), toBall = Math.atan2(b.y - c.y, b.x - c.x);
        const sa = Math.atan2(my, mx);
        const want = ml > 0.2
          ? Math.min(Math.abs(angDiff(sa, toPt)), Math.abs(angDiff(sa, toBall))) < 1.0
          : this.autoLoose(t, c, pt);
        if (want) { this.chaseBall(c, pt, sprint, null); return; }
      }
    }
    // Other balls aimed at him (crosses, runs in behind): hands-off until the stick is touched.
    if (ml < 0.15 && b.owner < 0 && (b.receiver === c.id || (c.runTo && c.runTo.t > 0))) { c.humanCtl = false; return; }
    c.dvx = mx * speed; c.dvy = my * speed;
    c.sprint = sprint && ml > 0.2;
  }

  // Run down a ball without overtaking it. Far off: head for where he'll meet it (at a sprint if
  // asked). Close: match the ball's own pace and close on it gently, so a ball that slows doesn't
  // leave him running on past it.
  chaseBall(c, pt, sprint, nudge) {
    const b = this.ball;
    const db = Math.hypot(b.x - c.x, b.y - c.y);
    let vx, vy;
    if (db > 2.6) {
      const d = Math.hypot(pt.x - c.x, pt.y - c.y) || 1e-3;
      const need = d / Math.max(0.15, (pt.t || 0) - 0.05);
      const sp = sprint ? ai.sprintSpeed(c) * (c.burstT > 0 ? 1 : 1) : Math.min(ai.sprintSpeed(c), Math.max(need, ai.jogSpeed(c)));
      vx = ((pt.x - c.x) / d) * sp; vy = ((pt.y - c.y) / d) * sp;
    } else {
      const close = clamp(db * 3, 1.5, sprint ? 5.5 : 4.5); // brisk enough to beat a challenger to it
      vx = b.vx + ((b.x - c.x) / (db || 1)) * close;
      vy = b.vy + ((b.y - c.y) / (db || 1)) * close;
      const l = Math.hypot(vx, vy), cap = ai.sprintSpeed(c) * 1.05;
      if (l > cap) { vx *= cap / l; vy *= cap / l; }
    }
    if (nudge) { // sideways only, a little
      const l = Math.hypot(vx, vy) || 1, ux = vx / l, uy = vy / l;
      const side = -uy * nudge[0] + ux * nudge[1];
      vx += -uy * side * 0.6; vy += ux * side * 0.6;
    }
    c.dvx = vx; c.dvy = vy;
    c.sprint = Math.hypot(vx, vy) > ai.jogSpeed(c);
  }

  // L1 on the ball: the teammate in the direction you're facing (or pushing the stick) sprints
  // forward about 16 m, into the channel he's in, for 2.5 s; you can find him with a through ball.
  callRun(t, c, inp) {
    const T = this.teams[t];
    const ang = Math.hypot(inp.mx, inp.my) > 0.3 ? Math.atan2(inp.my, inp.mx) : c.face;
    const id = act.throughCandidate(this.players.map((q) => ({ id: q.id, team: q.team, x: q.x, y: q.y, vx: q.vx, vy: q.vy, down: q.state === 'down', gk: q.role === 'GK' })), c, T.dir, ang, 0.5);
    if (id < 0) return null;
    const q = this.players[id];
    q.oneTwo = null;
    q.runT = 2.5;
    q.runTarget = { x: clamp(q.x + T.dir * 16, -HL + 4, HL - 4), y: clamp(q.y * 0.85, -HW + 3, HW - 3) };
    this.say(`${q.name} — make the run!`);
    return q;
  }

  // Hold ✕ when defending: close the carrier down at the point where you can meet him, a step
  // goal-side of the ball, sprinting when there's ground to make up, and put in a standing tackle
  // automatically once the ball is within reach.
  humanPress(T, c, owner, sprint, stick) {
    const b = this.ball;
    const d = Math.hypot(b.x - c.x, b.y - c.y);
    const vmax = ai.sprintSpeed(c);
    let ti = 0;
    for (let k = 0; k < 3; k++) {
      const px = b.x + owner.vx * ti, py = b.y + owner.vy * ti;
      ti = Math.min(1, Math.hypot(px - c.x, py - c.y) / vmax);
    }
    let tx = b.x + owner.vx * ti, ty = b.y + owner.vy * ti;
    if (d > 1.4) {
      const gx = -T.dir * HL - tx, gy = -ty * 0.4;
      const gl = Math.hypot(gx, gy) || 1;
      tx += (gx / gl) * 0.7; ty += (gy / gl) * 0.7;
    }
    const behind = act.tackleFromBehind(this, c, owner);
    if (behind) {
      // Behind him: sprint round to his side rather than go through the man.
      const s = Math.sign((c.x - owner.x) * -Math.sin(owner.face) + (c.y - owner.y) * Math.cos(owner.face)) || 1;
      tx = owner.x + owner.vx * 0.2 - Math.sin(owner.face) * s * 0.9; ty = owner.y + owner.vy * 0.2 + Math.cos(owner.face) * s * 0.9;
    }
    ai.seek(c, tx, ty, { sprint: sprint || behind || d > 2, arrive: false });
    if (stick && !behind) { c.dvx = c.dvx * 0.8 + stick[0] * 0.2; c.dvy = c.dvy * 0.8 + stick[1] * 0.2; }
    if (d < 2.4 && !behind) {
      // Close: no faster than his pace plus a little, so you close the last metre without overrunning.
      const cap = Math.max(ai.jogSpeed(c) * 0.8, Math.hypot(owner.vx, owner.vy) + 1.5);
      const vl = Math.hypot(c.dvx, c.dvy);
      if (vl > cap) { c.dvx *= cap / vl; c.dvy *= cap / vl; }
    }
    if (d < 1.6 && !act.tackleFromBehind(this, c, owner)) act.tryTackle(this, c, owner);
  }

  // Locked receiver under your control: he stays on the ball's line, and the stick moves him
  // along it. Toward the ball: come short and take it at the first point you can reach. Away from
  // it: drop off and let it run (up to about 6 m further on). Sideways input is ignored.
  receiverPoint(c, mx, my) {
    const r = this.recv;
    const b = this.ball;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp < 0.5 || Math.hypot(mx, my) < 0.2) return r.pt;
    const ux = b.vx / sp, uy = b.vy / sp;
    const along = mx * ux + my * uy;
    const path = this.ballPath;
    if (along < -0.35) {
      const v = ai.sprintSpeed(c);
      for (const s of path) {
        if (s.z > 1.7 || s.t < r.pt.t * 0.2) continue;
        if (Math.hypot(s.x - c.x, s.y - c.y) - 0.45 <= v * Math.max(0, s.t - 0.12)) return s.t < r.pt.t ? s : r.pt;
      }
      return r.pt;
    }
    if (along > 0.35) {
      // Up to 6 m past where he'd have met it when it was played (fixed, so he can't run away from
      // it), and never past where the ball comes to rest.
      const base = r.base || r.pt;
      const want = 6 * Math.min(1, along);
      let best = r.pt;
      for (let k = 1; k < path.length; k++) {
        const s = path[k];
        if (s.z > 1.7) continue;
        if (Math.hypot(s.x - path[k - 1].x, s.y - path[k - 1].y) < 0.02) break; // ball has stopped
        if ((s.x - base.x) * ux + (s.y - base.y) * uy > want) break;
        if (s.t >= r.pt.t) best = s;
      }
      return best;
    }
    return r.pt;
  }

  // With the stick left alone, does he go for a loose ball by himself? Yes if he's the man to
  // get it: the team's chaser always; otherwise within 8 m, and, when it's an opponent's pass,
  // only if he can reach its path no later than the man it's meant for.
  autoLoose(t, c, pt) {
    const b = this.ball;
    if (this.chaser[t] === c.id) return true;
    if (Math.hypot(b.x - c.x, b.y - c.y) >= 8) return false;
    if (b.receiver < 0) return true;
    const r = this.players[b.receiver];
    const rp = this.looseTarget(r);
    return !rp || pt.t <= rp.t + 0.15 || Math.hypot(b.x - c.x, b.y - c.y) < 3;
  }

  // The first point on a loose ball's path he can reach with it at chest height or below.
  looseTarget(c) {
    const v = ai.sprintSpeed(c) * 0.95;
    const path = this.ballPath;
    for (const s of path) {
      if (s.z > 1.7) continue;
      if (Math.hypot(s.x - c.x, s.y - c.y) - 0.5 <= v * Math.max(0, s.t - 0.1)) return s;
    }
    return path.length ? path[path.length - 1] : null;
  }

  crossLocked(t, c) {
    const cf = this.crossFlight;
    return !!cf && cf.team !== t && cf.lock === c.id && this.teams[t].cursor === c.id;
  }

  // Where a cross comes down: the first point on its way down (below head height) along the
  // predicted path, or where it was aimed if the path doesn't drop that far in time.
  crossLanding() {
    const cf = this.crossFlight;
    let down = false, prevZ = this.ball.z;
    for (const s of this.ballPath) {
      if (s.z < prevZ - 1e-4) down = true;
      prevZ = s.z;
      if (down && s.z <= 1.85) return s;
    }
    return cf && cf.target ? { x: cf.target.x, y: cf.target.y, z: 0, t: 1 } : this.ball;
  }

  // The defender's spot for a cross: the earliest point on its way down that is within heading
  // height and that either he or the attacker it's meant for can get to in time. He goes there,
  // a touch goal-side, so he meets it first or at least challenges the man for it. If neither
  // can, he picks up the attacker goal-side.
  crossSpot(t, c) {
    const T = this.teams[t];
    const cf = this.crossFlight;
    const gx = -T.dir * HL;
    const reachD = ai.headReach(c) - 0.05;
    const L0 = this.crossLanding();
    let q = cf.att >= 0 ? this.players[cf.att] : null;
    if (!q || q.team === t) {
      let bd = 8;
      q = null;
      for (const id of this.teams[cf.team].players) {
        const a = this.players[id];
        if (a.role === 'GK') continue;
        const d = Math.hypot(a.x - L0.x, a.y - L0.y);
        if (d < bd) { bd = d; q = a; }
      }
    }
    const vD = ai.sprintSpeed(c), vA = q ? ai.sprintSpeed(q) : 0, reachA = q ? ai.headReach(q) - 0.05 : 0;
    let down = false, prevZ = this.ball.z, pt = null;
    for (const s of this.ballPath) {
      if (s.z < prevZ - 1e-4) down = true;
      prevZ = s.z;
      if (!down || s.z > reachD) continue;
      const okD = Math.hypot(s.x - c.x, s.y - c.y) - 0.5 <= vD * Math.max(0, s.t - 0.1);
      const okA = q && s.z <= reachA && Math.hypot(s.x - q.x, s.y - q.y) - 0.5 <= vA * Math.max(0, s.t - 0.1);
      if (okD || okA) { pt = s; break; }
    }
    if (pt) {
      const vx = gx - pt.x, vy = -pt.y, l = Math.hypot(vx, vy) || 1;
      return { x: pt.x + (vx / l) * 0.3, y: pt.y + (vy / l) * 0.3 };
    }
    if (q) {
      const vx = gx - q.x, vy = -q.y, l = Math.hypot(vx, vy) || 1;
      return { x: q.x + (vx / l) * 0.9, y: q.y + (vy / l) * 0.9 };
    }
    return { x: L0.x, y: L0.y };
  }

  // The human team's defender for an incoming cross: whoever gets to where it comes down first,
  // with a head start for being goal-side of it.
  crossDefender(t) {
    const T = this.teams[t];
    const L = this.crossLanding();
    let best = -1, bs = Infinity;
    for (const id of T.players) {
      const p = this.players[id];
      if (p.role === 'GK' || p.state !== 'normal') continue;
      const goalSide = (p.x - L.x) * T.dir < 0;
      const v = Math.hypot(p.x - L.x, p.y - L.y) / ai.sprintSpeed(p) - (goalSide ? 0.25 : 0);
      if (v < bs) { bs = v; best = id; }
    }
    return best;
  }

  // Slide direction: the stick (or facing), bent onto the ball if it's in range of the slide.
  slideAngle(c, inp) {
    const b = this.ball;
    const base = Math.hypot(inp.mx, inp.my) > 0.25 ? Math.atan2(inp.my, inp.mx) : c.face;
    const px = b.x + b.vx * 0.3, py = b.y + b.vy * 0.3;
    const d = Math.hypot(px - c.x, py - c.y);
    const toBall = Math.atan2(py - c.y, px - c.x);
    if (d < 5.5 && Math.abs(angDiff(toBall, base)) < 1.05) return toBall;
    return base;
  }

  validCursor(T) {
    if (T.cursor < 0) return false;
    const p = this.players[T.cursor];
    if (p.team !== T.index) return false;
    if (p.role === 'GK' && this.ball.owner !== p.id) return false;
    return true;
  }

  nearestToBall(t, exclude = -1) {
    const b = this.ball;
    let best = -1, bd = Infinity;
    for (const id of this.teams[t].players) {
      const p = this.players[id];
      if (p.role === 'GK' || id === exclude) continue;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  switchCursor(t) {
    const T = this.teams[t];
    const b = this.ball;
    if (b.owner >= 0 && this.players[b.owner].team === t) return;
    const px = b.x + b.vx * 0.3, py = b.y + b.vy * 0.3;
    let best = -1, bd = Infinity;
    for (const id of T.players) {
      const p = this.players[id];
      if (p.role === 'GK' || id === T.cursor || p.state === 'down') continue;
      const goalSide = (p.x - px) * T.dir < 0 ? 1.5 : 0;
      const d = Math.hypot(p.x - px, p.y - py) - goalSide;
      if (d < bd) { bd = d; best = id; }
    }
    if (best >= 0) { T.cursor = best; T.switchCd = 0.6; T.manualSeq = this.touchSeq; }
  }

  // --- Receiving and cursor management -------------------------------------------------------
  // A pass is locked onto its receiver: each tick he is sent to the earliest point on the ball's
  // path he can reach comfortably, and teammates leave it to him. Opponents can still cut it out.
  // Can the opposition keeper get to path point s (in his box) before the ball does?
  keeperFirst(team, s) {
    const O = this.teams[1 - team];
    const gk = O.keeper >= 0 ? this.players[O.keeper] : null;
    if (!gk || gk.state !== 'normal' || !ai.inOwnBox(O, s.x, s.y)) return false;
    return Math.max(0, Math.hypot(s.x - gk.x, s.y - gk.y) - 1.2) / (ai.sprintSpeed(gk) * 0.95) + 0.2 <= s.t + 0.15;
  }

  updateReceiver() {
    const r = this.recv;
    if (!r) return;
    const b = this.ball;
    const p = this.players[r.id];
    r.ttl -= DT;
    if (b.owner >= 0 || this.touchSeq !== r.seq || b.receiver !== r.id || r.ttl <= 0 || p.state !== 'normal') {
      this.recv = null;
      return;
    }
    const path = this.ballPath;
    const dir = this.teams[r.team].dir;
    const meet = (speed, ahead) => {
      for (const s of path) {
        if (s.z > 1.7) continue;
        if (ahead != null && (s.x - ahead) * dir < 0) continue;
        const dd = Math.hypot(s.x - p.x, s.y - p.y);
        if (dd - 0.45 <= speed * Math.max(0, s.t - 0.12) || dd < 0.7) return s; // or it's at his feet
      }
      return null;
    };
    // Into space (through balls): run onto it at full pace, taking it goal-side of where he was
    // when it was played rather than coming back for it. To feet: meet it at a comfortable jog.
    if (r.urgent && r.fromX == null) r.fromX = p.x;
    const sp = ai.sprintSpeed(p) * 0.95;
    const first = r.urgent
      ? (r.target && meet(sp, r.target.x - dir * 2)) || meet(sp, r.fromX + dir * 1.5) || meet(sp)
      : meet(ai.jogSpeed(p));
    r.pt = first || meet(ai.sprintSpeed(p)) || path[path.length - 1] || { x: b.x, y: b.y, z: 0, t: 0 };
    if (!r.base) r.base = { x: r.pt.x, y: r.pt.y }; // where he'd have met it when it was played
    r.sprint = r.urgent;
    this.chaser[r.team] = p.id; this.chasePt[r.team] = r.pt; this.chaseT[r.team] = r.pt.t;
  }

  // Human teams' cursor while defending is semi-manual: it only moves by itself when the
  // opponent passes (to the defender nearest the man it's going to) or crosses (the cross lock).
  // Otherwise it stays where you put it; L1 switches.
  autoCursor(t) {
    const T = this.teams[t];
    if (!this.validCursor(T)) T.cursor = this.nearestToBall(t);
    const ev = T.autoEvent;
    if (!ev) return;
    T.autoEvent = null;
    if (ev === 'cross' && this.crossFlight) {
      const id = this.crossDefender(t);
      if (id >= 0) { T.cursor = id; T.switchCd = 0.6; this.crossFlight.lock = id; }
      return;
    }
    if (ev === 'aerial' && this.crossFlight) {
      // Long ball to a man: if one of ours is close to him or to where it drops, he goes up for it.
      const id = this.aerialDefender(t);
      if (id >= 0) { T.cursor = id; T.switchCd = 0.6; this.crossFlight.lock = id; return; }
    }
    if (ev !== 'pass' && ev !== 'aerial') return;
    const id = this.receiverMarker(t);
    if (id >= 0 && id !== T.cursor) { T.cursor = id; T.switchCd = 0.45; }
  }

  // For a long ball in the air: the defender who can contest it, if any is close (within ~7 m of
  // the man it's for, or of where it comes down).
  aerialDefender(t) {
    const cf = this.crossFlight;
    const L = this.crossLanding();
    const q = cf.att >= 0 ? this.players[cf.att] : null;
    let best = -1, bs = Infinity;
    for (const id of this.teams[t].players) {
      const p = this.players[id];
      if (p.role === 'GK' || p.state !== 'normal') continue;
      const dL = Math.hypot(p.x - L.x, p.y - L.y), dQ = q ? Math.hypot(p.x - q.x, p.y - q.y) : 99;
      if (Math.min(dL, dQ) > 7) continue;
      const v = dL / ai.sprintSpeed(p);
      if (v < bs) { bs = v; best = id; }
    }
    return best;
  }

  // The defender nearest the opponent a pass is going to (where he'll meet it, if known).
  receiverMarker(t) {
    const b = this.ball;
    const r = this.recv;
    let tx, ty;
    if (r && r.team !== t && r.pt) { tx = r.pt.x; ty = r.pt.y; }
    else if (b.receiver >= 0 && this.players[b.receiver].team !== t) { tx = this.players[b.receiver].x; ty = this.players[b.receiver].y; }
    else { const path = this.ballPath; const e = path.length ? path[path.length - 1] : b; tx = e.x; ty = e.y; }
    return this.nearestOutfield(t, tx, ty);
  }

  nearestOutfield(t, x, y) {
    let best = -1, bd = Infinity;
    for (const id of this.teams[t].players) {
      const p = this.players[id];
      if (p.role === 'GK' || p.state === 'down') continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  // --- Kicks & touches ----------------------------------------------------------------------
  processPending() {
    for (const p of this.players) {
      const pl = p.pending;
      if (!pl) continue;
      if (this.ball.owner !== p.id) { p.pending = null; continue; }
      p.face = turnToward(p.face, pl.kickAng, 14 * DT);
      pl.t -= DT;
      if (pl.t <= 0) {
        p.pending = null;
        p.kickVis = pl.vis ?? -1; p.kickFoot = pl.foot ?? p.kickFoot;
        act.executeKick(this, p, pl);
        p.kickVis = -1;
        if (this.phase !== PHASE.PLAY) return;
      }
    }
  }

  kickBall(p, vx, vy, vz, info = {}) {
    const b = this.ball;
    const wasHands = b.hands;
    b.owner = -1; b.hands = false;
    b.vx = vx; b.vy = vy; b.vz = vz;
    if (vz > 0 && b.z < 0.02) b.z = 0.02;
    b.spin = info.spin || 0;
    b.back = info.back || 0; // backspin: pace lost at the first bounce
    b.drag = info.drag || 0; // a soft knock-on slows faster than a pass
    b.lastTouch = p.id; b.lastTeam = p.team;
    b.receiver = info.receiver ?? -1;
    b.cross = null;
    this.touchSeq++;
    this.kickInfo = { tick: this.tick, team: p.team, kind: info.kind || 'kick' };
    p.kickCd = 0.3; p.pending = null; p.possT = 0;
    if (p.oneTwo === 'pending' && info.kind === 'pass') {
      // One-two: a 2 s burst forward, angled a little toward goal, for the return. If it hasn't
      // come back by then he stops and rejoins the shape.
      const Tm = this.teams[p.team];
      p.oneTwo = 'run'; p.runT = 2;
      p.runTarget = { x: clamp(p.x + Tm.dir * 18, -HL + 3, HL - 3), y: p.y * 0.75 };
    } else if (p.oneTwo) p.oneTwo = null;
    if (p.headT > 0) { p.anim = ANIM.JUMP; p.animT = 0; } // a header keeps the jump and nod, not a kick
    else {
      // Follow-through in the style it was struck (chosen with the wind-up), else from the kick.
      const vis = p.kickVis >= 0 ? p.kickVis
        : info.kind === 'touch' || info.kind === 'knock' ? STRIKE.TOUCH
          : info.kind === 'clear' ? (b.z > 0.45 ? STRIKE.VOLLEY : STRIKE.LACES)
            : info.kind === 'shot' ? (b.z > 0.45 ? STRIKE.VOLLEY : STRIKE.LACES)
              : vz > 2 ? STRIKE.LOFT : Math.hypot(vx, vy) > 24 ? STRIKE.DRIVEN : STRIKE.SIDE;
      if (p.kickVis < 0) p.kickFoot = act.strikeFoot(p, angDiff(p.face, Math.atan2(vy, vx)));
      p.anim = wasHands && p.role !== 'GK' ? ANIM.THROW : ANIM.KICK;
      p.kickKind = vis;
      p.animDur = p.animT = p.anim === ANIM.THROW ? 0.3 : STRIKE_DUR[vis];
    }
    const T = this.teams[p.team];
    if (info.kind === 'pass' || info.kind === 'cross') { T.stats.passes++; this.lastPass = { team: p.team }; } else this.lastPass = null;
    if (info.kind !== 'shot') this.lastShot = null;
    if (info.noOffside) this.offside = null; else this.flagOffside(p);
    if (T.human && b.receiver >= 0) { T.cursor = b.receiver; T.switchCd = 0.4; }
    this.recv = (info.kind === 'pass' || info.kind === 'header') && b.receiver >= 0
      ? { id: b.receiver, team: p.team, seq: this.touchSeq, ttl: (info.eta ?? 2.5) + 1.0, pt: null, urgent: !!info.urgent, target: info.target || null } : null;
    const O = this.teams[1 - p.team];
    // Long balls in the air to a man (lofted passes) get the same treatment as crosses for a human
    // defending side: the defender near where it drops is locked on to contest it in the air.
    const longBall = info.kind === 'pass' && vz > 3 && b.receiver >= 0;
    this.crossFlight = info.kind === 'cross' || (longBall && O.human)
      ? { team: p.team, seq: this.touchSeq, att: b.receiver, target: info.target || null, marks: info.kind === 'cross' && O.marks ? new Map(O.marks) : null, lock: -1, long: info.kind !== 'cross' } : null;
    if (O.human) O.autoEvent = info.kind === 'cross' ? 'cross' : longBall ? 'aerial' : info.kind === 'pass' ? 'pass' : null;
    this.possTeam = p.team;
    this.emit(Math.hypot(vx, vy, vz) > 22 ? 'kickHard' : 'kick');
  }

  // A touch that isn't a deliberate kick (tackle, parry, block).
  releaseBall(p, vx, vy, vz) {
    const b = this.ball;
    b.owner = -1; b.hands = false;
    b.vx = vx; b.vy = vy; b.vz = vz;
    if (vz > 0 && b.z < 0.02) b.z = 0.02;
    b.lastTouch = p.id; b.lastTeam = p.team; b.receiver = -1; b.cross = null;
    this.touchSeq++;
    p.kickCd = Math.max(p.kickCd, 0.3);
    this.lastPass = null;
    if (this.lastShot && this.lastShot.team !== p.team) this.lastShot = null;
    this.checkOffsideTouch(p);
  }

  possess(p, fromTackle = false, hands = false) {
    const b = this.ball;
    if (this.checkOffsideTouch(p)) return;
    const T = this.teams[p.team];
    b.owner = p.id; p.shieldN = 0; b.drag = 0;
    for (const q of this.players) q.knockLock = 0;
    b.hands = hands || (p.role === 'GK' && ai.inOwnBox(T, b.x, b.y) && b.lastTeam !== p.team);
    b.receiver = -1; b.vz = 0; b.inNet = 0; b.cross = null;
    b.lastTouch = p.id; b.lastTeam = p.team;
    b.att = 0;
    this.touchSeq++;
    p.touchPhase = 0; p.possT = 0; p.holdT = 0; p.runTo = null; p.runT = 0;
    p.decT = 0.12 + this.rand() * 0.15;
    if (!fromTackle) {
      // Face the way the ball was travelling or the way you were already running.
      const sp = Math.hypot(p.vx, p.vy);
      if (sp < 1) p.face = Math.atan2(b.y - p.y, b.x - p.x);
    }
    if (this.lastPass) { if (this.lastPass.team === p.team) T.stats.passesDone++; this.lastPass = null; }
    this.lastShot = null;
    this.penalty = null;
    this.possTeam = p.team;
    this.setPieceT = 0;
    if (T.human) T.cursor = p.id;
    const O = this.teams[1 - p.team];
    const bf = p.buffer;
    p.buffer = null;
    if (bf && !b.hands) act.startKick(this, p, bf.type, bf.power, bf.dx, bf.dy, { first: true, chip: bf.chip, chipShot: bf.chipShot });
  }

  flagOffside(p) {
    // Set pieces: no offside from a corner or throw-in until someone has the ball under control.
    if (this.setPieceT > 0) { this.offside = null; return; }
    const T = this.teams[p.team];
    const O = this.teams[1 - p.team];
    const xs = O.players.map((id) => this.players[id].x * T.dir).sort((a, z) => z - a);
    const line = Math.max(xs[1], this.ball.x * T.dir, 0);
    const flagged = new Set();
    for (const id of T.players) {
      if (id === p.id) continue;
      if (this.players[id].x * T.dir > line + 0.25) flagged.add(id);
    }
    // A flag lapses after 3 s: a man who was offside when it was played isn't caught out for
    // picking up a loose ball long after.
    this.offside = flagged.size ? { team: p.team, flagged, t: 3 } : null;
  }

  checkOffsideTouch(p) {
    const o = this.offside;
    if (!o) return false;
    if (p.team === o.team && o.flagged.has(p.id)) { this.callOffside(p); return true; }
    this.offside = null;
    return false;
  }

  callOffside(p) {
    this.teams[p.team].stats.offsides++;
    this.say(`Offside — ${p.name}`);
    this.deadBall({ type: 'freekick', team: 1 - p.team, x: p.x, y: p.y, direct: false }, { whistle: true, banner: 'OFFSIDE', sub: p.name });
  }

  foul(off, victim) {
    if (this.phase !== PHASE.PLAY) return;
    this.teams[off.team].stats.fouls++;
    victim.state = 'down'; victim.stateT = 1.1;
    const inBox = ai.inOwnBox(this.teams[off.team], victim.x, victim.y);
    this.say(`Foul by ${off.name}`);
    this.emit('foul');
    this.deadBall(
      inBox ? { type: 'penalty', team: victim.team } : { type: 'freekick', team: victim.team, x: victim.x, y: victim.y, direct: true, taker: victim.id },
      { whistle: true },
    );
  }

  // --- Movement -----------------------------------------------------------------------------
  movePlayers() {
    const b = this.ball;
    for (const p of this.players) {
      if (p.state === 'slide') {
        const k = Math.exp(-2.4 * DT);
        p.vx *= k; p.vy *= k;
        // Early in the slide he can still bend it a little onto a ball that's close.
        if (p.stateT > 0.5 && !p.slideHit && b.z < 0.8 && Math.hypot(b.x - p.x, b.y - p.y) < 4) {
          const want = Math.atan2(b.y + b.vy * 0.1 - p.y, b.x + b.vx * 0.1 - p.x);
          if (Math.abs(angDiff(want, p.face)) < 1.0) {
            p.face = turnToward(p.face, want, 2.2 * DT);
            const sp = Math.hypot(p.vx, p.vy);
            p.vx = Math.cos(p.face) * sp; p.vy = Math.sin(p.face) * sp;
          }
        }
        p.x += p.vx * DT; p.y += p.vy * DT;
        this.clampPlayer(p);
        continue;
      }
      if (p.state === 'down') {
        p.vx *= 0.85; p.vy *= 0.85;
        p.x += p.vx * DT; p.y += p.vy * DT;
        continue;
      }
      if (p.state === 'dive') {
        p.diveEl = (p.diveEl || 0) + DT;
        if (p.smother) act.resolveSmother(this, p);
        p.x += p.vx * DT; p.y += p.vy * DT;
        // Full stretch through the air; once he's down he skids to a stop.
        const k = p.diveEl < (p.diveDur || 0.4) ? 0.6 : 9;
        p.vx *= Math.exp(-k * DT); p.vy *= Math.exp(-k * DT);
        this.clampPlayer(p);
        continue;
      }
      let dvx = p.dvx, dvy = p.dvy;
      if (p.pending) { dvx *= 0.35; dvy *= 0.35; }
      if (p.slowT > 0) { dvx *= 0.45; dvy *= 0.45; }
      const sp = Math.hypot(p.vx, p.vy);
      const sprinting = p.sprint && sp > ai.jogSpeed(p) * 0.9;
      if (sprinting) p.stamina = Math.max(0, p.stamina - DT * 0.024 * (1.45 - p.a.sta / 100));
      else p.stamina = Math.min(1, p.stamina + DT * 0.006);
      p.sprintT = sprinting ? p.sprintT + DT : 0;
      const fatigue = 0.82 + 0.18 * Math.min(1, p.stamina / 0.4);
      const hasBall = b.owner === p.id && !b.hands;
      let ns;
      if (hasBall) {
        // Dribbling: the body turns at a limited rate and the ball goes where the body faces,
        // so sharp turns at full pace cost speed.
        const dl = Math.hypot(dvx, dvy);
        const maxSp = (p.sprint ? ai.sprintSpeed(p) : ai.jogSpeed(p)) * (0.8 + p.a.dri * 0.0016) * fatigue;
        let target = Math.min(dl, maxSp);
        if (dl > 0.2) {
          const want = Math.atan2(dvy, dvx);
          // Turning with the ball: sharp at walking pace, wide at a full sprint (about 3 rad/s).
          const tr = (3.4 + p.a.dri * 0.04) * (1.35 - 0.85 * Math.min(1, sp / 8.5));
          p.face = turnToward(p.face, want, tr * DT);
          const off = Math.abs(angDiff(p.face, want));
          target *= Math.max(0.3, Math.cos(Math.min(off, 1.4)));
        }
        const acc = accel(p);
        ns = sp + clamp(target - sp, -acc * 1.6 * DT, acc * 0.85 * DT);
        p.vx = Math.cos(p.face) * ns; p.vy = Math.sin(p.face) * ns;
      } else {
        dvx *= fatigue; dvy *= fatigue;
        if (p.burstT > 0) { dvx *= 1.08; dvy *= 1.08; } // knocked it on: a burst to get onto it
        const ax = dvx - p.vx, ay = dvy - p.vy;
        const al = Math.hypot(ax, ay);
        const braking = p.vx * ax + p.vy * ay < 0;
        const acc = accel(p) * DT * (braking ? 1.6 : 1);
        if (al > acc) { p.vx += (ax / al) * acc; p.vy += (ay / al) * acc; } else { p.vx = dvx; p.vy = dvy; }
        ns = Math.hypot(p.vx, p.vy);
        if (b.owner === p.id && b.hands) { /* keeper / thrower keeps facing */ }
        else if (p.savePlan) p.face = turnToward(p.face, Math.atan2(b.y - p.y, b.x - p.x), 9 * DT); // set, square to the ball
        else if (ns > 0.6) p.face = turnToward(p.face, Math.atan2(p.vy, p.vx), 9 * DT);
        else p.face = turnToward(p.face, Math.atan2(b.y - p.y, b.x - p.x), 5 * DT);
      }
      p.x += p.vx * DT; p.y += p.vy * DT;
      this.clampPlayer(p);
      // One gait cycle (two steps) covers more ground the faster he runs: ~1.7m walking, ~4m sprinting.
      p.runPhase = (p.runPhase + (ns * DT) / (1.2 + 0.33 * ns)) % 1;
      if (hasBall) {
        p.touchPhase = (p.touchPhase + (ns * DT) / (p.sprint ? 3.4 : 2.3)) % 1;
        p.touchExt = (Math.min(ns, 9) / 9) * (p.sprint ? 0.55 : 0.32) * (0.5 - 0.5 * Math.cos(2 * Math.PI * p.touchPhase));
      } else p.touchExt = 0;
    }
    this.separatePlayers();
  }

  clampPlayer(p) {
    p.x = clamp(p.x, -HL - 3, HL + 3);
    p.y = clamp(p.y, p.walkOff ? -HW - 10 : -HW - 2.5, HW + 2.5); // walking off: into the tunnel
  }

  separatePlayers() {
    const ps = this.players;
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i];
      if (a.state === 'down') continue;
      for (let j = i + 1; j < ps.length; j++) {
        const c = ps[j];
        if (c.state === 'down') continue;
        const dx = c.x - a.x, dy = c.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 0.5 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const push = (0.71 - d) * 0.5;
        if (push <= 0) continue;
        const wa = c.a.phy / (a.a.phy + c.a.phy);
        a.x -= (dx / d) * push * wa * 2; a.y -= (dy / d) * push * wa * 2;
        c.x += (dx / d) * push * (1 - wa) * 2; c.y += (dy / d) * push * (1 - wa) * 2;
      }
    }
  }

  // --- Ball ---------------------------------------------------------------------------------
  updateBall() {
    const b = this.ball;
    if (b.owner >= 0) {
      const p = this.players[b.owner];
      const setPiece = this.phase === PHASE.RESTART || this.phase === PHASE.KICKOFF;
      let tx = b.x, ty = b.y, tz = b.z;
      if (b.hands) {
        const throwIn = setPiece && this.restart && this.restart.type === 'throw';
        if (p.state === 'dive') {
          // Caught at full stretch: in his hands, out to the side he dived.
          const air = p.diveEl < p.diveDur;
          tx = p.x + Math.cos(p.face) * 0.3; ty = p.y + (p.diveDir || 1) * (air ? 1.0 : 0.8);
          tz = air ? 0.35 + p.diveH * 0.6 : 0.25;
        } else {
          tx = p.x + Math.cos(p.face) * (throwIn ? 0.05 : 0.3);
          ty = p.y + Math.sin(p.face) * (throwIn ? 0.05 : 0.3);
          tz = throwIn ? 2.15 : 1.05;
        }
      } else if (!setPiece) {
        const ext = 0.42 + p.touchExt;
        tx = p.x + Math.cos(p.face) * ext;
        ty = p.y + Math.sin(p.face) * ext;
        tz = 0;
      }
      // Just taken: the ball travels into his feet or hands over about a sixth of a second rather
      // than jumping there: each tick it closes some of the gap, never more than 0.3 m beyond
      // the carrier's own movement, and lands there within a quarter of a second.
      b.att = Math.min(1, (b.att ?? 1) + DT / 0.25);
      let k = 1;
      if (b.att < 1 && !setPiece) {
        const gap = Math.hypot(tx - b.x, ty - b.y, tz - b.z);
        const cap = 0.3 + Math.hypot(p.vx, p.vy) * DT;
        k = gap > 1e-6 ? Math.min(0.3, cap / gap) : 1;
      }
      b.x += (tx - b.x) * k; b.y += (ty - b.y) * k; b.z += (tz - b.z) * k;
      b.vx = p.vx; b.vy = p.vy; b.vz = 0;
      return;
    }
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b, DT);
    this.goalFrame(px, py, pz);
  }

  goalFrame(px, py, pz) {
    const b = this.ball;
    if (b.inNet) {
      const s = b.inNet;
      const back = HL + PITCH.NET_D - 0.15;
      if (b.x * s > back) { b.x = s * back; b.vx = -b.vx * 0.15; b.vy *= 0.6; this.emit('net'); }
      if (Math.abs(b.y) > GOAL_HW - 0.12) { b.y = Math.sign(b.y) * (GOAL_HW - 0.12); b.vy = -b.vy * 0.25; }
      if (b.z > GOAL_H - 0.12) { b.z = GOAL_H - 0.12; b.vz = -Math.abs(b.vz) * 0.25; }
      if (b.x * s < HL + 0.1) { b.x = s * (HL + 0.1); b.vx = Math.abs(b.vx) * s * 0.2; }
      return;
    }
    for (const side of [-1, 1]) {
      const was = px * side, now = b.x * side;
      if (was < HL && now >= HL) {
        const t = (HL - was) / (now - was || 1);
        const yc = py + (b.y - py) * t, zc = pz + (b.z - pz) * t;
        const ay = Math.abs(yc);
        if (Math.abs(ay - GOAL_HW) < R + PHYS.POST_R && zc < GOAL_H + R) {
          b.x = side * (HL - 0.02);
          b.vx = -b.vx * 0.55;
          b.vy += Math.sign(yc - Math.sign(yc) * GOAL_HW || 1) * Math.abs(b.vx) * 0.5;
          this.emit('post');
          this.say('Off the post!');
          return;
        }
        if (ay < GOAL_HW && Math.abs(zc - GOAL_H) < R + PHYS.POST_R) {
          b.x = side * (HL - 0.02);
          b.vx = -b.vx * 0.5;
          b.vz = zc > GOAL_H ? Math.abs(b.vz) * 0.5 + 1 : -Math.abs(b.vz) * 0.5;
          this.emit('post');
          this.say('Crossbar!');
          return;
        }
        b.cross = { y: yc, z: zc };
      }
    }
  }

  checkBoundaries() {
    const b = this.ball;
    if (Math.abs(b.x) > HL + R) {
      const side = Math.sign(b.x);
      const attacking = this.teams[0].dir === side ? 0 : 1;
      const c = b.cross || { y: b.y, z: b.z };
      if (b.owner >= 0) { b.owner = -1; b.hands = false; }
      if (Math.abs(c.y) < GOAL_HW - R * 0.3 && c.z < GOAL_H - R * 0.3) { this.scoreGoal(attacking); return; }
      // A shot that goes just wide or over: the crowd's "ooh".
      if (this.lastShot && this.lastShot.team === attacking && Math.abs(c.y) < GOAL_HW + 4 && c.z < GOAL_H + 2.5) this.emit('nearMiss');
      if (b.lastTeam === attacking) this.deadBall({ type: 'goalkick', team: 1 - attacking, side, y: b.y });
      else { this.teams[attacking].stats.corners++; this.deadBall({ type: 'corner', team: attacking, side, y: b.y }); }
      return;
    }
    if (Math.abs(b.y) > HW + R) {
      if (b.owner >= 0) { b.owner = -1; b.hands = false; }
      const team = b.lastTeam === 0 ? 1 : 0;
      this.deadBall({ type: 'throw', team, x: clamp(b.x, -HL + 1, HL - 1), y: Math.sign(b.y) * HW });
    }
  }

  checkPossession() {
    const b = this.ball;
    if (b.owner >= 0) return;
    let best = null, bd = Infinity, rival = null;
    for (const p of this.players) {
      if (p.state !== 'normal' || p.kickCd > 0) continue;
      const T = this.teams[p.team];
      const gkHands = p.role === 'GK' && ai.inOwnBox(T, b.x, b.y);
      // Shots at a keeper are settled by his save plan, not by simple contact.
      if (gkHands && Math.hypot(b.vx, b.vy) > 12 && b.vx * -T.dir > 0 && b.lastTeam !== p.team) continue;
      let reach = gkHands ? 1.1 : 0.72;
      if (b.receiver === p.id && !gkHands) reach += 0.2; // expecting it: he stretches for it
      // Cutting out a pass: an opponent of the passer (not a keeper) has less of the ball to aim a
      // foot at the quicker it's moving.
      if (!gkHands && b.receiver >= 0 && this.players[b.receiver].team !== p.team) {
        reach -= clamp((Math.hypot(b.vx, b.vy) - 10) * 0.025, 0, 0.3);
      }
      const maxZ = gkHands ? 2.5 : 0.95;
      if (b.z > maxZ) continue;
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d > reach) continue;
      if (this.letsRun(p)) continue;
      if (d < bd) { if (best && best.team !== p.team) rival = best; best = p; bd = d; }
      else if (best && p.team !== best.team) rival = p;
    }
    if (!best) { this.checkHeaders(); return; }
    if (!rival && this.crossFlight && b.z > 0.5) {
      // Dropping long ball: an opponent jumping for it from a stride away still challenges.
      let rd = 1.8;
      for (const p of this.players) {
        if (p.team === best.team || p.state !== 'normal' || p.kickCd > 0 || p.role === 'GK') continue;
        const d = Math.hypot(b.x - p.x, b.y - p.y);
        if (d < rd) { rd = d; rival = p; }
      }
    }
    if (rival) {
      // A long ball or cross dropping between two men at chest height is an aerial challenge;
      // otherwise it's feet: the dribbler's touch against the defender's tackle.
      const aerial = this.crossFlight && b.z > 0.5;
      const wb = aerial ? Math.pow(ai.aerialPower(best), 2) * (bd < 0.4 ? 1.3 : 1) : best.a.dri + best.a.phy + (bd < 0.4 ? 20 : 0);
      const wr = aerial ? Math.pow(ai.aerialPower(rival), 2) : rival.a.def + rival.a.phy;
      if (this.rand() * (wb + wr) > wb) best = rival;
    }
    this.controlBall(best);
  }

  // A through ball fizzed past the runner on its way to where he's meeting it: he lets it go
  // by and takes it in his stride further on, rather than stopping it at his feet.
  letsRun(p) {
    const r = this.recv, b = this.ball;
    if (!r || !r.urgent || r.id !== p.id || !r.pt) return false;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp < 4) return false;
    // Not if the keeper would get to where he's meeting it first: take it now.
    if (this.keeperFirst(p.team, r.pt)) return false;
    return ((r.pt.x - b.x) * b.vx + (r.pt.y - b.y) * b.vy) / sp > 2.5;
  }

  // First touch: clean control, a heavy touch, or a deflection if the ball is too hot.
  controlBall(best) {
    const b = this.ball;
    const isGK = best.role === 'GK' && ai.inOwnBox(this.teams[best.team], b.x, b.y);
    const rel = Math.hypot(b.vx - best.vx * 0.3, b.vy - best.vy * 0.3) + Math.abs(b.vz) * 0.2;
    const ctrl = (isGK ? 24 + best.a.gk * 0.1 : 16 + best.a.dri * 0.1) + (b.receiver === best.id ? 5 : 0);
    if (rel > ctrl) {
      const s = Math.hypot(b.vx, b.vy);
      b.vx = -b.vx * 0.25 + (this.rand() - 0.5) * s * 0.4;
      b.vy = b.vy * 0.3 + (this.rand() - 0.5) * s * 0.5;
      b.vz = Math.abs(b.vz) * 0.3 + this.rand() * 3;
      if (b.z < 0.02) b.z = 0.02;
      b.lastTouch = best.id; b.lastTeam = best.team; b.receiver = -1;
      this.touchSeq++;
      best.kickCd = 0.35;
      if (this.lastShot && this.lastShot.team !== best.team) this.lastShot = null;
      this.lastPass = null;
      this.checkOffsideTouch(best);
      this.emit('block');
      return;
    }
    // Heavy touch: a hard ball can bounce off a weaker first touch.
    if (!isGK && rel > ctrl * 0.72 && this.rand() < (rel / ctrl - 0.72) * 1.6) {
      if (this.checkOffsideTouch(best)) return;
      b.vx = b.vx * 0.35 + Math.cos(best.face) * 2; b.vy = b.vy * 0.35 + Math.sin(best.face) * 2;
      this.firstTouchAnim(best, b.z);
      b.vz = 0;
      b.lastTouch = best.id; b.lastTeam = best.team; b.receiver = -1;
      this.touchSeq++;
      best.kickCd = 0.25;
      if (this.lastPass && this.lastPass.team === best.team) this.teams[best.team].stats.passesDone++;
      this.lastPass = null;
      this.possTeam = best.team;
      return;
    }
    // First touch: brought down on the chest, the thigh, or cushioned with the foot.
    this.firstTouchAnim(best, b.z);
    this.possess(best);
  }

  firstTouchAnim(p, z) {
    if (p.role === 'GK' && this.ball.hands) return;
    const vis = z > 1.0 ? STRIKE.CHEST : z > 0.4 ? STRIKE.THIGH : STRIKE.TOUCH;
    if (vis === STRIKE.TOUCH && Math.hypot(p.vx, p.vy) > 3) return; // in his stride: the run carries it
    p.anim = ANIM.KICK; p.kickKind = vis;
    p.kickFoot = act.strikeFoot(p, angDiff(p.face, Math.atan2(this.ball.y - p.y, this.ball.x - p.x)));
    p.animDur = p.animT = STRIKE_DUR[vis];
  }

  // Going up for a header: anyone the ball is about to reach in the air takes off a quarter of a
  // second early, so he meets it at the top of his jump rather than leaping after it has gone.
  anticipateJumps() {
    const b = this.ball;
    if (b.owner >= 0 || b.z < 0.6) return;
    const path = this.ballPath;
    let s = null;
    for (const q of path) { if (q.t >= JUMP_LEAD) { s = q; break; } }
    if (!s || s.z < 1.6) return;
    for (const p of this.players) {
      if (p.state !== 'normal' || p.role === 'GK' || p.jumpT > 0 || p.kickCd > 0) continue;
      if (s.z > ai.headReach(p) + 0.1) continue;
      if (Math.hypot(s.x - p.x - p.vx * JUMP_LEAD, s.y - p.y - p.vy * JUMP_LEAD) < 1.3) { p.jumpT = JUMP_T; p.jumpT0 = JUMP_T; }
    }
  }

  checkHeaders() {
    const b = this.ball;
    if (b.z < 0.95 || b.z > 2.75) return;
    let best = null, bd = 0.95;
    for (const p of this.players) {
      if (p.state !== 'normal' || p.kickCd > 0 || p.role === 'GK') continue;
      if (b.z > ai.headReach(p)) continue;
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) return;
    // Aerial duel: an opponent close enough to challenge can win it, more often the stronger he is.
    let rival = null, rd = 2.0; // both going up: a challenge from a stride away still counts
    for (const p of this.players) {
      if (p.team === best.team || p.state !== 'normal' || p.kickCd > 0 || p.role === 'GK') continue;
      if (b.z > ai.headReach(p)) continue;
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d < rd) { rd = d; rival = p; }
    }
    if (rival) {
      // Aerial duel: heading ability and strength, plus a little for being first to it.
      const wb = Math.pow(ai.aerialPower(best), 2) * (1 + (rd - bd) * 0.3), wr = Math.pow(ai.aerialPower(rival), 2);
      if (this.rand() * (wb + wr) > wb) best = rival;
    }
    const T = this.teams[best.team];
    const fromMate = b.lastTeam === best.team;
    const wantsShot = best.buffer && best.buffer.type === 'shoot';
    const inOppBox = Math.abs(b.x - T.dir * HL) < PITCH.BOX_D && Math.abs(b.y) < PITCH.BOX_HW;
    // Nobody heads it away on his own account. Below head height it's chested or thighed down;
    // higher, it's cushioned down to himself. A button press asks for something else. For a
    // human's side that holds everywhere; a CPU side still heads clear in its own box and goes for
    // goal from a cross into yours.
    const inOwnBox = ai.inOwnBox(T, b.x, b.y);
    const hot = Math.hypot(b.vx, b.vy) > 20;
    const cpuChest = fromMate ? !(inOppBox && b.receiver !== best.id && this.rand() < 0.5) : !inOwnBox;
    const cpuCushion = fromMate ? !inOppBox : !inOwnBox;
    const chest = b.z < 1.75 && !best.buffer && (T.human ? true : !hot && cpuChest && !this.lastShot);
    if (chest) {
      this.controlBall(best);
      return;
    }
    if (this.checkOffsideTouch(best)) return;
    let intent = null;
    if (best.buffer) {
      const far = Math.hypot(T.dir * HL - b.x, b.y) > 28;
      intent = wantsShot ? (far ? 'clear' : 'shoot') : best.buffer.type === 'lob' && far ? 'clear'
        : { ang: Math.hypot(best.buffer.dx, best.buffer.dy) > 0.25 ? Math.atan2(best.buffer.dy, best.buffer.dx) : best.face };
      best.buffer = null;
    } else if (T.human || cpuCushion) intent = 'cushion'; // no button: cushion it down to himself
    if (this.lastPass) { if (this.lastPass.team === best.team) T.stats.passesDone++; this.lastPass = null; }
    this.lastShot = null;
    this.possTeam = best.team;
    act.header(this, best, intent);
  }

  // --- Dead balls & restarts ----------------------------------------------------------------
  deadBall(r, opts = {}) {
    const b = this.ball;
    if (b.owner >= 0) { b.owner = -1; b.hands = false; }
    for (const p of this.players) { p.pending = null; p.buffer = null; p.savePlan = null; p.smother = null; p.runT = 0; p.runTo = null; }
    this.offside = null; this.lastPass = null; this.lastShot = null; this.penalty = null; this.penaltyLive = false;
    b.receiver = -1;
    this.phase = PHASE.DEAD; this.phaseT = 0;
    this.pendingRestart = r;
    if (opts.whistle) this.emit('whistle');
    const label = { throw: 'THROW-IN', corner: 'CORNER KICK', goalkick: 'GOAL KICK', freekick: 'FREE KICK', penalty: 'PENALTY!' }[r.type];
    this.setBanner(opts.banner || label, opts.sub || this.teams[r.team].name);
  }

  stepDead() {
    this.phaseT += DT;
    ai.prepare(this);
    for (const p of this.players) {
      if (p.state !== 'normal') continue;
      const t = ai.shapeTarget(this, p);
      ai.seek(p, t.x, t.y, { pace: 0.6, sprint: false });
    }
    this.movePlayers();
    const b = this.ball;
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b, DT);
    if (b.inNet) this.goalFrame(px, py, pz);
    const wait = this.pendingRestart.type === 'throw' ? 0.8 : 1.3;
    if (this.phaseT > wait) this.setupRestart(this.pendingRestart);
  }

  resetForSetPiece() {
    const b = this.ball;
    for (const p of this.players) {
      p.state = 'normal'; p.stateT = 0; p.vx = 0; p.vy = 0; p.pending = null; p.buffer = null;
      p.savePlan = null; p.runT = 0; p.runTo = null; p.spot = null; p.slowT = 0; p.animT = 0; p.diveDir = 0;
    }
    b.vx = 0; b.vy = 0; b.vz = 0; b.z = 0; b.spin = 0; b.inNet = 0; b.receiver = -1; b.cross = null;
    this.offside = null; this.lastPass = null; this.lastShot = null; this.recv = null; this.crossFlight = null;
    for (const T of this.teams) T.autoEvent = null;
  }

  // Put every player at their shape position for a ball at (x, y) owned by `team`.
  snapShape(x, y, team) {
    const b = this.ball;
    b.x = x; b.y = y;
    this.possTeam = team;
    ai.prepare(this);
    for (const p of this.players) {
      if (p.role === 'GK') {
        const T = this.teams[p.team];
        const gx = -T.dir * HL;
        p.x = gx + T.dir * 1.2; p.y = clamp(y * 0.06, -2, 2);
      } else {
        const t = ai.shapeTarget(this, p);
        p.x = t.x; p.y = t.y;
      }
      p.face = Math.atan2(y - p.y, x - p.x);
    }
  }

  setupRestart(r) {
    this.resetForSetPiece();
    const b = this.ball;
    const T = this.teams[r.team];
    const O = this.teams[1 - r.team];
    let taker, delay = 1.1;
    const mates = T.players.map((id) => this.players[id]);
    const opps = O.players.map((id) => this.players[id]);
    const nearestOf = (list, x, y) => list.filter((p) => p.role !== 'GK')
      .sort((a, z) => Math.hypot(a.x - x, a.y - y) - Math.hypot(z.x - x, z.y - y))[0];

    switch (r.type) {
      case 'throw': {
        taker = nearestOf(mates, r.x, r.y);
        const sy = Math.sign(r.y);
        b.x = r.x; b.y = r.y;
        taker.x = r.x; taker.y = r.y + sy * 0.3;
        taker.face = Math.atan2(-sy, 0);
        for (const p of opps) if (Math.hypot(p.x - r.x, p.y - r.y) < 2.5) p.y -= sy * 2.5;
        delay = 0.8;
        break;
      }
      case 'goalkick': {
        const side = r.side;
        const sy = Math.sign(r.y) || 1;
        this.snapShape(side * (HL - 5.5), sy * 5, r.team);
        taker = this.players[T.keeper];
        b.x = side * (HL - 5.5); b.y = sy * 5;
        taker.x = b.x + side * 0.8; taker.y = b.y; taker.face = Math.atan2(0, -side);
        // Kicking team spreads out of the box: centre-backs split either side just outside it,
        // full-backs wide and higher, midfield around 36 m, forwards from 50 m.
        for (const p of mates) {
          if (p.role === 'GK') continue;
          const wide = isWide(p.pos);
          const min = p.role === 'DEF' ? (wide ? 28 : PITCH.BOX_D + 3.5) : p.role === 'MID' ? 36 : 50;
          if (Math.abs(p.x - side * HL) < min) p.x = side * (HL - min);
          if (p.role === 'DEF' && !wide) p.y = (Math.sign(p.y) || (p.home.fy > 0 ? 1 : -1)) * clamp(Math.abs(p.y), 10, 15);
          if (p.role === 'DEF' && wide) p.y = Math.sign(p.y || p.home.fy) * Math.max(Math.abs(p.y), HW - 6);
        }
        for (const p of opps) {
          if (Math.abs(p.x) > HL - PITCH.BOX_D - 1 && Math.sign(p.x) === side) p.x = side * (HL - PITCH.BOX_D - 1.5);
          p.spot = { x: p.x, y: p.y };
        }
        for (const p of mates) p.spot = { x: p.x, y: p.y };
        delay = 1.3;
        break;
      }
      case 'corner': {
        const side = r.side;
        const sy = Math.sign(r.y) || 1;
        this.snapShape(side * (HL - 12), sy * 10, r.team);
        b.x = side * (HL - 0.4); b.y = sy * (HW - 0.4);
        taker = mates.filter((p) => p.role === 'MID' || p.role === 'FWD').sort((a, z) => z.a.pas - a.a.pas)[0];
        taker.x = b.x + side * 0.6; taker.y = b.y + sy * 0.6;
        taker.face = Math.atan2(-sy * 0.8, -side);
        const spots = [[6, sy * 2.2], [7.5, -sy * 3.5], [11, 0], [9, sy * 6], [14, -sy * 7]];
        const attackers = mates.filter((p) => p !== taker && p.role !== 'GK').sort((a, z) => z.a.phy - a.a.phy);
        const boxers = attackers.slice(0, spots.length);
        boxers.forEach((p, i) => { p.x = side * (HL - spots[i][0]); p.y = spots[i][1]; });
        const short = attackers[spots.length];
        if (short) { short.x = side * (HL - 8); short.y = sy * (HW - 7); }
        attackers.slice(spots.length + 1).forEach((p, i) => { p.x = side * (HL - 40 - i * 6); p.y = (i - 1) * 12; });
        const gk = this.players[O.keeper];
        gk.x = side * (HL - 0.6); gk.y = sy * 0.6;
        const defenders = opps.filter((p) => p.role !== 'GK').sort((a, z) => z.a.def - a.a.def);
        const zonal = [[1, sy * 3.4], [5, 0], [5, -sy * 3], [12, sy * 2], [16, -sy * 1]];
        let zi = 0;
        defenders.forEach((p, i) => {
          if (i < boxers.length) {
            const q = boxers[i];
            p.x = q.x + side * 0.8; p.y = q.y + (sy * 0.3);
          } else if (i === defenders.length - 1) {
            p.x = side * (HL - 45); p.y = 0; // one stays up for the counter
          } else {
            const z = zonal[zi++ % zonal.length];
            p.x = side * (HL - z[0]); p.y = z[1];
          }
        });
        for (const p of this.players) { if (p !== taker) p.spot = { x: p.x, y: p.y }; p.face = Math.atan2(b.y - p.y, b.x - p.x); }
        delay = 1.4;
        break;
      }
      case 'freekick': {
        const x = clamp(r.x, -HL + 1, HL - 1), y = clamp(r.y, -HW + 1, HW - 1);
        this.snapShape(x, y, r.team);
        b.x = x; b.y = y;
        taker = r.taker != null && this.players[r.taker].role !== 'GK' ? this.players[r.taker] : nearestOf(mates, x, y);
        if (Math.abs(x - (-T.dir * HL)) < PITCH.BOX_D && Math.abs(y) < PITCH.BOX_HW) taker = this.players[T.keeper];
        const gx = T.dir * HL;
        const dG = Math.hypot(gx - x, y);
        // Best free-kick taker steps up near goal.
        if (r.direct && dG < 32) taker = mates.filter((p) => p.role !== 'GK').sort((a, z) => (z.a.sho + z.a.pas) - (a.a.sho + a.a.pas))[0];
        const ga = Math.atan2(-y, gx - x);
        taker.x = x - Math.cos(ga) * 0.7; taker.y = y - Math.sin(ga) * 0.7; taker.face = ga;
        for (const p of opps) {
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < 9.15) { const a = Math.atan2(p.y - y, p.x - x); p.x = x + Math.cos(a) * 9.3; p.y = y + Math.sin(a) * 9.3; }
        }
        for (const p of mates) if (p !== taker && Math.hypot(p.x - x, p.y - y) < 2) p.x -= T.dir * 3;
        if (r.direct && dG < 32) {
          const n = dG < 22 ? 4 : 3;
          const wx = x + Math.cos(ga) * 9.15, wy = y + Math.sin(ga) * 9.15;
          const px = -Math.sin(ga), py = Math.cos(ga);
          const wall = opps.filter((p) => p.role !== 'GK').sort((a, z) => Math.hypot(a.x - wx, a.y - wy) - Math.hypot(z.x - wx, z.y - wy)).slice(0, n);
          wall.forEach((p, i) => {
            const o = (i - (n - 1) / 2) * 0.62 - Math.sign(y || 1) * 0.5;
            p.x = wx + px * o; p.y = wy + py * o; p.face = ga + Math.PI;
          });
          const gk = this.players[O.keeper];
          gk.x = gx - T.dir * 0.6; gk.y = clamp(-Math.sign(y || 1) * 0.8, -2, 2);
        }
        for (const p of this.players) if (p !== taker) p.spot = { x: p.x, y: p.y };
        delay = r.direct && dG < 32 ? 1.6 : 1.0;
        break;
      }
      case 'penalty': {
        const side = T.dir;
        b.x = side * (HL - PITCH.PEN_SPOT); b.y = 0;
        taker = mates.filter((p) => p.role !== 'GK').sort((a, z) => z.a.sho - a.a.sho)[0];
        taker.x = b.x - side * 1.2; taker.y = 0.4; taker.face = Math.atan2(0, side);
        const gk = this.players[O.keeper];
        gk.x = side * (HL - 0.25); gk.y = 0; gk.face = Math.atan2(0, -side);
        let k = 0;
        for (const p of this.players) {
          if (p === taker || p === gk) continue;
          if (p.id === T.keeper) { p.x = -side * (HL - 1.2); p.y = 0; continue; }
          p.x = side * (HL - 19.5 - (k % 2) * 2); p.y = ((k >> 1) - 4.5) * 3.2 + (k % 2);
          k++;
        }
        for (const p of this.players) { if (p !== taker) p.spot = { x: p.x, y: p.y }; if (p !== gk && p !== taker) p.face = Math.atan2(b.y - p.y, b.x - p.x); }
        this.penalty = { team: r.team, dive: 0, humanDive: 0, active: false };
        delay = 1.8;
        break;
      }
      default: break;
    }
    b.owner = taker.id;
    b.hands = r.type === 'throw';
    b.lastTouch = taker.id; b.lastTeam = taker.team;
    this.possTeam = r.team;
    this.restart = { type: r.type, team: r.team, taker: taker.id, t: 0, delay, direct: r.direct !== false, x: b.x, y: b.y };
    if (T.human) T.cursor = taker.id;
    if (O.human) O.cursor = this.nearestToBall(O.index);
    this.phase = PHASE.RESTART; this.phaseT = 0;
    if (r.type !== 'throw') this.emit('cut');
  }

  setupKickoff(team, first = false) {
    this.resetForSetPiece();
    const b = this.ball;
    b.x = 0; b.y = 0; b.owner = -1; b.hands = false;
    for (const T of this.teams) {
      for (const id of T.players) {
        const p = this.players[id];
        const fx = Math.min(p.home.fx * 0.95, 0.46);
        p.x = ai.fromFx(T, fx); p.y = ai.fromFy(T, p.home.fy * 0.85);
        if (T.index !== team) {
          const d = Math.hypot(p.x, p.y);
          if (d < 9.8 && p.role !== 'GK') { const a = Math.atan2(p.y, p.x); p.x = Math.cos(a) * 9.8; p.y = Math.sin(a) * 9.8; }
        }
        p.face = Math.atan2(0, T.dir);
      }
    }
    const T = this.teams[team];
    const fwd = T.players.map((id) => this.players[id]).filter((p) => p.role === 'FWD' || p.pos === 'AM')
      .sort((a, z) => Math.abs(a.home.fy) - Math.abs(z.home.fy));
    const kicker = fwd[0];
    const partner = fwd[1] || T.players.map((id) => this.players[id]).find((p) => p.role === 'MID');
    kicker.x = -T.dir * 0.5; kicker.y = 0.2;
    partner.x = -T.dir * 1.0; partner.y = 3.2;
    for (const p of this.players) p.spot = { x: p.x, y: p.y };
    kicker.spot = null;
    b.owner = kicker.id; b.lastTouch = kicker.id; b.lastTeam = team;
    this.possTeam = team;
    this.restart = { type: 'kickoff', team, taker: kicker.id, t: 0, delay: first ? 2.2 : 1.2, direct: true, x: 0, y: 0 };
    for (const t of this.teams) t.cursor = t.index === team ? kicker.id : this.nearestToBall(t.index);
    this.phase = PHASE.KICKOFF; this.phaseT = 0;
    if (first) this.setBanner('KICK OFF', `${this.teams[0].name} v ${this.teams[1].name}`);
    else if (this.period === 2 && this.clock <= 45 * 60 + 1) this.setBanner('SECOND HALF', '');
    this.emit('cut');
    this.emit('whistle');
  }

  stepRestart(inputs) {
    const r = this.restart;
    r.t += DT; this.phaseT += DT;
    ai.prepare(this);
    for (const p of this.players) {
      p.humanCtl = false;
      if (p.id === r.taker) continue;
      if (p.state !== 'normal') continue;
      if (p.spot) ai.seek(p, p.spot.x, p.spot.y, { pace: 0.5, sprint: false });
      else if (p.role === 'GK') ai.keeper(this, p);
      else { const t = ai.shapeTarget(this, p); ai.seek(p, t.x, t.y, { pace: 0.7, sprint: false }); }
    }
    const T = this.teams[r.team];
    const taker = this.players[r.taker];
    let taken = false;
    if (T.human) {
      T.cursor = r.taker;
      const inp = inputs[r.team] || NEUTRAL;
      if (Math.hypot(inp.mx, inp.my) > 0.3 && r.type !== 'penalty' && r.type !== 'kickoff') {
        taker.face = turnToward(taker.face, Math.atan2(inp.my, inp.mx), 4 * DT);
      }
      for (const [btn, kind, power = 0] of inp.ev || []) {
        if (kind !== 1 || btn > BTN.THROUGH || r.t < 0.35) continue;
        let type = KICK_TYPES[btn];
        if (r.type === 'penalty') type = 'shoot';
        else if (type === 'shoot' && !(r.type === 'freekick' && r.direct)) type = r.type === 'corner' ? 'lob' : 'pass';
        if (act.startKick(this, taker, type, power, inp.mx, inp.my, { restart: r.type, instant: true })) { taken = true; break; }
      }
      if (!taken && r.t > 12) taken = ai.restartDecision(this);
    } else if (r.t > r.delay) {
      taken = ai.restartDecision(this);
    }
    const D = this.teams[1 - r.team];
    if (D.human) {
      const inp = inputs[D.index] || NEUTRAL;
      for (const [btn, kind] of inp.ev || []) if (btn === BTN.SWITCH && kind === 0) this.switchCursor(D.index);
      if (this.penalty) {
        this.penalty.humanDive = Math.abs(inp.my) > 0.3 ? Math.sign(inp.my) : 0;
        if (this.penalty.humanDive) this.penalty.humanSet = true;
      }
    }
    if (taken) this.takeRestart();
    this.processPending();
    this.movePlayers();
    this.updateBall();
  }

  takeRestart() {
    this.phase = PHASE.PLAY; this.phaseT = 0;
    this.penaltyLive = !!(this.restart && this.restart.type === 'penalty');
    this.setPieceT = this.restart && (this.restart.type === 'corner' || this.restart.type === 'throw') ? 4 : 0;
    for (const p of this.players) p.spot = null;
    if (this.penalty) {
      const D = this.teams[1 - this.penalty.team];
      this.penalty.active = true;
      if (D.human && this.penalty.humanSet) this.penalty.dive = this.penalty.humanDive;
      else {
        const r = this.rand();
        this.penalty.dive = r < 0.42 ? -1 : r < 0.58 ? 0 : 1;
      }
    }
  }

  // --- Goals, halves ------------------------------------------------------------------------
  scoreGoal(t) {
    const b = this.ball;
    const T = this.teams[t];
    T.score++;
    const scorer = b.lastTouch >= 0 ? this.players[b.lastTouch] : null;
    const og = !!scorer && scorer.team !== t;
    if (this.lastShot && this.lastShot.team === t) T.stats.onTarget++;
    this.lastShot = null; this.lastPass = null; this.offside = null; this.penalty = null;
    const minute = Math.min(this.period * 45, Math.floor(this.clock / 60) + 1);
    this.goals.push({ team: t, name: scorer ? scorer.name : '', minute, og });
    b.inNet = Math.sign(b.x); b.owner = -1; b.hands = false;
    for (const p of this.players) { p.pending = null; p.buffer = null; p.savePlan = null; }
    this.phase = PHASE.GOAL; this.phaseT = 0;
    this.goalTeam = t;
    this.scorer = scorer && !og ? scorer.id : -1;
    this.emit('goal');
    this.setBanner('GOAL!', scorer ? (og ? `${scorer.name} (OG)` : scorer.name) : T.name);
  }

  stepGoal() {
    this.phaseT += DT;
    ai.prepare(this);
    const T = this.teams[this.goalTeam];
    const sc = this.scorer >= 0 ? this.players[this.scorer] : null;
    for (const p of this.players) {
      if (p.state !== 'normal') continue;
      if (sc && p === sc) {
        ai.seek(p, T.dir * (HL - 3), Math.sign(p.y || 1) * (HW - 3), { sprint: this.phaseT < 2 });
        if (this.phaseT > 0.4) { p.anim = ANIM.CELEB; p.animT = 0.1; }
      } else if (sc && p.team === this.goalTeam && p.role !== 'GK' && Math.hypot(p.x - sc.x, p.y - sc.y) < 30) {
        ai.seek(p, sc.x - T.dir * 1.5, sc.y + (p.idx % 3 - 1) * 1.2, { pace: 1.1 });
      } else {
        const t = ai.shapeTarget(this, p);
        ai.seek(p, t.x, t.y, { pace: 0.4, sprint: false });
      }
    }
    this.movePlayers();
    const b = this.ball;
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b, DT);
    this.goalFrame(px, py, pz);
    if (this.phaseT > 3.8) {
      if (this.clock >= this.period * 45 * 60) this.endPeriod();
      else this.setupKickoff(1 - this.goalTeam);
    }
  }

  // Time's up, but the referee lets play go on: a penalty is always taken and played out, and a
  // dangerous attack runs until the ball is cleared from the danger area or goes dead (up to
  // about two extra game minutes).
  playOn(end) {
    const r = this.phase === PHASE.DEAD ? this.pendingRestart : this.restart;
    if (r && r.type === 'penalty' && this.phase !== PHASE.PLAY) return true;
    if (this.phase !== PHASE.PLAY) return false;
    if (this.penaltyLive) { if (this.dangerous()) return true; this.penaltyLive = false; return false; }
    if (this.clock > end + 120) return false;
    return this.dangerous();
  }

  dangerous() {
    const b = this.ball;
    if (b.owner >= 0 && b.hands) return false; // the keeper has it
    if (this.lastShot || this.crossFlight) return true;
    const inBox = Math.abs(b.x) > HL - PITCH.BOX_D && Math.abs(b.y) < PITCH.BOX_HW;
    if (inBox) return true;
    // In the final third, going toward that goal.
    const team = b.owner >= 0 ? this.players[b.owner].team : b.lastTeam;
    if (team < 0) return false;
    const dir = this.teams[team].dir;
    return b.x * dir > HL - 30;
  }

  endPeriod() {
    this.penaltyLive = false;
    const b = this.ball;
    for (const p of this.players) { p.pending = null; p.buffer = null; p.savePlan = null; p.smother = null; p.walkOff = null; }
    if (b.owner >= 0) { b.owner = -1; b.hands = false; }
    if (this.period === 1) {
      this.phase = PHASE.HALFTIME; this.phaseT = 0;
      this.clock = 45 * 60;
      this.emit('whistleLong');
      this.setBanner('HALF TIME', `${this.teams[0].short} ${this.teams[0].score} - ${this.teams[1].score} ${this.teams[1].short}`);
    } else {
      this.phase = PHASE.FULLTIME; this.phaseT = 0;
      this.clock = 90 * 60;
      // The match is over, but it's only "finished" once they've walked off (see stepFulltime).
      if (b.owner >= 0) { b.owner = -1; b.hands = false; }
      this.emit('whistleEnd');
      this.setBanner('FULL TIME', `${this.teams[0].short} ${this.teams[0].score} - ${this.teams[1].score} ${this.teams[1].short}`);
    }
  }

  // Whistle gone: everyone heads for the tunnel (halfway, far side). Some jog, most stroll, a few
  // hang back a moment; once in, they're out of sight. The ball rolls to a stop.
  walkOff() {
    for (const p of this.players) {
      if (!p.walkOff) {
        const r = this.rand();
        p.walkOff = { delay: this.rand() * 1.4, pace: r < 0.3 ? 0.75 + this.rand() * 0.15 : 0.28 + this.rand() * 0.16, side: this.rand() * 2.4 - 1.2 };
        if (p.state !== 'normal') { p.state = 'normal'; p.stateT = 0; }
        p.sprint = false; p.pending = null; p.runTo = null; p.anim = ANIM.IDLE; p.animT = 0;
      }
      const w = p.walkOff;
      if (w.delay > 0) { w.delay -= DT; p.dvx = 0; p.dvy = 0; continue; }
      if (p.y < -HW - 4) { ai.seek(p, w.side * 0.4, -HW - 9, { pace: w.pace, sprint: false, arrive: false }); continue; }
      ai.seek(p, w.side, -HW - 3.5, { pace: w.pace, sprint: false, arrive: false });
    }
    this.movePlayers();
    const b = this.ball;
    const px = b.x, py = b.y, pz = b.z;
    stepBall(b, DT);
    this.goalFrame(px, py, pz);
  }

  stepFulltime() {
    this.phaseT += DT;
    this.walkOff();
    if (this.phaseT > 7 && !this.finished) this.finished = true;
  }

  stepHalftime() {
    this.phaseT += DT;
    this.walkOff();
    if (this.phaseT > 7) {
      for (const p of this.players) p.walkOff = null;
      this.period = 2;
      for (const T of this.teams) T.dir = -T.dir;
      for (const p of this.players) p.stamina = Math.min(1, p.stamina + 0.35);
      this.setupKickoff(1 - this.firstKickoff);
    }
  }

  // --- Output -------------------------------------------------------------------------------
  setupInfo() {
    return {
      minutes: this.minutes,
      difficulty: this.difficulty,
      teams: this.teams.map((T) => ({
        id: T.id, name: T.name, short: T.short, rating: T.rating, kit: T.kit, gkColor: T.gkColor, human: T.human,
        players: T.players.map((id) => { const p = this.players[id]; return { name: p.name, num: p.num, pos: p.pos }; }),
      })),
    };
  }

  summary() {
    const total = this.teams[0].possTime + this.teams[1].possTime || 1;
    return {
      score: [this.teams[0].score, this.teams[1].score],
      goals: this.goals.slice(),
      teams: this.teams.map((T) => ({ ...T.stats, possession: Math.round((T.possTime / total) * 100) })),
    };
  }
}
