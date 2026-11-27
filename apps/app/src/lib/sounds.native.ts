import { requireOptionalNativeModule } from 'expo';
import * as Haptics from 'expo-haptics';
import { soundsOn } from '@/lib/first-run';

/**
 * The same three sounds on iPhone and Android, from small files (rendered from the same notes as
 * the web's). A build made before the audio module was added has no player: it keeps a light
 * haptic tap instead, so an over-the-air update never crashes an older build.
 */
export type Sound = 'send' | 'receive' | 'notify';

const FILES: Record<Sound, number> = {
  send: require('../../assets/sounds/send.wav'),
  receive: require('../../assets/sounds/receive.wav'),
  notify: require('../../assets/sounds/notify.wav'),
};

type Player = { seekTo: (s: number) => Promise<void>; play: () => void };
type AudioLib = {
  createAudioPlayer: (src: number) => Player;
  setAudioModeAsync: (m: Record<string, unknown>) => Promise<void>;
};

const audio: AudioLib | null = (() => {
  if (!requireOptionalNativeModule('ExpoAudio')) return null;
  try {
    const lib = require('expo-audio') as AudioLib;
    // Respect the silent switch and mix with whatever else is playing.
    void lib.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' });
    return lib;
  } catch {
    return null;
  }
})();

const players: Partial<Record<Sound, Player>> = {};
let last = 0;

export function play(sound: Sound): void {
  if (!soundsOn()) return;
  const now = Date.now();
  if (now - last < 250) return;
  last = now;
  if (!audio) {
    void Haptics.impactAsync(
      sound === 'send' ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Soft,
    ).catch(() => {});
    return;
  }
  try {
    players[sound] ??= audio.createAudioPlayer(FILES[sound]);
    const p = players[sound];
    void p.seekTo(0).then(() => p.play());
  } catch {
    // No sound this time.
  }
}
