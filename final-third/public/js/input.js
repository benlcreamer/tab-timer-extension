// Keyboard + gamepad input. Produces per-frame input frames for the simulation:
//   { mx, my, held: bitmask, ev: [[btn, 0=down|1=up, power]] }
// Power gauges are measured here, on the player's own machine, so the gauge is instant even online.

import { BTN, BTN_COUNT, CHARGE_FULL } from '../shared/constants.js';
import { local } from './store.js';

export const LAYOUTS = {
  wasd: {
    label: 'WASD + IJKL',
    move: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] },
    // Face buttons mirror the pad: K bottom (✕), L right (○), J left (□), I top (△)
    btn: { [BTN.PASS]: ['KeyK'], [BTN.LOB]: ['KeyL'], [BTN.SHOOT]: ['KeyJ'], [BTN.THROUGH]: ['KeyI'], [BTN.SWITCH]: ['KeyU', 'KeyQ'], [BTN.SPRINT]: ['ShiftLeft', 'Space'], [BTN.R1]: ['KeyO'] },
    // Right stick: tap a direction to knock the ball ahead that way.
    knock: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] },
  },
  arrows: {
    label: 'Arrows + ASDW',
    move: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] },
    btn: { [BTN.PASS]: ['KeyS'], [BTN.LOB]: ['KeyD'], [BTN.SHOOT]: ['KeyA'], [BTN.THROUGH]: ['KeyW'], [BTN.SWITCH]: ['KeyQ'], [BTN.SPRINT]: ['ShiftLeft'], [BTN.R1]: ['KeyE'] },
    knock: { up: ['KeyI'], down: ['KeyK'], left: ['KeyJ'], right: ['KeyL'] },
  },
};

// Standard Gamepad mapping (DualShock / DualSense / Xbox): 0 ✕/A, 1 ○/B, 2 □/X, 3 △/Y, 4 L1, 5 R1, 7 R2.
// Sprint is R2 only; R1 is the chip-shot modifier.
const PAD_BTN = { [BTN.PASS]: [0], [BTN.LOB]: [1], [BTN.SHOOT]: [2], [BTN.THROUGH]: [3], [BTN.SWITCH]: [4], [BTN.SPRINT]: [7], [BTN.R1]: [5] };

