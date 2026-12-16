// Compact snapshot format used for rendering, both locally and over the network.
import { ANIM, PHASE } from './constants.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const r2 = (v) => Math.round(v * 100) / 100;
const PLAYER_FIELDS = 6; // x, y, face, anim, phase(0-99), extra

function animOf(m, p) {
  if (p.state === 'slide') return ANIM.SLIDE;
  if (p.state === 'down') return ANIM.DOWN;
  if (p.state === 'dive') return ANIM.DIVE;
  if (p.savePlan) return ANIM.IDLE; // keeper set for a shot (shuffling across in his stance)
  if (p.pending) return m.ball.hands && p.role !== 'GK' ? ANIM.THROW : ANIM.KICK; // wind-up
  if (p.animT > 0) return p.anim;
  if (p.jumpT > 0) return ANIM.JUMP;
  const b = m.ball;
  if (b.owner === p.id && b.hands) return m.phase === PHASE.RESTART && m.restart && m.restart.type === 'throw' ? ANIM.THROW : ANIM.HOLD;
  return Math.hypot(p.vx, p.vy) > 0.35 ? ANIM.RUN : ANIM.IDLE;
}

export function encodeSnapshot(m, events = m.events) {
  const n = m.players.length;
  const p = new Array(n * PLAYER_FIELDS);
  for (let i = 0; i < n; i++) {
    const q = m.players[i];
    const anim = animOf(m, q);
    let ex = 0;
    if (anim === ANIM.RUN || anim === ANIM.CELEB) ex = Math.round(Math.hypot(q.vx, q.vy) * 10);
    else if (anim === ANIM.DIVE) {
      // Side, save height (tenths of a metre) and progress: 0..1 in the air, 1..2 on the ground.
      const prog = Math.min(2, q.diveEl < q.diveDur ? q.diveEl / q.diveDur : 1 + (q.diveEl - q.diveDur) / 0.7);
      ex = (q.diveDir || 1) * (Math.round(q.diveH * 10) * 100 + Math.round(prog * 49));
    }
    else if (anim === ANIM.JUMP) {
      // Jump progress 0..99, plus 100 once he has headed it (the nod).
      ex = Math.round(clamp01(1 - q.jumpT / (q.jumpT0 || 0.45)) * 99) + (q.headT > 0 ? 100 : 0);
    }
    else if (anim === ANIM.KICK || anim === ANIM.THROW || anim === ANIM.TACKLE) {
      // Swing progress 0..1: 0 start of the back-lift, 0.5 contact, 1 end of the follow-through
      // (a tackle: 0 the lunge starting, 1 recovered). Thousands: how it's struck (STRIKE);
      // ten-thousands: the kicking foot (0 his right, 1 his left).
      const pl = q.pending;
      const dur = q.animDur || 0.3;
      const k = anim === ANIM.TACKLE ? 1 - Math.max(0, q.animT) / dur
        : pl ? 0.5 * (1 - (pl.t0 > 0 ? Math.max(0, pl.t) / pl.t0 : 0)) : 0.5 + 0.5 * (1 - Math.max(0, q.animT) / dur);
      const kind = pl ? (pl.vis ?? 0) : (q.kickKind || 0);
      const foot = pl ? (pl.foot ?? 1) : (q.kickFoot ?? 1);
      ex = foot * 10000 + kind * 1000 + Math.round(clamp01(k) * 100);
    }
    const o = i * PLAYER_FIELDS;
    p[o] = r2(q.x); p[o + 1] = r2(q.y); p[o + 2] = r2(q.face);
    p[o + 3] = anim; p[o + 4] = Math.floor(q.runPhase * 100); p[o + 5] = ex;
  }
  const b = m.ball;
  const r = m.restart;
  return {
    k: m.tick,
    ph: m.phase,
    rt: m.phase === PHASE.RESTART || m.phase === PHASE.KICKOFF ? r.type : '',
    rm: r ? r.team : -1,
    c: Math.round(m.clock),
    pd: m.period,
    sc: [m.teams[0].score, m.teams[1].score],
    d: m.teams[0].dir,
    b: [r2(b.x), r2(b.y), r2(b.z)],
    bo: b.owner,
    bh: b.hands ? 1 : 0,
    br: b.receiver,
    p,
    cu: [m.teams[0].cursor, m.teams[1].cursor],
    st: [Math.round(stam(m, 0) * 100), Math.round(stam(m, 1) * 100)],
    bn: [m.banner.id, m.banner.text, m.banner.sub],
    cp: [m.caption.id, m.caption.text],
    ev: events.slice(),
  };
}

function stam(m, t) {
  const c = m.teams[t].cursor;
  return c >= 0 ? m.players[c].stamina : 1;
}

export function decodeSnapshot(s) {
  const n = s.p.length / PLAYER_FIELDS;
  const players = new Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * PLAYER_FIELDS;
    players[i] = { x: s.p[o], y: s.p[o + 1], face: s.p[o + 2], anim: s.p[o + 3], ph: s.p[o + 4] / 100, ex: s.p[o + 5] };
  }
  return {
    tick: s.k, phase: s.ph, restartType: s.rt, restartTeam: s.rm, clock: s.c, period: s.pd, score: s.sc, dir0: s.d,
    ball: { x: s.b[0], y: s.b[1], z: s.b[2] }, owner: s.bo, hands: !!s.bh, receiver: s.br,
    players, cursors: s.cu, stamina: s.st, banner: { id: s.bn[0], text: s.bn[1], sub: s.bn[2] },
    caption: { id: s.cp[0], text: s.cp[1] }, events: s.ev || [],
  };
}
