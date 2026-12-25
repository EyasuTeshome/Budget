/**
 * Procedural Web Audio synthesizer for Layover.
 * Produces tactile clicks, transit chimes, and alert tones with zero external files.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Autoplay gesture policy — safely ignored until next user gesture
      });
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0,
    endFreq?: number,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.015);
  }

  playSnap(): void {
    this.tone(540, 0.045, 'triangle', 0.07, 0, 680);
  }

  playTrackBuild(): void {
    this.tone(440, 0.08, 'sine', 0.09, 0, 587);
    this.tone(659, 0.11, 'triangle', 0.08, 0.045);
  }

  playTrackRefund(): void {
    this.tone(494, 0.07, 'triangle', 0.08, 0, 330);
  }

  playInvalid(): void {
    this.tone(180, 0.09, 'sawtooth', 0.05, 0, 140);
  }

  playDeliver(): void {
    this.tone(784, 0.07, 'sine', 0.055, 0);
    this.tone(1046, 0.1, 'sine', 0.045, 0.04);
  }

  playWarning(): void {
    this.tone(330, 0.1, 'triangle', 0.07, 0);
    this.tone(294, 0.12, 'triangle', 0.07, 0.12);
  }

  playStrike(): void {
    this.tone(220, 0.18, 'sawtooth', 0.08, 0, 155);
    this.tone(165, 0.24, 'triangle', 0.09, 0.14, 110);
  }

  playWaveClear(): void {
    this.tone(523.25, 0.14, 'triangle', 0.09, 0);
    this.tone(659.25, 0.14, 'triangle', 0.09, 0.09);
    this.tone(783.99, 0.18, 'triangle', 0.1, 0.18);
    this.tone(1046.5, 0.26, 'sine', 0.09, 0.28);
  }

  playPerkPick(): void {
    this.tone(587.33, 0.11, 'sine', 0.08, 0);
    this.tone(880, 0.18, 'triangle', 0.09, 0.07);
  }

  playClick(): void {
    this.tone(420, 0.035, 'sine', 0.055, 0, 380);
  }
}
