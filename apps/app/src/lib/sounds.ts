import { soundsOn } from '@/lib/first-run';

/**
 * Rusuban's own small sounds on the web (and in the Mac app), drawn live with WebAudio: a quick
 * swoosh when you send, two soft bell notes when your agent answers, three rising ones when
 * something new needs you. Quiet by design, and off with one switch in Settings.
 */
export type Sound = 'send' | 'receive' | 'notify';

const NOTES: Record<
  Exclude<Sound, 'send'>,
  { f: number; at: number; dur: number; gain: number }[]
> = {
  // Your agent answered: two soft notes, a fourth apart.
  receive: [
    { f: 1046.5, at: 0, dur: 0.5, gain: 0.08 },
    { f: 1396.9, at: 0.11, dur: 0.7, gain: 0.07 },
  ],
  // Something needs you: three rising notes.
  notify: [
    { f: 880, at: 0, dur: 0.45, gain: 0.07 },
    { f: 1108.7, at: 0.1, dur: 0.45, gain: 0.07 },
    { f: 1318.5, at: 0.2, dur: 0.8, gain: 0.065 },
  ],
};

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let last = 0;

/** A short swoosh: noise through a band that sweeps up, like air moving past. */
function swoosh(c: AudioContext, t0: number) {
  if (!noise) {
    noise = c.createBuffer(1, Math.floor(c.sampleRate * 0.4), c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = c.createBufferSource();
  src.buffer = noise;
  const band = c.createBiquadFilter();
  band.type = 'bandpass';
  band.Q.value = 1.4;
  band.frequency.setValueAtTime(420, t0);
  band.frequency.exponentialRampToValueAtTime(3200, t0 + 0.2);
  const amp = c.createGain();
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(0.32, t0 + 0.07);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
  src.connect(band).connect(amp).connect(c.destination);
  src.start(t0);
  src.stop(t0 + 0.3);
}

/** A soft bell: a sine with a faster-fading overtone, so it rings rather than beeps. */
function bell(c: AudioContext, f: number, t0: number, dur: number, gain: number) {
  for (const [mult, g, d] of [
    [1, gain, dur],
    [2.76, gain * 0.25, dur * 0.45],
  ] as const) {
    const osc = c.createOscillator();
    const amp = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f * mult, t0);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(g, t0 + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    osc.connect(amp).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + d + 0.02);
  }
}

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
    if (sound === 'send') {
      swoosh(ctx, t0);
      return;
    }
    for (const n of NOTES[sound]) bell(ctx, n.f, t0 + n.at, n.dur, n.gain);
  } catch {
    // No audio here: stay silent.
  }
}
