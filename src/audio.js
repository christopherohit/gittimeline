// Pure Web Audio API generative ambient soundtrack (no external audio files or CORS dependencies).
// Gently adapts harmonic tempo to repository activity with smooth gain fades.

const CHORD_PROGRESSIONS = {
  calm: [
    [146.83, 220.0, 277.18, 329.63], // Dmaj7
    [123.47, 185.0, 246.94, 293.66], // Bm7
    [196.0, 246.94, 293.66, 369.99], // Gmaj7
    [164.81, 220.0, 277.18, 329.63]  // A6/E
  ],
  lively: [
    [130.81, 196.0, 246.94, 293.66], // Cmaj9
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [146.83, 220.0, 261.63, 329.63], // Dm9
    [196.0, 246.94, 293.66, 392.0]   // G6
  ]
};

export class AmbientSoundtrack {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.filter = null;
    this.enabled = false;
    this.playing = false;
    this.volume = 0.45;
    this.tempoMode = "calm";
    this.timerId = null;
    this.step = 0;
  }

  _ensureContext() {
    if (this.ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0001;

    this.filter = this.ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 920;
    this.filter.Q.value = 0.7;

    this.filter.connect(this.master);
    this.master.connect(this.ctx.destination);
    return true;
  }

  setTempoForRepo(commitCount) {
    this.tempoMode = commitCount > 70 ? "lively" : "calm";
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, Number(val) || 0));
    if (this.ctx && this.master && this.enabled && this.playing) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.volume * 0.22, now, 0.15);
    }
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (this.enabled) {
      if (!this._ensureContext()) return;
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      if (this.playing) {
        this._startLoop();
      }
    } else {
      this._stopLoop();
    }
  }

  setPlaying(flag) {
    this.playing = Boolean(flag);
    if (this.enabled && this.playing) {
      this._startLoop();
    } else {
      this._stopLoop();
    }
  }

  _startLoop() {
    if (!this._ensureContext()) return;
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(Math.max(0.0001, this.volume * 0.22), now, 0.35);

    if (this.timerId) return;
    this._triggerVoice();
    const intervalMs = this.tempoMode === "lively" ? 2100 : 2900;
    this.timerId = window.setInterval(() => {
      if (this.enabled && this.playing) {
        this._triggerVoice();
      }
    }, intervalMs);
  }

  _stopLoop() {
    if (this.timerId) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(0.0001, now, 0.25);
    }
  }

  _triggerVoice() {
    if (!this.ctx || !this.filter) return;
    const prog = CHORD_PROGRESSIONS[this.tempoMode] || CHORD_PROGRESSIONS.calm;
    const chord = prog[this.step % prog.length];
    const now = this.ctx.currentTime;
    const dur = this.tempoMode === "lively" ? 2.6 : 3.4;

    chord.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = idx === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime((idx - 1.5) * 4, now);

      const amp = idx === 0 ? 0.26 : 0.12;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(amp, now + 0.45 + idx * 0.12);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(env);
      env.connect(this.filter);
      osc.start(now + idx * 0.08);
      osc.stop(now + dur + 0.12);
    });

    // Delicate high harmonic bell note
    const bellFreq = chord[(this.step + 2) % chord.length] * 2;
    const bell = this.ctx.createOscillator();
    const bellEnv = this.ctx.createGain();
    bell.type = "sine";
    bell.frequency.setValueAtTime(bellFreq, now + 0.5);
    bellEnv.gain.setValueAtTime(0.0001, now + 0.5);
    bellEnv.gain.exponentialRampToValueAtTime(0.07, now + 0.72);
    bellEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    bell.connect(bellEnv);
    bellEnv.connect(this.filter);
    bell.start(now + 0.5);
    bell.stop(now + dur + 0.1);

    this.step += 1;
  }
}
