/**
 * Voice on the web and the Mac: ElevenLabs' browser SDK (WebRTC). The microphone needs a secure
 * page, which every Rusuban address is.
 */
export { ConversationProvider, useConversation } from '@elevenlabs/react';

export const voiceSupported = (): boolean =>
  typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
