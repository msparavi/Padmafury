/**
 * Pure Web Audio API Maritime Synthesizer.
 * Generates RPM-reactive engine drone, rushing river/rain wash, turbo jet whine,
 * foghorn, patrol siren, splashdown thumps, thunder claps, and pickup chimes.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineGain = null;
    this.waterGain = null;
    this.waterFilter = null;
    this.sirenOsc = null;
    this.sirenGain = null;
    this.initialized = false;
  }

  unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.36;
      this.master.connect(this.ctx.destination);

      // Engine harmonic drone (dual sawtooth/triangle through warm low-pass)
      const engFilter = this.ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 340;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.0;
      engFilter.connect(this.engineGain);
      this.engineGain.connect(this.master);

      this.engineOsc1 = this.ctx.createOscillator();
      this.engineOsc1.type = 'sawtooth';
      this.engineOsc1.frequency.value = 54;
      this.engineOsc1.connect(engFilter);
      this.engineOsc1.start();

      this.engineOsc2 = this.ctx.createOscillator();
      this.engineOsc2.type = 'triangle';
      this.engineOsc2.frequency.value = 108;
      this.engineOsc2.connect(engFilter);
      this.engineOsc2.start();
      this.engFilter = engFilter;

      // Flowing water & rain noise bed
      const bufLen = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufLen; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.04 * white) / 1.04;
        data[i] = lastOut * 2.2;
      }
      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;

      this.waterFilter = this.ctx.createBiquadFilter();
      this.waterFilter.type = 'bandpass';
      this.waterFilter.frequency.value = 480;
      this.waterFilter.Q.value = 0.65;

      this.waterGain = this.ctx.createGain();
      this.waterGain.gain.value = 0.08;
      noise.connect(this.waterFilter);
      this.waterFilter.connect(this.waterGain);
      this.waterGain.connect(this.master);
      noise.start();

      // Patrol siren oscillator (gated off unless toggled)
      this.sirenOsc = this.ctx.createOscillator();
      this.sirenOsc.type = 'sine';
      this.sirenOsc.frequency.value = 660;
      this.sirenGain = this.ctx.createGain();
      this.sirenGain.gain.value = 0.0;
      this.sirenOsc.connect(this.sirenGain);
      this.sirenGain.connect(this.master);
      this.sirenOsc.start();

      this.initialized = true;
    } catch {
      // gracefully ignore if browser blocks audio
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.36, this.ctx.currentTime, 0.06);
    }
  }

  updateContinuous(active, speedAbs, pitchScale, boosting, inRapids, rainIntensity, sirenOn, time) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const speedRatio = Math.min(1.5, speedAbs / 38);

    if (active) {
      const baseFreq = (48 + speedRatio * 74 + (boosting ? 30 : 0)) * pitchScale;
      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.08);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 2.02, now, 0.08);
      this.engFilter.frequency.setTargetAtTime(220 + speedRatio * 680 + (boosting ? 450 : 0), now, 0.08);
      this.engineGain.gain.setTargetAtTime(0.085 + speedRatio * 0.14 + (boosting ? 0.05 : 0), now, 0.1);
    } else {
      this.engineGain.gain.setTargetAtTime(0.0, now, 0.25);
    }

    const washLevel = 0.05 + (active ? speedRatio * 0.19 : 0.03) + (inRapids ? 0.12 : 0) + rainIntensity * 0.14;
    this.waterGain.gain.setTargetAtTime(washLevel, now, 0.15);
    this.waterFilter.frequency.setTargetAtTime(380 + speedRatio * 620 + rainIntensity * 500, now, 0.15);

    if (sirenOn && active) {
      this.sirenOsc.frequency.setTargetAtTime(740 + Math.sin(time * 5.2) * 210, now, 0.03);
      this.sirenGain.gain.setTargetAtTime(0.06, now, 0.08);
    } else {
      this.sirenGain.gain.setTargetAtTime(0.0, now, 0.1);
    }
  }

  playTone(freq, dur, type = 'sine', gainVal = 0.18, endFreq = null) {
    if (!this.initialized || this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    g.gain.setValueAtTime(gainVal, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playCoin() {
    this.playTone(880, 0.1, 'triangle', 0.18, 1320);
    setTimeout(() => this.playTone(1320, 0.14, 'sine', 0.12), 55);
  }

  playGate() {
    this.playTone(523, 0.18, 'triangle', 0.2, 784);
    setTimeout(() => this.playTone(784, 0.24, 'sine', 0.18, 1046), 90);
  }

  playPickup() {
    this.playTone(440, 0.14, 'sine', 0.18, 660);
    setTimeout(() => this.playTone(660, 0.2, 'triangle', 0.16, 880), 80);
  }

  playBoost() {
    this.playTone(210, 0.35, 'sawtooth', 0.15, 620);
  }

  playImpact(dmg = 10) {
    const v = Math.min(0.32, 0.12 + dmg * 0.01);
    this.playTone(115, 0.22, 'sawtooth', v, 38);
  }

  playSplash() {
    this.playTone(220, 0.32, 'triangle', 0.16, 70);
  }

  playFoghorn() {
    // Authentic dual-tone riverboat foghorn!
    this.playTone(130.8, 0.95, 'sawtooth', 0.18, 128);
    this.playTone(164.8, 0.95, 'triangle', 0.14, 162);
  }

  playThunder() {
    this.playTone(68, 1.35, 'sawtooth', 0.2, 28);
  }

  playFinish() {
    [523, 659, 784, 1046].forEach((f, idx) => {
      setTimeout(() => this.playTone(f, 0.35, 'triangle', 0.2), idx * 120);
    });
  }
}