export class InputController {
  constructor() {
    this.layoutId = local.get('ft.layout') || 'wasd';
    this.keys = new Set();
    this.tapped = new Set(); // keys pressed since the last poll, so a press and release inside one frame still counts
    this.held = new Array(BTN_COUNT).fill(false);
    this.downAt = new Array(BTN_COUNT).fill(0);
    this.queue = [];
    this.touch = { mx: 0, my: 0, btn: new Array(BTN_COUNT).fill(false), tap: new Array(BTN_COUNT).fill(false), knock: false }; // fed by TouchPad
    this.rsMag = 0; // right stick, for flicks
    this.pauseRequested = false;
    this.enabled = true;
    this.padIndex = -1;
    this.lastPadPause = false;
    this._kd = (e) => this.onKey(e, true);
    this._ku = (e) => this.onKey(e, false);
    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);
    window.addEventListener('blur', () => this.releaseAll());
    window.addEventListener('gamepadconnected', (e) => { if (this.padIndex < 0) this.padIndex = e.gamepad.index; });
    window.addEventListener('gamepaddisconnected', (e) => { if (this.padIndex === e.gamepad.index) this.padIndex = -1; });
  }

  get layout() { return LAYOUTS[this.layoutId] || LAYOUTS.wasd; }

  setLayout(id) {
    if (!LAYOUTS[id]) return;
    this.layoutId = id;
    local.set('ft.layout', id);
    this.releaseAll();
  }

  onKey(e, down) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (e.code === 'Escape' || e.code === 'KeyP') { if (down && !e.repeat) this.pauseRequested = true; return; }
    const L = this.layout;
    let mine = false;
    for (const k of Object.values(L.move)) if (k.includes(e.code)) mine = true;
    for (const k of Object.values(L.btn)) if (k.includes(e.code)) mine = true;
    for (const k of Object.values(L.knock || {})) if (k.includes(e.code)) mine = true;
    if (!mine) return;
    if (this.enabled) e.preventDefault();
    if (down) { this.keys.add(e.code); if (this.enabled) this.tapped.add(e.code); } else this.keys.delete(e.code);
  }

  releaseAll() { this.keys.clear(); this.tapped.clear(); this.touch.btn.fill(false); this.touch.tap.fill(false); }

  pad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    if (this.padIndex >= 0 && pads[this.padIndex]) return pads[this.padIndex];
    for (const p of pads) if (p && p.connected) { this.padIndex = p.index; return p; }
    return null;
  }

  // Call once per rendered frame. Returns the frame to feed the sim (events drained).
  poll(now = performance.now()) {
    const L = this.layout;
    const any = (codes) => codes.some((c) => this.keys.has(c));
    let mx = (any(L.move.right) ? 1 : 0) - (any(L.move.left) ? 1 : 0);
    let my = (any(L.move.down) ? 1 : 0) - (any(L.move.up) ? 1 : 0);
    const pad = this.pad();
    const padDown = (i) => !!(pad && pad.buttons[i] && pad.buttons[i].pressed);
    if (pad) {
      const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
      const mag = Math.hypot(ax, ay);
      if (mag > 0.22) { mx = ax; my = ay; }
      if (padDown(14)) mx = -1; if (padDown(15)) mx = 1;
      if (padDown(12)) my = -1; if (padDown(13)) my = 1;
      const pause = padDown(9);
      if (pause && !this.lastPadPause) this.pauseRequested = true;
      this.lastPadPause = pause;
    }
    if (this.touch.mx || this.touch.my) { mx = this.touch.mx; my = this.touch.my; }
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }

    let heldMask = 0;
    for (let b = 0; b < BTN_COUNT; b++) {
      const tap = (L.btn[b] || []).some((c) => this.tapped.has(c)) || this.touch.tap[b];
      const isDown = this.enabled && (tap || any(L.btn[b] || []) || (PAD_BTN[b] || []).some(padDown) || this.touch.btn[b]);
      if (isDown && !this.held[b]) { this.held[b] = true; this.downAt[b] = now; this.queue.push([b, 0, 0]); }
      else if (!isDown && this.held[b]) {
        this.held[b] = false;
        const power = Math.min(1, (now - this.downAt[b]) / 1000 / CHARGE_FULL[b]);
        this.queue.push([b, 1, Math.round(power * 1000) / 1000]);
      }
      if (this.held[b]) heldMask |= 1 << b;
    }
    // Knock-on: a flick of the right stick, a newly pressed knock key (with any others held for
    // diagonals), or the touch button (the way you're steering, else the way he faces).
    if (this.enabled) {
      let kdir = null;
      const K = L.knock;
      if (K && Object.values(K).some((codes) => codes.some((c) => this.tapped.has(c)))) {
        const kx = (any(K.right) || K.right.some((c) => this.tapped.has(c)) ? 1 : 0) - (any(K.left) || K.left.some((c) => this.tapped.has(c)) ? 1 : 0);
        const ky = (any(K.down) || K.down.some((c) => this.tapped.has(c)) ? 1 : 0) - (any(K.up) || K.up.some((c) => this.tapped.has(c)) ? 1 : 0);
        if (kx || ky) kdir = Math.atan2(ky, kx);
      }
      if (pad) {
        const rx = pad.axes[2] || 0, ry = pad.axes[3] || 0, rm = Math.hypot(rx, ry);
        if (rm > 0.7 && this.rsMag < 0.45) kdir = Math.atan2(ry, rx);
        this.rsMag = rm;
      }
      if (kdir != null) this.queue.push([BTN.KNOCK, 0, Math.round((((kdir / (2 * Math.PI)) % 1) + 1) % 1 * 1000) / 1000]);
      else if (this.touch.knock) {
        if (Math.hypot(mx, my) > 0.3) this.queue.push([BTN.KNOCK, 0, Math.round((((Math.atan2(my, mx) / (2 * Math.PI)) % 1) + 1) % 1 * 1000) / 1000]);
        else this.queue.push([BTN.KNOCK, 1, 0]);
      }
    }
    this.touch.knock = false;
    this.tapped.clear(); this.touch.tap.fill(false);
    const ev = this.queue;
    this.queue = [];
    if (!this.enabled) { mx = 0; my = 0; }
    return { mx: Math.round(mx * 100) / 100, my: Math.round(my * 100) / 100, held: heldMask, ev };
  }

  // The gauge currently charging (most recently pressed kick button), for the HUD. The short
  // pass (✕) has no gauge: its target and pace come from the stick and the distance.
  gauge(now = performance.now()) {
    let best = -1, at = -1;
    for (const b of [BTN.LOB, BTN.SHOOT, BTN.THROUGH]) {
      if (this.held[b] && this.downAt[b] > at) { at = this.downAt[b]; best = b; }
    }
    if (best < 0) return null;
    return { btn: best, power: Math.min(1, (now - at) / 1000 / CHARGE_FULL[best]) };
  }

  hasPad() { return !!this.pad(); }
}

export function controlsHelp(layoutId) {
  const L = LAYOUTS[layoutId] || LAYOUTS.wasd;
  const k = (b) => (L.btn[b] || []).map((c) => c.replace('Key', '').replace('Left', '').replace('Arrow', '')).join(' / ');
  const mv = layoutId === 'arrows' ? 'Arrow keys' : 'W A S D';
  return [
    ['Move', mv, 'Left stick'],
    ['Pass: tap = nearest, hold = further  ·  Pressure', k(BTN.PASS), '✕'],
    ['Lofted pass / Cross (short = near post, long = back post)  ·  Slide tackle', k(BTN.LOB), '○'],
    ['Shoot (hold for power, stick aims)  ·  + R1 chip shot  ·  Teammate pressure', k(BTN.SHOOT), '□'],
    ['Chip-shot modifier (hold with □)', k(BTN.R1), 'R1'],
    ['Through ball  ·  + L1 chipped  ·  Keeper rush', k(BTN.THROUGH), '△'],
    ['Switch player  ·  on the ball: call a run  ·  + ✕ one-two', k(BTN.SWITCH), 'L1'],
    ['Knock it ahead and run onto it', (L.knock ? [L.knock.up, L.knock.left, L.knock.down, L.knock.right].map((c) => c[0].replace('Key', '').replace('Arrow', '')).join(' ') : ''), 'R stick flick'],
    ['Sprint', k(BTN.SPRINT), 'R2'],
    ['Pause', 'Esc / P', 'Options'],
  ];
}
