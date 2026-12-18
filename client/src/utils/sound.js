// Lightweight Web Audio API sound synthesizer with autoplay & overlap protection

const STORAGE_ENABLED_KEY = 'quizpulse_sound_enabled';
const STORAGE_VOLUME_KEY = 'quizpulse_sound_volume';

class SoundManager {
  constructor() {
    this.ctx = null;
    this.enabled = localStorage.getItem(STORAGE_ENABLED_KEY) !== 'false';
    const savedVol = Number(localStorage.getItem(STORAGE_VOLUME_KEY));
    this.volume = Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.55;
    this.lastPlayed = new Map();
    this.listeners = new Set();

    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.unlock();
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
  }

  getContext() {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    return this.ctx;
  }

  unlock() {
    const ctx = this.getContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
    localStorage.setItem(STORAGE_ENABLED_KEY, String(this.enabled));
    if (this.enabled) this.unlock();
    this.notify();
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, Number(val)));
    localStorage.setItem(STORAGE_VOLUME_KEY, String(this.volume));
    this.notify();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) {
      fn({ enabled: this.enabled, volume: this.volume });
    }
  }

  canPlay(key, cooldownMs = 150) {
    if (!this.enabled || this.volume <= 0.01) return false;
    const now = performance.now();
    const prev = this.lastPlayed.get(key) || 0;
    if (now - prev < cooldownMs) return false;
    this.lastPlayed.set(key, now);
    return true;
  }

  playTone(freq, duration = 0.14, type = 'sine', gainScale = 0.3, delay = 0) {
    const ctx = this.getContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);

      const peak = Math.max(0.001, this.volume * gainScale);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore Web Audio errors when autoplay is blocked
    }
  }

  playPlayerJoin() {
    if (!this.canPlay('join', 250)) return;
    this.playTone(523.25, 0.11, 'sine', 0.22, 0);
    this.playTone(659.25, 0.14, 'sine', 0.24, 0.08);
  }

  playNewQuestion() {
    if (!this.canPlay('question', 400)) return;
    this.playTone(440, 0.1, 'triangle', 0.22, 0);
    this.playTone(554.37, 0.1, 'triangle', 0.22, 0.08);
    this.playTone(659.25, 0.18, 'triangle', 0.25, 0.16);
  }

  playCountdownTick(secondsLeft) {
    if (!this.canPlay(`tick_${secondsLeft}`, 700)) return;
    const freq = secondsLeft === 1 ? 880 : 660;
    this.playTone(freq, 0.09, 'sine', 0.22, 0);
  }

  playCorrect() {
    if (!this.canPlay('correct', 300)) return;
    this.playTone(523.25, 0.12, 'triangle', 0.25, 0);
    this.playTone(659.25, 0.12, 'triangle', 0.25, 0.09);
    this.playTone(783.99, 0.22, 'triangle', 0.28, 0.18);
  }

  playWrong() {
    if (!this.canPlay('wrong', 300)) return;
    this.playTone(280, 0.14, 'sawtooth', 0.14, 0);
    this.playTone(210, 0.22, 'sawtooth', 0.14, 0.11);
  }

  playTimeUp() {
    if (!this.canPlay('timeup', 400)) return;
    this.playTone(440, 0.12, 'square', 0.12, 0);
    this.playTone(349.23, 0.2, 'square', 0.12, 0.12);
  }

  playLeaderboard() {
    if (!this.canPlay('leaderboard', 400)) return;
    this.playTone(587.33, 0.1, 'sine', 0.2, 0);
    this.playTone(880, 0.18, 'sine', 0.22, 0.09);
  }

  playQuizComplete() {
    if (!this.canPlay('complete', 800)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, idx === 3 ? 0.35 : 0.13, 'triangle', 0.26, idx * 0.1);
    });
  }
}

export const soundManager = new SoundManager();
