// App controller: menus, the local (vs CPU) loop, and the online loop.
import { DT, PHASE, BTN, ANIM, MATCH_MINUTES, DIFFICULTY, PITCH, CHARGE_FULL } from '../shared/constants.js';
import { passCandidates, passRank, passAngle, shotAimY, crossAim, isCrossSpot, CROSS_FAR_POWER, throughCandidate } from '../shared/sim/actions.js';
import { LEAGUES, getTeam } from '../shared/teams.js';
import { Match } from '../shared/sim/match.js';
import { encodeSnapshot, decodeSnapshot } from '../shared/protocol.js';
import { normAng } from '../shared/util.js';
import { Renderer } from './render.js';
import { InputController, LAYOUTS, controlsHelp } from './input.js';
import { Audio } from './audio.js';
import { Net } from './net.js';
import { TouchPad } from './touch.js';
import { local } from './store.js';

const $ = (sel) => document.querySelector(sel);
const canvas = $('#game');
const renderer = new Renderer(canvas);
const input = new InputController();
const audio = new Audio();
new TouchPad(input, renderer);
// The single-file build (npm run build) has no server behind it, so online play is unavailable.
const STANDALONE = !!globalThis.FT_STANDALONE;
window.addEventListener('resize', () => renderer.resize());
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => audio.unlock(), { capture: true });

let game = null;
let net = null;

// --- Screens -----------------------------------------------------------------------------------
const screens = ['main', 'select', 'online', 'controls', 'pause', 'result', 'notice'];
function show(name) {
  for (const s of screens) $(`#scr-${s}`).hidden = s !== name;
  $('#overlay').hidden = !name;
  input.enabled = !name;
  document.body.classList.toggle('playing', !name);
}

// --- Team pickers ------------------------------------------------------------------------------
function fillTeamSelect(sel, value) {
  sel.innerHTML = '';
  for (const lg of LEAGUES) {
    const og = document.createElement('optgroup');
    og.label = lg.name;
    for (const t of lg.teams) {
      const o = document.createElement('option');
      o.value = t.id; o.textContent = `${t.name}  ·  ${t.rating}`;
      og.appendChild(o);
    }
    sel.appendChild(og);
  }
  sel.value = value;
}

function teamCard(el, id) {
  const t = getTeam(id);
  const k = t.home;
  el.innerHTML = `
    <div class="kit" style="--shirt:${k.shirt};--sleeve:${k.sleeve};--shorts:${k.shorts}" data-pattern="${k.pattern}"><i></i><b></b></div>
    <div class="meta"><strong>${t.name}</strong><span>${LEAGUES.find((l) => l.id === t.league).name} · ${t.formation} · OVR ${t.rating}</span>
    <span class="star">${t.players.slice().sort((a, b) => (b.a.sho + b.a.dri) - (a.a.sho + a.a.dri))[0].name} · ${t.players.find((p) => p.pos === 'GK').name} (GK)</span></div>`;
}

function setupSelectScreen() {
  const home = $('#sel-home'), away = $('#sel-away');
  fillTeamSelect(home, local.get('ft.home') || 'arf');
  fillTeamSelect(away, local.get('ft.away') || 'lvh');
  const upd = () => { teamCard($('#card-home'), home.value); teamCard($('#card-away'), away.value); };
  home.onchange = away.onchange = upd;
  upd();
  const diff = $('#sel-diff');
  diff.innerHTML = DIFFICULTY.map((d, i) => `<option value="${i}">${d}</option>`).join('');
  diff.value = local.get('ft.diff') || '1';
  const mins = $('#sel-mins');
  mins.innerHTML = MATCH_MINUTES.map((m) => `<option value="${m}">${m} minutes</option>`).join('');
  mins.value = local.get('ft.mins') || '6';
}

function setupControlsScreen() {
  const lay = $('#sel-layout');
  lay.innerHTML = Object.entries(LAYOUTS).map(([id, l]) => `<option value="${id}">${l.label}</option>`).join('');
  lay.value = input.layoutId;
  const draw = () => {
    $('#controls-table').innerHTML = `<tr><th>Action (attack · defence)</th><th>Keyboard</th><th>Pad</th></tr>` +
      controlsHelp(input.layoutId).map(([a, k, p]) => `<tr><td>${a}</td><td><kbd>${k}</kbd></td><td><kbd>${p}</kbd></td></tr>`).join('');
  };
  lay.onchange = () => { input.setLayout(lay.value); draw(); };
  draw();
}

