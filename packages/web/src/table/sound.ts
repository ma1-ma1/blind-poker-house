/**
 * The table's sounds, made by Web Audio on the spot: no files. A short burst
 * of noise for cards and chips, a soft tone for the signals. Browsers let a
 * page sound only after the first touch, so the context starts on it.
 * Which sound plays and how loud is decided in state.ts (soundsFor).
 */
import type { SoundName } from './state';

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (context !== null) return context;
  const Ctor = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (Ctor === undefined) return null;
  try {
    context = new Ctor();
  } catch {
    return null;
  }
  return context;
}

/** Called on the first touch or key: from then on the page may sound. */
export function unlockSound(): void {
  const ctx = audio();
  if (ctx !== null && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
}

function noise(ctx: AudioContext, at: number, length: number, volume: number, frequency: number): void {
  const frames = Math.max(1, Math.floor(ctx.sampleRate * length));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let k = 0; k < frames; k += 1) data[k] = (Math.random() * 2 - 1) * (1 - k / frames) ** 2;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = frequency;
  filter.Q.value = 0.9;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(at);
}

function tone(ctx: AudioContext, at: number, frequency: number, length: number, volume: number): void {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(volume, at + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

export function playSound(name: SoundName, volume: number): void {
  const ctx = audio();
  if (ctx === null || ctx.state !== 'running') return;
  const t = ctx.currentTime + 0.01;
  const v = Math.max(0, Math.min(1, volume));
  switch (name) {
    case 'deal':
      noise(ctx, t, 0.05, 0.5 * v, 2500);
      noise(ctx, t + 0.09, 0.05, 0.5 * v, 2500);
      break;
    case 'street':
      noise(ctx, t, 0.06, 0.45 * v, 2200);
      break;
    case 'check':
      noise(ctx, t, 0.03, 0.7 * v, 600);
      noise(ctx, t + 0.12, 0.03, 0.7 * v, 600);
      break;
    case 'chips':
      for (let k = 0; k < 3; k += 1) noise(ctx, t + k * 0.05, 0.035, 0.45 * v, 4200);
      break;
    case 'fold':
      noise(ctx, t, 0.16, 0.3 * v, 1200);
      break;
    case 'turn':
      tone(ctx, t, 660, 0.25, 0.25 * v);
      break;
    case 'win':
      [523, 659, 784].forEach((f, k) => tone(ctx, t + k * 0.11, f, 0.3, 0.22 * v));
      break;
    case 'chat':
      tone(ctx, t, 880, 0.12, 0.12 * v);
      break;
    case 'warn':
      tone(ctx, t, 880, 0.18, 0.35 * v);
      tone(ctx, t + 0.25, 880, 0.18, 0.35 * v);
      break;
    default:
      // The questions to me and the host's requests: two soft rising notes.
      tone(ctx, t, 587, 0.18, 0.3 * v);
      tone(ctx, t + 0.16, 784, 0.25, 0.3 * v);
  }
}
