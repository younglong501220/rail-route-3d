// Pure Web Audio API Railway Sound Engine (zero external audio dependencies)
export class RailwaySoundManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private enabled = true;
  private unlocked = false;
  private clackTimer = 0;
  private rainActive = false;

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.enabled ? 0.55 : 0;
    this.masterGain.connect(comp);
    comp.connect(this.ctx.destination);

    // Reusable 2.0s white noise buffer
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 2.0);
    this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.unlocked = true;

    if (this.rainActive) {
      this.startRainAmbience();
    }
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.55 : 0, this.ctx.currentTime, 0.03);
    }
    return this.enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setRainAmbience(active: boolean): void {
    this.rainActive = active;
    if (!this.unlocked || !this.ctx || !this.masterGain) return;
    if (active) {
      this.startRainAmbience();
    } else if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
    }
  }

  private startRainAmbience(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (!this.rainSource) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1100;
      bp.Q.value = 0.65;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.masterGain);
      src.start();
      this.rainSource = src;
      this.rainGain = gain;
    }
    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(0.09, this.ctx.currentTime, 0.35);
    }
  }

  private canPlay(): boolean {
    return Boolean(this.enabled && this.unlocked && this.ctx && this.ctx.state === 'running');
  }

  // European two-tone train horn: 587Hz -> 440Hz
  playHorn(): void {
    if (!this.canPlay() || !this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    const now = ctx.currentTime;
    const notes = [
      { freq: 587.33, start: 0.0, dur: 0.28 },
      { freq: 440.0, start: 0.25, dur: 0.56 },
    ];

    for (const n of notes) {
      const t0 = now + n.start;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const osc3 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(n.freq, t0);
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(n.freq * 0.5, t0);
      osc3.type = 'triangle';
      osc3.frequency.setValueAtTime(n.freq + 2.5, t0);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1650, t0);

      const g1 = ctx.createGain();
      g1.gain.value = 0.45;
      const g2 = ctx.createGain();
      g2.gain.value = 0.25;
      const g3 = ctx.createGain();
      g3.gain.value = 0.22;

      osc1.connect(g1);
      g1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);
      osc3.connect(g3);
      g3.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);

      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.32, t0 + 0.04);
      gain.gain.setValueAtTime(0.28, t0 + n.dur * 0.72);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + n.dur);

      osc1.start(t0);
      osc2.start(t0);
      osc3.start(t0);
      osc1.stop(t0 + n.dur + 0.03);
      osc2.stop(t0 + n.dur + 0.03);
      osc3.stop(t0 + n.dur + 0.03);
    }
  }

  // Rhythmic rail joint clack scaled by train speed & game multiplier
  updateTrackClack(dt: number, movingCount: number, avgSpeed: number, speedMult: number): void {
    if (!this.canPlay() || !this.ctx || movingCount === 0 || avgSpeed <= 0.1) return;
    const rate = Math.max(0.28, Math.min(1.4, 2.5 / Math.max(0.8, avgSpeed))) / Math.max(0.25, speedMult);
    this.clackTimer += dt;
    if (this.clackTimer >= rate) {
      this.clackTimer = 0;
      const now = this.ctx.currentTime;
      const vol = Math.min(0.22, 0.09 + movingCount * 0.025);
      this.triggerClackPulse(now, vol);
      this.triggerClackPulse(now + 0.115 / Math.max(0.4, speedMult), vol * 0.85);
    }
  }

  private triggerClackPulse(t: number, vol: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(430 + Math.random() * 90, t);
    bp.Q.setValueAtTime(2.6, t);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, t);
    nGain.gain.linearRampToValueAtTime(vol, t + 0.006);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    src.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    src.start(t, Math.random() * 0.8, 0.07);

    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(105, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.045);
    oGain.gain.setValueAtTime(vol * 0.55, t);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  // Mechanical switch / signal relay snap (140Hz -> 60Hz)
  playSwitchSound(): void {
    if (!this.canPlay() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.09);

    gain.gain.setValueAtTime(0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150, now);
      bp.Q.setValueAtTime(3.2, now);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.28, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now, 0.1, 0.045);
    }
  }

  // Station arrival chime (C5 - E5 - G5)
  playStationChime(): void {
    if (!this.canPlay() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.13;
      const osc = this.ctx.createOscillator();
      const over = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const g2 = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      over.type = 'sine';
      over.frequency.setValueAtTime(freq * 2, t);
      g2.gain.value = 0.14;

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.26, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.58);

      osc.connect(g);
      over.connect(g2);
      g2.connect(g);
      g.connect(this.masterGain);

      osc.start(t);
      over.start(t);
      osc.stop(t + 0.6);
      over.stop(t + 0.6);
    });
  }

  playBuildSound(): void {
    if (!this.canPlay() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(390, now + 0.06);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playAlertSound(): void {
    if (!this.canPlay() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    [880, 660].forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.14;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }

  playCrashSound(): void {
    if (!this.canPlay() || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(750, now);
    lp.frequency.exponentialRampToValueAtTime(110, now + 0.65);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.6, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now, 0, 0.72);
  }

  dispose(): void {
    if (this.rainSource) {
      try {
        this.rainSource.stop();
      } catch {
        // ignore if already stopped
      }
      this.rainSource.disconnect();
      this.rainSource = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
  }
}