// --- Interpolation -----------------------------------------------------------------------------
function lerpState(a, b, t) {
  if (!a || a.phase !== b.phase) return b;
  const out = { ...b, players: b.players.map((p, i) => {
    const q = a.players[i];
    if (Math.abs(q.x - p.x) > 4 || Math.abs(q.y - p.y) > 4) return p;
    return { ...p, x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t, face: q.face + normAng(p.face - q.face) * t };
  }) };
  const ba = a.ball, bb = b.ball;
  if (Math.abs(ba.x - bb.x) < 4 && Math.abs(ba.y - bb.y) < 4) {
    out.ball = { x: ba.x + (bb.x - ba.x) * t, y: ba.y + (bb.y - ba.y) * t, z: ba.z + (bb.z - ba.z) * t };
  }
  return out;
}

const KEYNAME = (btn) => (input.layout.btn[btn] || [''])[0].replace('Key', '').replace('Left', '');
function restartHint(s, seat) {
  const isPhase = s.phase === PHASE.RESTART || s.phase === PHASE.KICKOFF;
  if (!isPhase) return null;
  const k = (b, sym) => `${sym} ${KEYNAME(b)}`;
  if (s.restartTeam !== seat) return s.restartType === 'penalty' ? 'Penalty against you — hold ↑ or ↓ to pick the keeper\'s dive' : null;
  switch (s.restartType) {
    case 'kickoff': return `Kick-off — ${k(BTN.PASS, '✕')} pass`;
    case 'throw': return `Throw-in — aim, then ${k(BTN.PASS, '✕')} short · ${k(BTN.LOB, '○')} long`;
    case 'corner': return `Corner — ${k(BTN.LOB, '○')} cross (power: near → far post) · ${k(BTN.PASS, '✕')} short`;
    case 'goalkick': return `Goal kick — ${k(BTN.PASS, '✕')} short · ${k(BTN.LOB, '○')} long`;
    case 'freekick': return `Free kick — ${k(BTN.SHOOT, '□')} shoot · ${k(BTN.PASS, '✕')} pass · ${k(BTN.LOB, '○')} lofted`;
    case 'penalty': return `Penalty — hold ↑/↓ to aim, ${k(BTN.SHOOT, '□')} shoot (don't overhit)`;
    default: return null;
  }
}

function gaugeAllowed(s, seat) {
  const c = s.cursors[seat];
  if (c < 0) return false;
  if (s.owner === c) return true;
  if ((s.phase === PHASE.RESTART || s.phase === PHASE.KICKOFF) && s.restartTeam === seat) return true;
  return s.owner < 0 && s.receiver === c;
}

// While ✕ is held with the ball, the teammate the pass will go to (same rule as the simulation:
// nearest in the stick direction on a tap, one further along for each step of hold time).
// A ✕ hold that started while you didn't have the ball (pressing) won't pass when let go, so it
// shows no target either.
let passHoldStale = false, passWasHeld = false;
function passTarget(s, seat, setup, inp, now) {
  const c = s.cursors[seat];
  const held = !!input.held[BTN.PASS];
  if (held && !passWasHeld) passHoldStale = c < 0 || s.owner !== c;
  passWasHeld = held;
  if (c < 0 || s.owner !== c || !held || passHoldStale) return -1;
  const me = s.players[c];
  const list = passCandidates(s.players.map((p, i) => ({
    id: i, team: i < 11 ? 0 : 1, x: p.x, y: p.y, down: p.anim === ANIM.DOWN,
    gk: setup.teams[i < 11 ? 0 : 1].players[i % 11].pos === 'GK',
  })), { id: c, team: c < 11 ? 0 : 1, x: me.x, y: me.y }, passAngle(me.face, inp.mx, inp.my));
  if (!list.length) return -1;
  return list[Math.min(passRank((now - input.downAt[BTN.PASS]) / 1000), list.length - 1)].id;
}

// While △ is held with the ball: the runner the through ball will go in front of.
function throughTarget(s, seat, setup, inp) {
  const c = s.cursors[seat];
  if (c < 0 || s.owner !== c || !(input.held[BTN.THROUGH] || input.held[BTN.SWITCH])) return -1; // △, or L1 (who'll make the run)
  const me = s.players[c];
  const team = c < 11 ? 0 : 1;
  const dir = team === 0 ? s.dir0 : -s.dir0;
  const players = s.players.map((p, i) => ({
    id: i, team: i < 11 ? 0 : 1, x: p.x, y: p.y, vx: velTrack.vel ? velTrack.vel[i][0] : 0, vy: velTrack.vel ? velTrack.vel[i][1] : 0,
    down: p.anim === ANIM.DOWN, gk: setup.teams[i < 11 ? 0 : 1].players[i % 11].pos === 'GK',
  }));
  const power = Math.min(1, (performance.now() - input.downAt[BTN.THROUGH]) / 1000 / CHARGE_FULL[BTN.THROUGH]);
  return throughCandidate(players, { id: c, team, x: me.x, y: me.y }, dir, passAngle(me.face, inp.mx || 0, inp.my || 0), power);
}

