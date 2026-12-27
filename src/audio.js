// Procedural Web Audio sound effects. No audio files: every sound is synthesized
// from oscillators and filtered noise, so the project stays asset-free.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.volume = 0.7;
    this.rain = null;
    this.rainWanted = 0;
    this.enabled = true;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 2);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      if (this.rainWanted > 0) this.setRain(this.rainWanted);
    } catch {
      this.ctx = null;
    }
  }

  unlock() {
    if (!this.ctx) this.init();
    else if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0;
  }

  _tone({ freq = 440, endFreq = null, type = 'sine', dur = 0.15, vol = 0.2, delay = 0, attack = 0.004 }) {
    if (!this.ctx || !this.enabled) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch { /* ignore */ }
  }

  _noise({ dur = 0.15, vol = 0.2, filter = 'bandpass', freq = 800, endFreq = null, q = 0.9, delay = 0, attack = 0.004 }) {
    if (!this.ctx || !this.enabled || !this.noiseBuf) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = filter;
      f.frequency.setValueAtTime(freq, t0);
      if (endFreq != null) f.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + dur);
      f.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t0, Math.random());
      src.stop(t0 + dur + 0.03);
    } catch { /* ignore */ }
  }

  // ---- UI -----------------------------------------------------------------
  click() { this._tone({ freq: 620, endFreq: 420, type: 'square', dur: 0.055, vol: 0.09 }); }
  hover() { this._tone({ freq: 880, endFreq: 760, type: 'sine', dur: 0.03, vol: 0.035 }); }
  open() { this._tone({ freq: 420, endFreq: 620, type: 'triangle', dur: 0.1, vol: 0.12 }); }
  close() { this._tone({ freq: 520, endFreq: 340, type: 'triangle', dur: 0.1, vol: 0.1 }); }
  denied() { this._tone({ freq: 220, endFreq: 160, type: 'square', dur: 0.12, vol: 0.1 }); }

  // ---- Blocks -------------------------------------------------------------
  _matStyle(mat) {
    switch (mat) {
      case 'grass': return 'soft';
      case 'sand': case 'gravel': return 'grain';
      case 'snow': return 'snow';
      case 'wood': return 'wood';
      case 'glass': return 'glass';
      case 'cloth': return 'cloth';
      case 'metal': return 'metal';
      case 'water': case 'lava': return 'liquid';
      default: return 'stone';
    }
  }

  breakBlock(mat = 'stone') {
    const s = this._matStyle(mat);
    if (s === 'stone') { this._noise({ dur: 0.14, vol: 0.34, freq: 700, endFreq: 240, q: 1.1 }); this._tone({ freq: 150, endFreq: 70, type: 'square', dur: 0.08, vol: 0.1 }); }
    else if (s === 'wood') { this._tone({ freq: 190, endFreq: 95, type: 'triangle', dur: 0.12, vol: 0.26 }); this._noise({ dur: 0.1, vol: 0.2, freq: 520, endFreq: 220, q: 1.4 }); }
    else if (s === 'soft') { this._noise({ dur: 0.17, vol: 0.3, filter: 'lowpass', freq: 1500, endFreq: 320, q: 0.6 }); }
    else if (s === 'grain') { this._noise({ dur: 0.2, vol: 0.28, filter: 'highpass', freq: 1300, endFreq: 600, q: 0.7 }); }
    else if (s === 'glass') { this._tone({ freq: 1900, endFreq: 1300, type: 'sine', dur: 0.2, vol: 0.16 }); this._tone({ freq: 2700, endFreq: 1900, type: 'sine', dur: 0.22, vol: 0.1, delay: 0.02 }); this._noise({ dur: 0.16, vol: 0.22, filter: 'highpass', freq: 2400 }); }
    else if (s === 'cloth') { this._noise({ dur: 0.16, vol: 0.28, filter: 'lowpass', freq: 900, endFreq: 280, q: 0.7 }); }
    else if (s === 'snow') { this._noise({ dur: 0.15, vol: 0.24, freq: 1900, endFreq: 600, q: 0.7 }); }
    else if (s === 'metal') { this._tone({ freq: 680, endFreq: 600, type: 'triangle', dur: 0.16, vol: 0.2 }); this._tone({ freq: 1020, endFreq: 900, type: 'sine', dur: 0.2, vol: 0.1 }); }
    else { this._noise({ dur: 0.2, vol: 0.2, filter: 'lowpass', freq: 700, endFreq: 300 }); }
  }

  placeBlock(mat = 'stone') {
    const s = this._matStyle(mat);
    if (s === 'stone') { this._noise({ dur: 0.09, vol: 0.26, freq: 520, endFreq: 200, q: 1.2 }); this._tone({ freq: 125, endFreq: 70, type: 'square', dur: 0.07, vol: 0.12 }); }
    else if (s === 'wood') { this._tone({ freq: 230, endFreq: 120, type: 'triangle', dur: 0.09, vol: 0.24 }); this._noise({ dur: 0.06, vol: 0.15, freq: 500, q: 1.2 }); }
    else if (s === 'soft') { this._noise({ dur: 0.1, vol: 0.25, filter: 'lowpass', freq: 1200, endFreq: 300 }); }
    else if (s === 'grain') { this._noise({ dur: 0.12, vol: 0.22, filter: 'highpass', freq: 1200, endFreq: 500 }); }
    else if (s === 'glass') { this._tone({ freq: 1500, endFreq: 1100, type: 'sine', dur: 0.08, vol: 0.14 }); this._noise({ dur: 0.06, vol: 0.12, filter: 'highpass', freq: 2200 }); }
    else { this._noise({ dur: 0.1, vol: 0.22, filter: 'lowpass', freq: 800, endFreq: 300 }); }
  }

  step(mat = 'grass') {
    const s = this._matStyle(mat);
    if (s === 'stone') this._noise({ dur: 0.07, vol: 0.11, freq: 480 + Math.random() * 180, endFreq: 210, q: 1.2 });
    else if (s === 'wood') { this._tone({ freq: 150 + Math.random() * 40, endFreq: 90, type: 'triangle', dur: 0.07, vol: 0.1 }); }
    else if (s === 'soft') this._noise({ dur: 0.08, vol: 0.12, filter: 'lowpass', freq: 1100 + Math.random() * 300, endFreq: 260 });
    else if (s === 'grain' || s === 'snow') this._noise({ dur: 0.08, vol: 0.1, filter: 'highpass', freq: 1400 + Math.random() * 400, endFreq: 500 });
    else if (s === 'liquid') this._noise({ dur: 0.12, vol: 0.12, filter: 'bandpass', freq: 900 + Math.random() * 400, q: 0.7 });
    else this._noise({ dur: 0.07, vol: 0.1, filter: 'lowpass', freq: 800, endFreq: 280 });
  }

  breakStart() { /* reserved */ }
  hitBlock(mat = 'stone') {
    const s = this._matStyle(mat);
    if (s === 'wood' || s === 'soft' || s === 'cloth') this._noise({ dur: 0.05, vol: 0.12, filter: 'lowpass', freq: 900, endFreq: 350 });
    else if (s === 'stone' || s === 'metal') { this._tone({ freq: 300, endFreq: 200, type: 'square', dur: 0.04, vol: 0.06 }); this._noise({ dur: 0.05, vol: 0.12, freq: 900, endFreq: 400, q: 1.5 }); }
    else this._noise({ dur: 0.05, vol: 0.12, filter: 'highpass', freq: 1500, endFreq: 700 });
  }

  // ---- Player -------------------------------------------------------------
  hurt() {
    this._tone({ freq: 330, endFreq: 140, type: 'sawtooth', dur: 0.2, vol: 0.24 });
    this._noise({ dur: 0.14, vol: 0.22, freq: 500, endFreq: 250, q: 0.8 });
  }

  death() {
    this._tone({ freq: 280, endFreq: 70, type: 'sawtooth', dur: 0.7, vol: 0.25 });
    this._noise({ dur: 0.5, vol: 0.2, filter: 'lowpass', freq: 600, endFreq: 150 });
  }

  fall() { this._noise({ dur: 0.14, vol: 0.3, filter: 'lowpass', freq: 420, endFreq: 110 }); }

  eat() {
    for (let i = 0; i < 3; i++) this._noise({ dur: 0.07, vol: 0.2, freq: 1100 + Math.random() * 600, q: 1.6, delay: i * 0.12 });
    this._noise({ dur: 0.12, vol: 0.12, filter: 'lowpass', freq: 700, endFreq: 300, delay: 0.4 });
  }

  burp() { this._tone({ freq: 140, endFreq: 85, type: 'sawtooth', dur: 0.22, vol: 0.16 }); }

  splash() { this._noise({ dur: 0.35, vol: 0.3, filter: 'bandpass', freq: 1200, endFreq: 380, q: 0.7 }); }

  swim() { this._noise({ dur: 0.2, vol: 0.16, filter: 'lowpass', freq: 700, endFreq: 250 }); }

  craft() { this._noise({ dur: 0.08, vol: 0.2, freq: 700, endFreq: 400, q: 1.3 }); this._tone({ freq: 520, endFreq: 700, type: 'triangle', dur: 0.09, vol: 0.11, delay: 0.05 }); }

  pop() { this._tone({ freq: 520 + Math.random() * 180, endFreq: 880, type: 'sine', dur: 0.08, vol: 0.14 }); }

  levelUp() {
    [523, 659, 784, 1047].forEach((f, i) => this._tone({ freq: f, type: 'triangle', dur: 0.24, vol: 0.16, delay: i * 0.09 }));
  }

  xp() { this._tone({ freq: 780 + Math.random() * 300, endFreq: 1250, type: 'sine', dur: 0.1, vol: 0.1 }); }

  toolBreak() { this._tone({ freq: 900, endFreq: 220, type: 'square', dur: 0.16, vol: 0.16 }); this._noise({ dur: 0.14, vol: 0.18, freq: 1600, endFreq: 500 }); }

  // ---- Combat -------------------------------------------------------------
  swordSwing() { this._noise({ dur: 0.12, vol: 0.16, freq: 1100, endFreq: 500, q: 0.7 }); }

  bowShoot() { this._tone({ freq: 240, endFreq: 620, type: 'triangle', dur: 0.11, vol: 0.2 }); this._noise({ dur: 0.1, vol: 0.14, filter: 'highpass', freq: 1600 }); }

  arrowHit() { this._tone({ freq: 480, endFreq: 240, type: 'square', dur: 0.06, vol: 0.12 }); }

  mobHurt(type = 'pig') {
    const base = { pig: 420, cow: 180, sheep: 300, chicken: 760, zombie: 150, skeleton: 240, creeper: 320, spider: 520 }[type] || 300;
    this._tone({ freq: base, endFreq: base * 0.55, type: type === 'cow' ? 'sawtooth' : 'triangle', dur: 0.18, vol: 0.2 });
  }

  mobDeath(type = 'pig') {
    const base = { pig: 380, cow: 170, sheep: 280, chicken: 700, zombie: 120, skeleton: 200, creeper: 260, spider: 460 }[type] || 280;
    this._tone({ freq: base * 1.1, endFreq: base * 0.35, type: 'sawtooth', dur: 0.32, vol: 0.18 });
  }

  fuse() { this._noise({ dur: 0.5, vol: 0.2, filter: 'highpass', freq: 2600, endFreq: 4200, q: 0.6, attack: 0.2 }); }

  explosion() {
    this._noise({ dur: 1.15, vol: 0.65, filter: 'lowpass', freq: 900, endFreq: 60, q: 0.7, attack: 0.006 });
    this._noise({ dur: 0.35, vol: 0.35, filter: 'highpass', freq: 1600, endFreq: 400 });
    this._tone({ freq: 95, endFreq: 32, type: 'sine', dur: 0.7, vol: 0.42 });
  }

  thunder() {
    this._noise({ dur: 2.4, vol: 0.55, filter: 'lowpass', freq: 320, endFreq: 50, q: 0.5, attack: 0.03 });
    this._noise({ dur: 0.4, vol: 0.24, filter: 'bandpass', freq: 900, endFreq: 200, q: 0.5 });
  }

  // ---- Ambient loops ------------------------------------------------------
  setRain(intensity) {
    this.rainWanted = Math.max(0, Math.min(1, intensity || 0));
    if (!this.ctx) return;
    try {
      if (!this.rain) {
        if (this.rainWanted <= 0) return;
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        src.loop = true;
        const f = this.ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 1900;
        f.Q.value = 0.45;
        const f2 = this.ctx.createBiquadFilter();
        f2.type = 'lowpass';
        f2.frequency.value = 3800;
        const g = this.ctx.createGain();
        g.gain.value = 0.0001;
        src.connect(f); f.connect(f2); f2.connect(g); g.connect(this.master);
        src.start();
        this.rain = { src, g };
      }
      const target = this.rainWanted > 0 ? 0.11 * this.rainWanted : 0.0001;
      this.rain.g.gain.setTargetAtTime(target, this.ctx.currentTime, 0.4);
    } catch { /* ignore */ }
  }
}
