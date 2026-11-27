import { soundsOn } from '@/lib/first-run';

/**
 * Rusuban's own small sounds on the web (and in the Mac app), drawn live with WebAudio: a soft
 * upward blip when you send, a two-note chime when the agent answers, three rising notes when
 * something new needs you. Quiet by design, and off with one switch in Settings.
 */
export type Sound = 'send' | 'receive' | 'notify';

const NOTES: Record<Sound, { f: number; to?: number; at: number; dur: number; gain: number }[]> = {
  send: [{ f: 540, to: 900, at: 0, dur: 0.16, gain: 0.09 }],
  receive: [
    { f: 784, at: 0, dur: 0.22, gain: 0.07 },
    { f: 1047, at: 0.09, dur: 0.3, gain: 0.06 },
  ],
  notify: [
    { f: 659, at: 0, dur: 0.2, gain: 0.06 },
    { f: 880, at: 0.08, dur: 0.22, gain: 0.06 },
    { f: 1319, at: 0.16, dur: 0.34, gain: 0.05 },
  ],
};

let ctx: AudioContext | null = null;
let last = 0;

export function play(sound: Sound): void {
  if (!soundsOn() || typeof window === 'undefined') return;
  // Never a burst: a run that ends with three notes at once chimes once.
  const now = Date.now();
  if (now - last < 250) return;
  last = now;
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    ctx ??= new Ctx();
    // Browsers start audio suspended until the page has been interacted with.
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.01;
    for (const n of NOTES[sound]) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = sound === 'send' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(n.f, t0 + n.at);
      if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, t0 + n.at + n.dur);
      amp.gain.setValueAtTime(0.0001, t0 + n.at);
      amp.gain.exponentialRampToValueAtTime(n.gain, t0 + n.at + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
      osc.connect(amp).connect(ctx.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.dur + 0.02);
    }
  } catch {
    // No audio here: stay silent.
  }
}