// Where the shot will go while □ is held: the same cone the simulation reads on release.
function shotAim(s, seat, inp) {
  const c = s.cursors[seat];
  if (c < 0 || s.owner !== c || !input.held[BTN.SHOOT]) return null;
  const me = s.players[c];
  const dir = c < 11 ? s.dir0 : -s.dir0;
  return { x: dir * PITCH.HL, y: shotAimY(dir, s.ball.x, s.ball.y, inp.mx || 0, inp.my || 0, me.face) };
}

// Where a cross will come down: shown at corners all the time, and in the crossing zones while ○
// is held. Short press = near post, past the halfway mark of the gauge = back post (the same
// rule and the same aim the simulation uses on release). Velocities are estimated from frame to
// frame, since snapshots carry positions only.
const velTrack = { pos: null, vel: null };
function trackVel(s, dt) {
  const pos = s.players.map((p) => [p.x, p.y]);
  if (!velTrack.pos || dt <= 0 || dt > 0.2) velTrack.vel = pos.map(() => [0, 0]);
  else {
    velTrack.vel = pos.map((q, i) => {
      const vx = (q[0] - velTrack.pos[i][0]) / dt, vy = (q[1] - velTrack.pos[i][1]) / dt;
      const o = velTrack.vel[i];
      return Math.hypot(vx, vy) > 14 ? o : [o[0] * 0.8 + vx * 0.2, o[1] * 0.8 + vy * 0.2];
    });
  }
  velTrack.pos = pos;
}
function crossReticle(s, seat, setup, inp, now) {
  const c = s.cursors[seat];
  if (c < 0 || s.owner !== c) return null;
  const me = s.players[c];
  const team = c < 11 ? 0 : 1;
  const dir = team === 0 ? s.dir0 : -s.dir0;
  if (!isCrossSpot(dir, me.x, me.y)) return null;
  const held = !!input.held[BTN.LOB];
  if (!held && s.restartType !== 'corner') return null;
  const power = held ? Math.min(1, (now - input.downAt[BTN.LOB]) / 1000 / CHARGE_FULL[BTN.LOB]) : 0;
  const far = power >= CROSS_FAR_POWER;
  const mates = [];
  for (let i = team * 11; i < team * 11 + 11; i++) {
    if (i === c) continue;
    const p = s.players[i], v = velTrack.vel ? velTrack.vel[i] : [0, 0];
    mates.push({ id: i, x: p.x, y: p.y, vx: v[0], vy: v[1], down: p.anim === ANIM.DOWN, gk: setup.teams[team].players[i % 11].pos === 'GK' });
  }
  const a = crossAim(dir, s.ball.x, s.ball.y, far, inp.my || 0, mates);
  return { x: a.x, y: a.y, far, mate: a.best };
}

function excitement(s) {
  return Math.max(0, (Math.abs(s.ball.x) - 25) / 27);
}

// --- Local game (vs CPU) -----------------------------------------------------------------------
class LocalGame {
  constructor(opts) {
    this.opts = opts;
    this.match = new Match({ ...opts, humans: [true, false] });
    this.setup = this.match.setupInfo();
    renderer.setSetup(this.setup);
    this.cur = decodeSnapshot(encodeSnapshot(this.match, []));
    this.prev = null;
    this.acc = 0;
    this.pendingEv = [];
    this.paused = false;
    this.endT = 0;
    this.snapCam = true;
  }

