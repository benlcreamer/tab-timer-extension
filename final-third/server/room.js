// One online match between two people who share a link. The server owns the simulation;
// clients only send inputs and render snapshots.
import { randomBytes } from 'node:crypto';
import { Match } from '../shared/sim/match.js';
import { encodeSnapshot } from '../shared/protocol.js';
import { SNAP_EVERY, MATCH_MINUTES, BTN_COUNT } from '../shared/constants.js';
import { hasTeam } from '../shared/teams.js';

const SEAT_GRACE_MS = 90_000; // how long a dropped player's seat is held
const DEFAULT_TEAMS = ['arf', 'lvh'];

const newToken = () => randomBytes(12).toString('hex');

export class Room {
  constructor(id) {
    this.id = id;
    this.seats = [null, null];
    this.settings = { minutes: 6 };
    this.state = 'lobby'; // lobby | playing | ended
    this.match = null;
    this.evBuf = [];
    this.lastActive = Date.now();
    this.summary = null;
  }

  get empty() { return this.seats.every((s) => !s || !s.connected); }

  join(ws, token) {
    this.lastActive = Date.now();
    for (let i = 0; i < 2; i++) {
      const s = this.seats[i];
      if (s && token && s.token === token) {
        if (s.ws && s.ws !== ws) { try { s.ws.close(4000, 'replaced'); } catch { /* ignore */ } }
        s.ws = ws; s.connected = true; s.leftAt = 0;
        this.broadcast({ t: 'peer', state: 'back', seat: i }, i);
        return { seat: i, token: s.token };
      }
    }
    for (let i = 0; i < 2; i++) {
      if (!this.seats[i]) {
        this.seats[i] = {
          ws, token: newToken(), team: DEFAULT_TEAMS[i], ready: false, connected: true, leftAt: 0,
          mx: 0, my: 0, held: 0, ev: [],
        };
        return { seat: i, token: this.seats[i].token };
      }
    }
    return null;
  }

  leave(seat) {
    const s = this.seats[seat];
    if (!s) return;
    s.connected = false; s.ws = null; s.leftAt = Date.now();
    s.mx = 0; s.my = 0; s.held = 0; s.ev = [];
    if (this.state === 'lobby') { s.ready = false; this.seats[seat] = null; this.sendLobby(); return; }
    this.broadcast({ t: 'peer', state: 'left', seat });
  }

  onMessage(seat, msg) {
    const s = this.seats[seat];
    if (!s) return;
    this.lastActive = Date.now();
    switch (msg.t) {
      case 'team':
        if (this.state !== 'lobby' || typeof msg.id !== 'string' || !hasTeam(msg.id)) return;
        s.team = msg.id; s.ready = false;
        this.sendLobby();
        break;
      case 'ready':
        if (this.state !== 'lobby') return;
        s.ready = !!msg.v;
        this.sendLobby();
        if (this.seats.every((x) => x && x.connected && x.ready)) this.start();
        break;
      case 'settings':
        if (seat !== 0 || this.state !== 'lobby') return;
        if (MATCH_MINUTES.includes(msg.minutes)) this.settings.minutes = msg.minutes;
        for (const x of this.seats) if (x) x.ready = false;
        this.sendLobby();
        break;
      case 'in': {
        if (this.state !== 'playing' || !Array.isArray(msg.i)) return;
        const [mx, my, held] = msg.i;
        s.mx = clampNum(mx, -1, 1); s.my = clampNum(my, -1, 1);
        s.held = (held | 0) & ((1 << BTN_COUNT) - 1);
        if (Array.isArray(msg.e)) {
          for (const e of msg.e.slice(0, 16)) {
            if (!Array.isArray(e)) continue;
            const b = e[0] | 0, k = e[1] | 0;
            if (b < 0 || b >= BTN_COUNT || (k !== 0 && k !== 1)) continue;
            s.ev.push([b, k, clampNum(e[2], 0, 1)]);
          }
          if (s.ev.length > 32) s.ev.splice(0, s.ev.length - 32);
        }
        break;
      }
      case 'rematch':
        if (this.state !== 'ended') return;
        this.state = 'lobby';
        this.match = null;
        for (const x of this.seats) if (x) x.ready = false;
        this.sendLobby();
        break;
      default: break;
    }
  }

  start() {
    this.match = new Match({
      home: this.seats[0].team, away: this.seats[1].team,
      minutes: this.settings.minutes, humans: [true, true],
    });
    this.state = 'playing';
    this.evBuf = [];
    this.summary = null;
    const setup = this.match.setupInfo();
    for (let i = 0; i < 2; i++) this.send(i, { t: 'start', setup, seat: i });
  }

  tick() {
    if (this.state !== 'playing') return;
    const [a, b] = this.seats;
    if (!a || !b || !a.connected || !b.connected) {
      const gone = [a, b].find((s) => s && !s.connected);
      if (gone && Date.now() - gone.leftAt > SEAT_GRACE_MS) this.finish('abandoned');
      return; // paused until the other player is back
    }
    const inputs = this.seats.map((s) => {
      const inp = { mx: s.mx, my: s.my, held: s.held, ev: s.ev };
      s.ev = [];
      return inp;
    });
    const m = this.match;
    m.events.length = 0;
    m.step(inputs);
    for (const e of m.events) this.evBuf.push(e);
    if (m.tick % SNAP_EVERY === 0 || m.finished) {
      const snap = encodeSnapshot(m, this.evBuf);
      this.evBuf = [];
      snap.t = 's';
      this.broadcast(snap);
    }
    if (m.finished) this.finish('fulltime');
  }

  finish(reason) {
    this.state = 'ended';
    this.summary = this.match ? this.match.summary() : null;
    this.broadcast({ t: 'end', reason, summary: this.summary, setup: this.match ? this.match.setupInfo() : null });
  }

  lobbyState(forSeat) {
    return {
      t: 'lobby', room: this.id, you: forSeat, state: this.state, settings: this.settings,
      seats: this.seats.map((s) => (s ? { present: true, connected: s.connected, team: s.team, ready: s.ready } : { present: false })),
    };
  }

  sendLobby() { for (let i = 0; i < 2; i++) this.send(i, this.lobbyState(i)); }

  send(seat, obj) {
    const s = this.seats[seat];
    if (!s || !s.ws || s.ws.readyState !== 1) return;
    s.ws.send(JSON.stringify(obj));
  }

  broadcast(obj, except = -1) {
    const data = JSON.stringify(obj);
    for (let i = 0; i < 2; i++) {
      if (i === except) continue;
      const s = this.seats[i];
      if (s && s.ws && s.ws.readyState === 1) s.ws.send(data);
    }
  }
}

function clampNum(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < lo ? lo : n > hi ? hi : n;
}
