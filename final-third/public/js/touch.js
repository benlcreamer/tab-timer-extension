// On-screen controls for phones and tablets: a floating stick under the left thumb and
// PlayStation-style buttons under the right. They feed the same InputController as keys and pads.
import { BTN } from '../shared/constants.js';

const FACE = [
  { b: BTN.THROUGH, label: '△', cls: 'tri', name: 'Through ball' },
  { b: BTN.LOB, label: '○', cls: 'cir', name: 'Lob or cross' },
  { b: BTN.PASS, label: '✕', cls: 'crs', name: 'Pass' },
  { b: BTN.SHOOT, label: '□', cls: 'sqr', name: 'Shoot' },
];
const RADIUS = 52; // px of thumb travel for full stick deflection

export class TouchPad {
  constructor(input, renderer) {
    this.input = input;
    this.renderer = renderer;
    this.on = false;
    const el = document.createElement('div');
    el.id = 'touchpad';
    el.innerHTML = `
      <div class="tp-zone"><div class="tp-base"></div><div class="tp-knob"></div></div>
      <div class="tp-face">${FACE.map((f) => `<button class="tp-btn ${f.cls}" data-b="${f.b}" aria-label="${f.name}">${f.label}</button>`).join('')}</div>
      <button class="tp-btn tp-sh l1" data-b="${BTN.SWITCH}" aria-label="Switch player">L1</button>
      <button class="tp-btn tp-sh r1" data-b="${BTN.SPRINT}" aria-label="Sprint">R2</button>
      <button class="tp-btn tp-sh rmod" data-b="${BTN.R1}" aria-label="Chip shot (hold with shoot)">R1</button>
      <button class="tp-btn tp-sh knock" aria-label="Knock the ball ahead">⇥</button>
      <button class="tp-pause" aria-label="Pause">❚❚</button>
      <div class="tp-rotate">Turn your phone sideways for a wider view</div>`;
    document.body.appendChild(el);
    this.el = el;

    const zone = el.querySelector('.tp-zone');
    const base = el.querySelector('.tp-base');
    const knob = el.querySelector('.tp-knob');
    let id = null, ox = 0, oy = 0;
    const place = (n, x, y) => { n.style.left = `${x}px`; n.style.top = `${y}px`; };
    const reset = () => {
      id = null; input.touch.mx = 0; input.touch.my = 0;
      zone.classList.remove('active');
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId; zone.setPointerCapture(id);
      const r = zone.getBoundingClientRect();
      ox = e.clientX - r.left; oy = e.clientY - r.top;
      place(base, ox, oy); place(knob, ox, oy);
      zone.classList.add('active');
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const r = zone.getBoundingClientRect();
      let dx = e.clientX - r.left - ox, dy = e.clientY - r.top - oy;
      const d = Math.hypot(dx, dy);
      if (d > RADIUS) { dx *= RADIUS / d; dy *= RADIUS / d; }
      place(knob, ox + dx, oy + dy);
      const m = Math.min(1, d / RADIUS);
      input.touch.mx = m < 0.18 ? 0 : (dx / RADIUS);
      input.touch.my = m < 0.18 ? 0 : (dy / RADIUS);
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      zone.addEventListener(t, (e) => { if (e.pointerId === id) reset(); });
    }

    for (const btn of el.querySelectorAll('[data-b]')) {
      const b = Number(btn.dataset.b);
      btn.addEventListener('pointerdown', (e) => {
        btn.setPointerCapture(e.pointerId);
        input.touch.btn[b] = true; input.touch.tap[b] = true; btn.classList.add('down');
        e.preventDefault();
      });
      const up = () => { input.touch.btn[b] = false; btn.classList.remove('down'); };
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(t, up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    el.querySelector('.knock').addEventListener('pointerdown', (e) => { input.touch.knock = true; e.preventDefault(); });
    el.querySelector('.tp-pause').addEventListener('pointerdown', (e) => { input.pauseRequested = true; e.preventDefault(); });

    // Turn on for touch devices, or the first time someone touches the screen.
    if (window.matchMedia && matchMedia('(pointer: coarse)').matches) this.enable();
    window.addEventListener('touchstart', () => this.enable(), { once: true, passive: true });
  }

  enable() {
    if (this.on) return;
    this.on = true;
    document.body.classList.add('touch');
    this.renderer.touch = true;
  }
}