  frame(dt, now) {
    const inp = input.poll(now);
    if (input.pauseRequested) { input.pauseRequested = false; if (!this.match.finished) this.setPaused(!this.paused); }
    if (!this.paused) {
      this.pendingEv.push(...inp.ev);
      this.acc += dt;
      let steps = 0;
      while (this.acc >= DT && steps < 6) {
        const m = this.match;
        m.events.length = 0;
        m.step([{ mx: inp.mx, my: inp.my, held: inp.held, ev: this.pendingEv }, null]);
        this.pendingEv = [];
        for (const e of m.events) { audio.play(e); renderer.onEvent(e); }
        this.prev = this.cur;
        this.cur = decodeSnapshot(encodeSnapshot(m, []));
        this.acc -= DT; steps++;
      }
      if (steps === 6) this.acc = 0;
    }
    const view = lerpState(this.prev, this.cur, Math.min(1, this.acc / DT));
    audio.setExcitement(excitement(view));
    renderer.frame(view, dt, {
      mySeat: 0, humans: [true, false], snapCamera: this.snapCam,
      gauge: gaugeAllowed(view, 0) ? input.gauge(now) : null,
      passTarget: (trackVel(view, dt), Math.max(passTarget(view, 0, this.setup, inp, now), throughTarget(view, 0, this.setup, inp))),
      shotAim: shotAim(view, 0, inp),
      crossAim: crossReticle(view, 0, this.setup, inp, now),
      hint: restartHint(view, 0), status: this.opts.diffLabel,
    });
    this.snapCam = false;
    if (this.match.finished) {
      this.endT += dt;
      if (this.endT > 0.8 && !this.shown) { this.shown = true; showResult(this.match.summary(), this.setup, 0, 'local'); }
    }
  }

  setPaused(p) {
    this.paused = p;
    if (p) { show('pause'); $('#pause-leave').textContent = 'Quit to menu'; } else show(null);
  }

  rematch() { return new LocalGame(this.opts); }
}

// --- Online game -------------------------------------------------------------------------------
class OnlineGame {
  constructor(start) {
    this.setup = start.setup;
    this.seat = start.seat;
    renderer.setSetup(this.setup);
    this.buf = [];
    this.offset = null;
    this.lastSend = 0;
    this.lastKey = '';
    this.snapCam = true;
    this.peerAway = false;
  }

  onSnap(raw) {
    const s = decodeSnapshot(raw);
    const now = performance.now();
    const sample = s.tick - now * 0.06;
    if (this.offset === null || Math.abs(sample - this.offset) > 30) this.offset = sample;
    else this.offset += (sample - this.offset) * (sample > this.offset ? 0.15 : 0.03);
    this.buf.push(s);
    if (this.buf.length > 40) this.buf.shift();
    for (const e of s.events) { audio.play(e); renderer.onEvent(e); }
  }

  frame(dt, now) {
    const inp = input.poll(now);
    if (input.pauseRequested) { input.pauseRequested = false; show($('#scr-pause').hidden ? 'pause' : null); $('#pause-leave').textContent = 'Leave match'; }
    const key = `${inp.mx},${inp.my},${inp.held}`;
    if (inp.ev.length || key !== this.lastKey || now - this.lastSend > 100) {
      net.send({ t: 'in', i: [inp.mx, inp.my, inp.held], e: inp.ev });
      this.lastKey = key; this.lastSend = now;
    }
    if (!this.buf.length) return;
    const renderTick = now * 0.06 + this.offset - 5;
    let a = this.buf[0], b = this.buf[this.buf.length - 1];
    for (let i = this.buf.length - 1; i > 0; i--) {
      if (this.buf[i - 1].tick <= renderTick) { a = this.buf[i - 1]; b = this.buf[i]; break; }
    }
    const t = b.tick === a.tick ? 1 : Math.max(0, Math.min(1, (renderTick - a.tick) / (b.tick - a.tick)));
    const view = lerpState(a, b, t);
    audio.setExcitement(excitement(view));
    renderer.frame(view, dt, {
      mySeat: this.seat, humans: [true, true], snapCamera: this.snapCam,
      gauge: gaugeAllowed(view, this.seat) ? input.gauge(now) : null,
      passTarget: (trackVel(view, dt), Math.max(passTarget(view, this.seat, this.setup, inp, now), throughTarget(view, this.seat, this.setup, inp))),
      shotAim: shotAim(view, this.seat, inp),
      crossAim: crossReticle(view, this.seat, this.setup, inp, now),
      hint: this.peerAway ? 'Opponent disconnected — match paused while they reconnect' : restartHint(view, this.seat),
      status: `Online · ${Math.round(net.rtt)} ms · you are ${this.seat === 0 ? 'blue' : 'red'} cursor`,
    });
    this.snapCam = false;
  }
}

