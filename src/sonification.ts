import type { OrbitResult } from "./types";

const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

/**
 * Lightweight Web Audio API orbit sonifier.
 * Maps hovered orbit points into pitch, harmonic stability, and FM chaos texture.
 */
export class OrbitSonifier {
  private ctx: AudioContext | null = null;
  private carrier: OscillatorNode | null = null;
  private modulator: OscillatorNode | null = null;
  private modGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private enabled = false;
  private volume = 0.22;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx && this.enabled) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.35, this.ctx.currentTime, 0.04);
    }
  }

  public start(): boolean {
    if (typeof AudioContext === "undefined") return false;
    if (!this.ctx) {
      const ctx = new AudioContext();
      const carrier = ctx.createOscillator();
      const modulator = ctx.createOscillator();
      const modGain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const masterGain = ctx.createGain();

      carrier.type = "triangle";
      carrier.frequency.value = 220;
      modulator.type = "sine";
      modulator.frequency.value = 110;
      modGain.gain.value = 0;

      filter.type = "lowpass";
      filter.frequency.value = 900;
      filter.Q.value = 2.5;

      masterGain.gain.value = 0;

      modulator.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(filter);
      filter.connect(masterGain);
      masterGain.connect(ctx.destination);

      carrier.start();
      modulator.start();

      this.ctx = ctx;
      this.carrier = carrier;
      this.modulator = modulator;
      this.modGain = modGain;
      this.filter = filter;
      this.masterGain = masterGain;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    this.enabled = true;
    this.masterGain!.gain.setTargetAtTime(this.volume * 0.28, this.ctx.currentTime, 0.08);
    return true;
  }

  public stop(): void {
    this.enabled = false;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  public updateFromOrbit(orbit: OrbitResult, apparentPeriod: number | null): void {
    if (!this.enabled || !this.ctx || !this.carrier || !this.modulator || !this.modGain || !this.filter || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const pts = orbit.points;
    if (pts.length === 0) return;

    const last = pts[Math.min(pts.length - 1, Math.max(0, pts.length - 2))];
    const re = Number.isFinite(last.re) ? last.re : 0;
    const im = Number.isFinite(last.im) ? last.im : 0;
    const mag = Math.hypot(re, im);
    const angleNorm = ((Math.atan2(im, re) / (Math.PI * 2)) % 1 + 1) % 1;

    // Quantize to a soothing pentatonic pitch for periodic orbits; glide freely when chaotic/escaping
    const baseMidi = 48 + angleNorm * 24;
    let freq: number;
    if (apparentPeriod !== null && apparentPeriod <= 12) {
      const idx = Math.floor(angleNorm * PENTATONIC.length) % PENTATONIC.length;
      const midi = 48 + PENTATONIC[idx];
      freq = 440 * Math.pow(2, (midi - 69) / 12);
    } else {
      freq = 440 * Math.pow(2, (baseMidi - 69) / 12) * (orbit.escaped ? 1.2 + Math.min(1.5, Math.log1p(mag) * 0.18) : 1);
    }
    freq = Math.max(65, Math.min(2400, freq));

    this.carrier.frequency.setTargetAtTime(freq, now, 0.05);
    this.modulator.frequency.setTargetAtTime(
      apparentPeriod ? freq * Math.max(1, Math.min(6, apparentPeriod)) * 0.5 : freq * 1.414,
      now,
      0.06,
    );

    // Periodic -> pure harmonic; escaping/chaotic -> rich FM shimmer
    const modDepth = orbit.escaped ? 180 : apparentPeriod ? 4 : 95;
    const cutoff = orbit.escaped ? Math.min(4800, 900 + (orbit.escapeIter ?? 10) * 18) : apparentPeriod ? 1100 : 2600;
    const gainLevel = orbit.escaped ? this.volume * 0.2 : this.volume * 0.32;

    this.modGain.gain.setTargetAtTime(modDepth, now, 0.05);
    this.filter.frequency.setTargetAtTime(cutoff, now, 0.06);
    this.masterGain.gain.setTargetAtTime(gainLevel, now, 0.05);
  }
}
