// Procedural sound: crowd bed, kicks, whistles, post, goal roar. No audio files needed.
import { local } from './store.js';

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = local.get('ft.muted') === '1';
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.ctx.destination);
    this.noise = this.makeNoise();
    this.startCrowd();
  }

  setMuted(m) {
    this.muted = m;
    local.set('ft.muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.8;
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  startCrowd() {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
    this.crowdGain = c.createGain(); this.crowdGain.gain.value = 0.05;
    src.connect(bp); bp.connect(this.crowdGain); this.crowdGain.connect(this.master);
    src.start();
  }

  // 0..1 excitement (ball near a goal) nudges the crowd level.
  setExcitement(x) {
    if (!this.crowdGain) return;
    const t = this.ctx.currentTime;
    this.crowdGain.gain.setTargetAtTime(0.045 + x * 0.06, t, 0.4);
  }

  swell(peak, dur, freq = 900) {
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 0.5;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.1);
  }

  kick(vol = 0.5) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.09);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.14);
    const n = c.createBufferSource(); n.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
    const ng = c.createGain(); ng.gain.setValueAtTime(vol * 0.5, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    n.connect(lp); lp.connect(ng); ng.connect(this.master); n.start(t); n.stop(t + 0.06);
  }

  whistle(blasts = 1, len = 0.28) {
    const c = this.ctx;
    for (let i = 0; i < blasts; i++) {
      const t = c.currentTime + i * (len + 0.12);
      const o1 = c.createOscillator(), o2 = c.createOscillator();
      o1.frequency.value = 2650; o2.frequency.value = 2810;
      const lfo = c.createOscillator(); lfo.frequency.value = 32;
      const lg = c.createGain(); lg.gain.value = 60;
      lfo.connect(lg); lg.connect(o1.frequency); lg.connect(o2.frequency);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
      g.gain.setValueAtTime(0.09, t + len - 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o1.connect(g); o2.connect(g); g.connect(this.master);
      for (const o of [o1, o2, lfo]) { o.start(t); o.stop(t + len + 0.02); }
    }
  }

  post() {
    const c = this.ctx, t = c.currentTime;
    for (const f of [820, 1340, 2110]) {
      const o = c.createOscillator(); o.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.75);
    }
    this.swell(0.12, 1.4, 600);
  }

  play(e) {
    if (!this.ctx || this.muted) return;
    switch (e) {
      case 'kick': this.kick(0.35); break;
      case 'kickHard': this.kick(0.7); break;
      case 'block': case 'tackle': this.kick(0.25); break;
      case 'whistle': this.whistle(1, 0.22); break;
      case 'whistleLong': this.whistle(2, 0.35); break;
      case 'whistleEnd': this.whistle(3, 0.4); break;
      case 'goal': this.swell(0.45, 4.5, 800); this.swell(0.25, 3.5, 1600); break;
      case 'save': this.swell(0.16, 1.6, 500); break;
      case 'post': this.post(); break;
      case 'net': this.kick(0.12); break;
      default: break;
    }
  }
}