// --- Results -----------------------------------------------------------------------------------
function showResult(summary, setup, mySeat, mode) {
  const [h, a] = setup.teams;
  const row = (label, k, fmt = (v) => v) => `<tr><td>${fmt(summary.teams[0][k])}</td><th>${label}</th><td>${fmt(summary.teams[1][k])}</td></tr>`;
  const scorers = (t) => summary.goals.filter((g) => g.team === t).map((g) => `${g.name}${g.og ? ' (OG)' : ''} ${g.minute}'`).join('<br>') || '&nbsp;';
  $('#result-body').innerHTML = `
    <div class="final"><span style="--c:${h.kit.shirt}">${h.name}</span><strong>${summary.score[0]} – ${summary.score[1]}</strong><span style="--c:${a.kit.shirt}">${a.name}</span></div>
    <div class="scorers"><div>${scorers(0)}</div><div>${scorers(1)}</div></div>
    <table class="stats">
      ${row('Possession', 'possession', (v) => `${v}%`)}
      ${row('Shots', 'shots')}${row('On target', 'onTarget')}
      ${row('Passes', 'passes')}
      <tr><td>${pct(summary.teams[0])}</td><th>Pass accuracy</th><td>${pct(summary.teams[1])}</td></tr>
      ${row('Tackles won', 'tackles')}${row('Fouls', 'fouls')}${row('Corners', 'corners')}${row('Offsides', 'offsides')}
    </table>`;
  $('#result-rematch').dataset.mode = mode;
  show('result');
  function pct(t) { return t.passes ? `${Math.round((t.passesDone / t.passes) * 100)}%` : '–'; }
  void mySeat;
}

// --- Online lobby ------------------------------------------------------------------------------
let lobby = null;
function startOnline(roomId = null) {
  if (net) net.close();
  lobby = null;
  $('#online-status').textContent = roomId ? 'Joining match…' : 'Creating match…';
  $('#online-link-row').hidden = true;
  $('#online-seats').innerHTML = '';
  show('online');
  net = new Net({
    onMessage: onNetMessage,
    onStatus: (t) => { $('#online-status').textContent = t; },
    onError: (t) => notice('Online play', t),
  });
  net.connect(roomId);
}

function onNetMessage(m) {
  switch (m.t) {
    case 'joined': {
      const url = new URL(location.href);
      url.search = `?room=${m.room}`;
      history.replaceState(null, '', url);
      $('#online-link').value = url.toString();
      $('#online-link-row').hidden = false;
      break;
    }
    case 'lobby': lobby = m; renderLobby(); break;
    case 'start':
      game = new OnlineGame(m);
      show(null);
      break;
    case 's': if (game instanceof OnlineGame) game.onSnap(m); break;
    case 'peer':
      if (game instanceof OnlineGame) game.peerAway = m.state === 'left';
      else if (lobby) $('#online-status').textContent = m.state === 'left' ? 'Opponent left the lobby.' : 'Opponent is back.';
      break;
    case 'end':
      if (m.summary && m.setup) setTimeout(() => showResult(m.summary, m.setup, lobby ? lobby.you : 0, 'online'), m.reason === 'fulltime' ? 2500 : 0);
      if (m.reason === 'abandoned') $('#online-status').textContent = 'Opponent did not come back — match abandoned.';
      break;
    case 'error': notice('Online play', m.msg); break;
    default: break;
  }
}

function renderLobby() {
  const L = lobby;
  const you = L.you;
  const names = ['Home', 'Away'];
  $('#online-seats').innerHTML = L.seats.map((s, i) => `
    <div class="seat ${i === you ? 'me' : ''}">
      <h3>${i === you ? 'You' : 'Opponent'} <small>${names[i]} · ${i === 0 ? 'blue' : 'red'} cursor</small></h3>
      ${!s.present ? '<p class="muted">Waiting for your friend to open the link…</p>'
        : `${i === you ? `<select data-seat-team>${''}</select>` : ''}<div class="card" data-card="${i}"></div>
           <p class="${s.ready ? 'ok' : 'muted'}">${!s.connected ? 'Reconnecting…' : s.ready ? 'Ready' : 'Not ready'}</p>`}
    </div>`).join('');
  const sel = $('[data-seat-team]');
  if (sel) { fillTeamSelect(sel, L.seats[you].team); sel.onchange = () => net.send({ t: 'team', id: sel.value }); }
  L.seats.forEach((s, i) => { const el = $(`[data-card="${i}"]`); if (el && s.present) teamCard(el, s.team); });
  const mins = $('#online-mins');
  mins.innerHTML = MATCH_MINUTES.map((x) => `<option value="${x}">${x} minutes</option>`).join('');
  mins.value = String(L.settings.minutes);
  mins.disabled = you !== 0;
  mins.onchange = () => net.send({ t: 'settings', minutes: Number(mins.value) });
  const me = L.seats[you];
  const ready = $('#online-ready');
  ready.textContent = me && me.ready ? 'Not ready' : 'Ready';
  ready.disabled = !L.seats[1 - you].present;
  ready.onclick = () => net.send({ t: 'ready', v: !(me && me.ready) });
  $('#online-status').textContent = !L.seats[1 - you].present ? 'Send the link to a friend. The match starts when you are both ready.'
    : L.state === 'ended' ? 'Pick teams for the rematch.' : 'Pick your team and press Ready.';
}

