// Procedural stadium sound, synthesised in Web Audio (no recordings). Everything runs through a
// generated stadium reverb. Layers:
//   - crowd bed: a low rumble plus two murmuring "chatter" layers (left and right) whose level
//     drifts at random, so it never sounds like a loop; overall level follows the excitement
//   - crowd events: rhythmic clapping, sung chants (a choir of detuned voices through vowel
//     formants), "ooh" for near misses, boos for fouls, applause for saves and the whistle, and a
//     roar with a sung "ah" for goals
//   - on the pitch: kicks (a thump through the ball's body plus a leather crack that grows with
//     power), first touches, tackles, the net, the post, and a pea whistle with its rattle.
import { local } from './store.js';

const VOWEL = { // formant centres (Hz) and gains
  ah: [[730, 1], [1090, 0.5], [2440, 0.25]],
  oo: [[300, 1], [870, 0.35], [2240, 0.1]],
  oh: [[570, 1], [840, 0.45], [2410, 0.15]],
  eh: [[530, 1], [1840, 0.5], [2480, 0.2]],
};

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = local.get('ft.muted') === '1';
    this.exc = 0;
    this.nextChant = 0;
    this.nextClap = 0;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
    this.master.connect(comp); comp.connect(c.destination);
    // Stadium reverb: a long, dark, diffuse tail.
    this.verb = c.createConvolver();
    this.verb.buffer = this.impulse(2.8, 2.6);
    this.verbIn = c.createGain(); this.verbIn.gain.value = 0.55;
    const vlp = c.createBiquadFilter(); vlp.type = 'lowpass'; vlp.frequency.value = 4200;
    this.verbIn.connect(this.verb); this.verb.connect(vlp); vlp.connect(this.master);
    this.noise = this.makeNoise(false);
    this.brown = this.makeNoise(true);
    this.startCrowd();
    this.timer = setInterval(() => this.tick(), 120);
  }

  setMuted(m) {
    this.muted = m;
    local.set('ft.muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.85;
  }

  makeNoise(brown) {
    const c = this.ctx, len = c.sampleRate * 3;
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
      }
    }
    return buf;
  }

  impulse(sec, decay) {
    const c = this.ctx, len = Math.floor(c.sampleRate * sec);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // A short gap before the tail builds, as off the far stand roof.
        const pre = Math.min(1, i / (c.sampleRate * 0.03));
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * pre;
      }
    }
    return buf;
  }

  out(node, wet = 0.3, pan = 0) {
    let n = node;
    if (pan && this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = pan; n.connect(p); n = p; }
    n.connect(this.master);
    if (wet > 0) { const g = this.ctx.createGain(); g.gain.value = wet; n.connect(g); g.connect(this.verbIn); }
  }

  src(buf, loop = false, offset = Math.random() * 2) {
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop;
    s.start(this.ctx.currentTime, loop ? offset : 0);
    return s;
  }

  // --- Crowd bed -----------------------------------------------------------------------------
  startCrowd() {
    const c = this.ctx;
    // Rumble: the mass of the crowd, felt more than heard.
    const rum = this.src(this.brown, true);
    const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 260;
    this.rumble = c.createGain(); this.rumble.gain.value = 0.25;
    rum.connect(rlp); rlp.connect(this.rumble); this.out(this.rumble, 0.2);
    // Chatter: two murmuring layers, left and right, each wandering in level and colour.
    this.chatter = [];
    for (const pan of [-0.6, 0.6]) {
      const s = this.src(this.noise, true);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.9;
      const bp2 = c.createBiquadFilter(); bp2.type = 'peaking'; bp2.frequency.value = 2200; bp2.gain.value = -6;
      const g = c.createGain(); g.gain.value = 0.05;
      s.connect(bp); bp.connect(bp2); bp2.connect(g); this.out(g, 0.5, pan);
      this.chatter.push({ g, bp });
    }
    this.bed = c.createGain(); this.bed.gain.value = 1; // not used for routing; level tracked in exc
  }

  // Excitement 0..1 (the ball near a goal): the crowd leans in.
  setExcitement(x) {
    this.exc = this.exc * 0.9 + x * 0.1;
  }

  // Periodic: drift the murmur, and now and then start clapping or a chant.
  tick() {
    if (!this.ctx || this.muted) return;
    const c = this.ctx, t = c.currentTime;
    const e = this.exc;
    for (const ch of this.chatter) {
      const lvl = (0.035 + e * 0.05) * (0.75 + Math.random() * 0.5);
      ch.g.gain.setTargetAtTime(lvl, t, 0.35);
      ch.bp.frequency.setTargetAtTime(750 + Math.random() * 400 + e * 300, t, 0.6);
    }
    this.rumble.gain.setTargetAtTime(0.2 + e * 0.25, t, 0.5);
    if (t > this.nextClap && Math.random() < 0.04) { this.claps(6 + Math.floor(Math.random() * 6), 0.42 + Math.random() * 0.08); this.nextClap = t + 14 + Math.random() * 20; }
    if (t > this.nextChant && Math.random() < 0.03) { this.chant(); this.nextChant = t + 22 + Math.random() * 30; }
  }

  // A crowd voice: several detuned sawtooth singers through vowel formants.
  voices(vowel, f0, dur, peak, { n = 7, pan = 0, glide = 0, attack = 0.08, release = 0.25, at = 0 } = {}) {
    const c = this.ctx, t = c.currentTime + at;
    const sum = c.createGain(); sum.gain.value = 1 / n;
    const oscs = [];
    for (let i = 0; i < n; i++) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      const f = f0 * (1 + (Math.random() - 0.5) * 0.045) * (Math.random() < 0.3 ? 2 : 1);
      o.frequency.setValueAtTime(f, t);
      if (glide) o.frequency.linearRampToValueAtTime(f * glide, t + dur);
      const vib = c.createOscillator(); vib.frequency.value = 4 + Math.random() * 2;
      const vg = c.createGain(); vg.gain.value = f * 0.01;
      vib.connect(vg); vg.connect(o.frequency);
      o.connect(sum); o.start(t); o.stop(t + dur + release + 0.05); vib.start(t); vib.stop(t + dur + release + 0.05);
      oscs.push(o);
    }
    const out = c.createGain();
    for (const [f, gn] of VOWEL[vowel]) {
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 6;
      const g = c.createGain(); g.gain.value = gn * 2.2;
      sum.connect(bp); bp.connect(g); g.connect(out);
    }
    // Breath of a crowd singing: a little noise through the same vowel.
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(peak, t + attack);
    env.gain.setValueAtTime(peak, t + Math.max(attack, dur - 0.02));
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur + release);
    out.connect(env); this.out(env, 0.65, pan);
  }

  // Swell of noise (a roar, a gasp), band-limited.
  swell(peak, dur, freq = 900, { q = 0.5, attack = 0.25, pan = 0, at = 0 } = {}) {
    const c = this.ctx, t = c.currentTime + at;
    const s = this.src(this.noise, true);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(bp); bp.connect(g); this.out(g, 0.55, pan);
    s.stop(t + dur + 0.1);
  }

  // One handclap: a short burst of filtered noise with a sharp attack.
  clap(t, vol, pan) {
    const c = this.ctx;
    vol = Math.max(vol, 0.0002);
    const s = c.createBufferSource(); s.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100 + Math.random() * 900; bp.Q.value = 1.4;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    s.connect(bp); bp.connect(g); this.out(g, 0.5, pan);
    s.start(t, Math.random() * 2); s.stop(t + 0.08);
  }

  // Rhythmic crowd clapping: many hands, each a touch early or late.
  claps(beats, gap) {
    const t0 = this.ctx.currentTime + 0.1;
    for (let b = 0; b < beats; b++) {
      for (let k = 0; k < 14; k++) this.clap(t0 + b * gap + (Math.random() - 0.5) * 0.045, 0.04 + Math.random() * 0.03, (Math.random() - 0.5) * 1.4);
    }
  }

  // Applause: unsynchronised clapping that swells and fades.
  applause(dur = 2.5, vol = 1) {
    const t0 = this.ctx.currentTime;
    const n = Math.floor(dur * 90);
    for (let i = 0; i < n; i++) {
      const u = i / n, at = u * dur + Math.random() * 0.05;
      const env = Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u * 0.4);
      this.clap(t0 + at, (0.012 + Math.random() * 0.02) * env * vol, (Math.random() - 0.5) * 1.6);
    }
  }

  // A terrace chant: a few sung notes, then claps.
  chant() {
    const tune = Math.random() < 0.5
      ? [['oh', 1, 0.42], ['eh', 1.26, 0.42], ['oh', 1.12, 0.42], ['eh', 1.26, 0.85]]        // "o-le, o-le"
      : [['ah', 1, 0.3], ['ah', 1, 0.3], ['ah', 1.19, 0.3], ['oh', 1.33, 0.7], ['oh', 1.19, 0.7]];
    const f0 = 190 + Math.random() * 40;
    const pan = (Math.random() - 0.5) * 1.2;
    let at = 0;
    for (let rep = 0; rep < 2; rep++) {
      for (const [v, r, d] of tune) { this.voices(v, f0 * r, d * 0.92, 0.05, { n: 9, pan, attack: 0.05, release: 0.12, at }); at += d; }
      at += 0.2;
    }
    setTimeout(() => this.claps(3, 0.32), (at + 0.05) * 1000);
  }

  // --- On the pitch --------------------------------------------------------------------------
  // A kick: the thump of the ball's body and a leather crack that grows with power.
  kick(power = 0.5) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(140 + power * 90, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.08 + power * 0.05);
    const g = c.createGain();
    g.gain.setValueAtTime(0.25 + power * 0.45, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    o.connect(g); this.out(g, 0.15);
    o.start(t); o.stop(t + 0.16);
    const n = c.createBufferSource(); n.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1400 + power * 2200; hp.Q.value = 0.8;
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.08 + power * 0.4, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.025 + power * 0.02);
    n.connect(hp); hp.connect(ng); this.out(ng, 0.35 + power * 0.25);
    n.start(t, Math.random() * 2); n.stop(t + 0.06);
  }

  touch() { this.kick(0.12); }

  tackle() {
    this.kick(0.25);
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this.brown;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const g = c.createGain(); g.gain.setValueAtTime(0.35, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(lp); lp.connect(g); this.out(g, 0.1);
    n.start(t, Math.random() * 2); n.stop(t + 0.2);
  }

  net() {
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.7;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    n.connect(bp); bp.connect(g); this.out(g, 0.2);
    n.start(t, Math.random() * 2); n.stop(t + 0.5);
  }

  post() {
    const c = this.ctx, t = c.currentTime;
    for (const [f, a] of [[612, 0.07], [1311, 0.05], [2207, 0.035], [3540, 0.02]]) {
      const o = c.createOscillator(); o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.01);
      const g = c.createGain(); g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9 * (700 / f) + 0.25);
      o.connect(g); this.out(g, 0.4); o.start(t); o.stop(t + 1.2);
    }
    this.kick(0.7);
    this.ooh(0.9);
  }

  // Pea whistle: a ~3 kHz tone rattled by the pea (fast, irregular wobble) plus breath noise.
  whistle(blasts = 1, len = 0.28) {
    const c = this.ctx;
    for (let i = 0; i < blasts; i++) {
      const t = c.currentTime + i * (len + 0.16);
      const L = i === blasts - 1 && blasts > 1 ? len * 1.6 : len;
      const o = c.createOscillator(); o.type = 'triangle';
      const f = 2900 + Math.random() * 120;
      o.frequency.setValueAtTime(f * 0.96, t); o.frequency.linearRampToValueAtTime(f, t + 0.03);
      const pea = c.createOscillator(); pea.type = 'square'; pea.frequency.value = 38 + Math.random() * 10;
      const pg = c.createGain(); pg.gain.value = 140;
      pea.connect(pg); pg.connect(o.frequency);
      const am = c.createGain(); am.gain.value = 0.7;
      const amg = c.createGain(); amg.gain.value = 0.3;
      pea.connect(amg); amg.connect(am.gain);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.085, t + 0.02);
      g.gain.setValueAtTime(0.085, t + L - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + L);
      o.connect(am); am.connect(g); this.out(g, 0.45);
      const br = c.createBufferSource(); br.buffer = this.noise;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 3;
      const bg = c.createGain(); bg.gain.setValueAtTime(0.0001, t); bg.gain.exponentialRampToValueAtTime(0.03, t + 0.02); bg.gain.exponentialRampToValueAtTime(0.0001, t + L);
      br.connect(bp); bp.connect(bg); this.out(bg, 0.3);
      for (const x of [o, pea]) { x.start(t); x.stop(t + L + 0.02); }
      br.start(t, Math.random() * 2); br.stop(t + L + 0.02);
    }
  }

  ooh(vol = 1) {
    this.voices('oo', 200, 0.9, 0.09 * vol, { n: 12, glide: 0.82, attack: 0.18, release: 0.6 });
    this.swell(0.08 * vol, 1.4, 500, { attack: 0.2 });
  }

  roar() {
    this.swell(0.42, 5, 750, { attack: 0.15 });
    this.swell(0.22, 4.2, 1700, { attack: 0.2 });
    this.swell(0.3, 4.8, 300, { attack: 0.2 });
    this.voices('ah', 230, 2.2, 0.12, { n: 14, glide: 1.06, attack: 0.15, release: 1.6 });
    this.voices('ah', 290, 2.2, 0.08, { n: 10, glide: 1.04, attack: 0.2, release: 1.6, pan: 0.4 });
    setTimeout(() => { if (this.ctx) this.applause(4, 1.3); }, 2600);
  }

  boo() {
    this.voices('oo', 120, 1.3, 0.06, { n: 12, glide: 0.92, attack: 0.25, release: 0.5 });
  }

  play(e) {
    if (!this.ctx || this.muted) return;
    switch (e) {
      case 'kick': this.kick(0.35); break;
      case 'kickHard': this.kick(0.85); break;
      case 'touch': this.touch(); break;
      case 'block': this.kick(0.3); break;
      case 'tackle': this.tackle(); break;
      case 'foul': this.boo(); break;
      case 'whistle': this.whistle(1, 0.24); break;
      case 'whistleLong': this.whistle(2, 0.32); setTimeout(() => this.ctx && this.applause(3.5, 0.9), 900); break;
      case 'whistleEnd': this.whistle(3, 0.34); setTimeout(() => this.ctx && this.applause(5, 1.2), 1300); break;
      case 'goal': this.roar(); break;
      case 'save': this.ooh(0.8); setTimeout(() => this.ctx && this.applause(1.8, 0.8), 500); break;
      case 'nearMiss': this.ooh(1); break;
      case 'post': this.post(); break;
      case 'net': this.net(); break;
      default: break;
    }
  }
}
