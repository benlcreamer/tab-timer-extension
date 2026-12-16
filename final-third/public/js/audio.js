// Procedural stadium sound, synthesised in Web Audio (no recordings). Everything runs through a
// generated stadium reverb. Layers:
//   - crowd bed: thousands of people talking, made of synthesised voices (each a pitched buzz
//     shaped into syllables and vowels, near ones clearer, far ones duller) rendered once at
//     start-up into looping buffers; an excited version (higher, louder, shouted vowels) fades in
//     as play nears a goal; a soft low rumble underneath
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

const BABBLE_VOWELS = [
  [[730, 1090, 2440]], [[530, 1840, 2480]], [[570, 840, 2410]], [[300, 870, 2240]], [[270, 2290, 3010]], [[660, 1720, 2410]],
].map((v) => v[0]);

function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

// A crowd talking: many voices, each a short run of syllables. Rendered offline once, then looped.
// excited: higher-pitched, louder, longer vowels (shouting), more of them.
export async function renderBabble(seconds, seed, excited = false) {
  const sr = 22050, tail = 1;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const c = new OAC(2, Math.ceil(sr * (seconds + tail)), sr);
  const r = rng(seed);
  const out = c.createGain(); out.gain.value = excited ? 0.5 : 0.42;
  out.connect(c.destination);
  const perSec = excited ? 34 : 24;
  const n = Math.floor(perSec * (seconds + tail));
  for (let k = 0; k < n; k++) {
    const t0 = r() * (seconds + tail - 0.3);
    const male = r() < 0.65;
    let f0 = (male ? 95 + r() * 55 : 165 + r() * 90) * (excited ? 1.25 + r() * 0.35 : 1);
    const syl = 2 + Math.floor(r() * (excited ? 4 : 6));
    const dist = 1 + r() * 5;                       // how far away: quieter and duller
    const o = c.createOscillator(); o.type = 'sawtooth';
    const f1 = c.createBiquadFilter(), f2 = c.createBiquadFilter(), f3 = c.createBiquadFilter();
    for (const f of [f1, f2, f3]) { f.type = 'bandpass'; f.Q.value = 5; }
    const mixer = c.createGain();
    const g2 = c.createGain(); g2.gain.value = excited ? 0.9 : 0.75; const g3 = c.createGain(); g3.gain.value = excited ? 0.55 : 0.4;
    o.connect(f1); o.connect(f2); o.connect(f3);
    f1.connect(mixer); f2.connect(g2); g2.connect(mixer); f3.connect(g3); g3.connect(mixer);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6000 / (0.7 + dist * 0.25);
    const env = c.createGain(); env.gain.value = 0;
    const pan = c.createStereoPanner(); pan.pan.value = r() * 2 - 1;
    mixer.connect(lp); lp.connect(env); env.connect(pan); pan.connect(out);
    let t = t0;
    const vol = (excited ? 0.9 : 0.6) / dist;
    o.frequency.setValueAtTime(f0, t);
    for (let i = 0; i < syl; i++) {
      const d = excited ? 0.18 + r() * 0.45 : 0.1 + r() * 0.22;
      const v = BABBLE_VOWELS[Math.floor(r() * BABBLE_VOWELS.length)];
      const sh = male ? 1 : 1.15;
      f1.frequency.setValueAtTime(v[0] * sh, t); f2.frequency.setValueAtTime(v[1] * sh, t); f3.frequency.setValueAtTime(v[2] * sh, t);
      // Intonation: each syllable a little higher or lower, falling at the end of the phrase.
      f0 *= i === syl - 1 ? 0.88 : 0.94 + r() * 0.14;
      o.frequency.linearRampToValueAtTime(f0, t + d);
      const a = vol * (0.6 + r() * 0.4);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(a, t + 0.025);
      env.gain.setValueAtTime(a * 0.8, t + d * 0.7);
      env.gain.linearRampToValueAtTime(0, t + d);
      t += d + (r() < 0.25 ? 0.12 + r() * 0.25 : 0.015 + r() * 0.05);
    }
    o.start(t0); o.stop(t + 0.05);
  }
  const buf = await c.startRendering();
  // Seamless loop: fade the extra second at the end into the start, then trim it.
  const L = Math.floor(sr * seconds), F = Math.floor(sr * tail);
  const loop = new AudioBuffer({ numberOfChannels: 2, length: L, sampleRate: sr });
  for (let ch = 0; ch < 2; ch++) {
    const src = buf.getChannelData(ch), dst = loop.getChannelData(ch);
    for (let i = 0; i < L; i++) dst[i] = src[i];
    for (let i = 0; i < F; i++) { const w = i / F; dst[i] = src[i] * w + src[L + i] * (1 - w); }
  }
  return loop;
}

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
    const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 180;
    this.rumble = c.createGain(); this.rumble.gain.value = 0.12;
    rum.connect(rlp); rlp.connect(this.rumble); this.out(this.rumble, 0.2);
    // Talk: two calm loops (different people, opposite sides) and an excited one for attacks.
    this.chatter = [];
    this.hot = null;
    const start = (buf, gain, pan) => {
      const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      const g = this.ctx.createGain(); g.gain.value = gain;
      s.connect(g); this.out(g, 0.45, pan);
      s.start(this.ctx.currentTime, Math.random() * buf.duration);
      return g;
    };
    // One loop at a time, so the crowd is there within a couple of seconds and fills out after.
    (async () => {
      const a = await renderBabble(9, 11); if (!this.ctx) return;
      this.chatter.push(start(a, 0, -0.35));
      const b = await renderBabble(11, 29); if (!this.ctx) return;
      this.chatter.push(start(b, 0, 0.35));
      const h = await renderBabble(8, 47, true); if (!this.ctx) return;
      this.hot = start(h, 0, 0);
    })().catch(() => {});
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
    // Talk drifts in level a little; the excited crowd comes in as the ball nears a goal.
    for (const g of this.chatter) g.gain.setTargetAtTime((0.38 + e * 0.12) * (0.85 + Math.random() * 0.3), t, 0.6);
    if (this.hot && !(this.roarUntil > t)) this.hot.gain.setTargetAtTime(Math.pow(e, 1.4) * 0.35, t, 0.5);
    this.rumble.gain.setTargetAtTime(0.1 + e * 0.12, t, 0.5);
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
    this.voices('oh', 150, 1.0, 0.06 * vol, { n: 10, glide: 0.85, attack: 0.2, release: 0.6, pan: -0.3 });
  }

  roar() {
    // The whole ground on its feet: the excited crowd surges, a broad sung "ah" over it, and only
    // a little noise for the sheer mass of it.
    const t = this.ctx.currentTime;
    if (this.hot) {
      this.roarUntil = t + 5;
      this.hot.gain.cancelScheduledValues(t);
      this.hot.gain.setTargetAtTime(1.3, t, 0.12);
      this.hot.gain.setTargetAtTime(0.3, t + 3.2, 0.9);
    }
    this.swell(0.12, 4.5, 500, { attack: 0.2 });
    this.swell(0.1, 4.8, 250, { attack: 0.25 });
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