function notice(title, text) {
  $('#notice-title').textContent = title;
  $('#notice-text').textContent = text;
  show('notice');
}

function leaveGame() {
  game = null;
  if (net) { net.close(); net = null; }
  const url = new URL(location.href);
  if (url.searchParams.has('room')) { url.search = ''; history.replaceState(null, '', url); }
  show('main');
}

// --- Wiring ------------------------------------------------------------------------------------
$('#btn-cpu').onclick = () => { setupSelectScreen(); show('select'); };
$('#btn-online').onclick = () => {
  if (STANDALONE || !Net.available()) {
    notice('Online play', 'This copy of the game has no server behind it, so it plays the CPU only. To play a friend, run the game server on your computer or host it online: see "Play a friend online" in the README.');
    return;
  }
  startOnline();
};
$('#btn-controls').onclick = () => { setupControlsScreen(); show('controls'); };
$('#btn-mute').onclick = () => { audio.unlock(); audio.setMuted(!audio.muted); $('#btn-mute').textContent = audio.muted ? 'Sound: off' : 'Sound: on'; };
$('#btn-mute').textContent = audio.muted ? 'Sound: off' : 'Sound: on';
for (const b of document.querySelectorAll('[data-back]')) b.onclick = () => { if (net && !game) { net.close(); net = null; leaveGame(); } else show('main'); };
$('#btn-kickoff').onclick = () => {
  const home = $('#sel-home').value, away = $('#sel-away').value;
  const difficulty = Number($('#sel-diff').value), minutes = Number($('#sel-mins').value);
  local.set('ft.home', home); local.set('ft.away', away);
  local.set('ft.diff', difficulty); local.set('ft.mins', minutes);
  audio.unlock();
  game = new LocalGame({ home, away, difficulty, minutes, diffLabel: `vs CPU · ${DIFFICULTY[difficulty]}` });
  show(null);
};
$('#online-copy').onclick = async () => {
  const v = $('#online-link').value;
  try { await navigator.clipboard.writeText(v); $('#online-copy').textContent = 'Copied!'; } catch { $('#online-link').select(); }
  setTimeout(() => { $('#online-copy').textContent = 'Copy link'; }, 1500);
};
$('#online-leave').onclick = leaveGame;
$('#pause-resume').onclick = () => { if (game instanceof LocalGame) game.setPaused(false); else show(null); };
$('#pause-leave').onclick = leaveGame;
$('#result-rematch').onclick = () => {
  if (game instanceof LocalGame) { game = game.rematch(); show(null); }
  else if (net) { net.send({ t: 'rematch' }); game = null; show('online'); }
};
$('#result-menu').onclick = leaveGame;
$('#notice-ok').onclick = leaveGame;

// --- Main loop -----------------------------------------------------------------------------------
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (game) game.frame(dt, now);
  else drawAttract(dt);
}

// A CPU-vs-CPU match plays behind the menus.
let attract = null;
function drawAttract(dt) {
  if (!attract) {
    attract = new Match({ home: 'mca', away: 'nwr', minutes: 10, humans: [false, false], difficulty: 1 });
    renderer.setSetup(attract.setupInfo());
    attract.acc = 0;
  }
  attract.acc += dt;
  while (attract.acc >= DT) { attract.events.length = 0; attract.step(); attract.acc -= DT; }
  if (attract.finished) attract = null;
  else renderer.frame(decodeSnapshot(encodeSnapshot(attract, [])), dt, { mySeat: null, humans: [false, false] });
}

const params = new URLSearchParams(location.search);
if (params.get('room') && !STANDALONE && Net.available()) startOnline(params.get('room').toUpperCase());
else show('main');
requestAnimationFrame(loop);

// Exposed for automated tests.
window.__ft = { get game() { return game; }, input, renderer, audio };
