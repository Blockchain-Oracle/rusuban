import type { ReactNode } from 'react';
import { NativeModules } from 'react-native';

/**
 * Voice on phones: ElevenLabs' React Native SDK over LiveKit's WebRTC. Builds made before voice
 * was added have no WebRTC module: there the SDK is never loaded and the voice button is hidden.
 */
export const voiceSupported = (): boolean => Boolean(NativeModules.WebRTCModule);

type Sdk = typeof import('@elevenlabs/react-native');
const sdk: Sdk | null = voiceSupported() ? (require('@elevenlabs/react-native') as Sdk) : null;

const Passthrough = ({ children }: { children?: ReactNode }) => children;

export const ConversationProvider = (sdk?.ConversationProvider ??
  Passthrough) as Sdk['ConversationProvider'];
export const useConversation = (sdk?.useConversation ??
  (() => null)) as unknown as Sdk['useConversation'];
