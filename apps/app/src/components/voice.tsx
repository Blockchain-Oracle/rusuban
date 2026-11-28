import { randomUUID } from 'expo-crypto';
import { AudioLines, Mic, MicOff, PhoneOff } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useAgent } from '@/lib/session';
import { useConversation, voiceSupported } from '@/lib/voice-sdk';

interface Session {
  agentId: string;
  token: string | null;
  signedUrl: string | null;
  threadId: string;
  ownerName: string;
}

/** The button beside the ask box that starts talking. Hidden where voice can't run. */
export function VoiceButton({ onPress }: { onPress: () => void }) {
  // bg-ink is black in light mode and white in dark: the icon takes the opposite colour.
  const dark = useColorScheme().colorScheme === 'dark';
  if (!voiceSupported()) return null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Talk to your agent"
      className="h-10 w-10 items-center justify-center rounded-[14px] bg-ink active:opacity-80 web:hover:opacity-90"
    >
      <AudioLines size={18} color={dark ? '#000000' : '#FFFFFF'} />
    </Pressable>
  );
}

/**
 * Talking with the agent, in place of the ask box: the orb listens and speaks, the last words
 * show as captions, and everything said lands in this thread as text. Jobs it starts pop up as
 * they open.
 */
export function VoiceBar({ threadId, onEnd }: { threadId: string; onEnd: () => void }) {
  const agent = useAgent();
  const [lines, setLines] = useState<{ who: 'you' | 'agent'; text: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const ended = useRef(false);
  /** Why the call ended, shown with Talk again instead of the bar just disappearing. */
  const [over, setOver] = useState<string | null>(null);
  /** Each start is a new call: ElevenLabs sends its id with every turn, so a repeat is the same turn. */
  const [attempt, setAttempt] = useState(0);
  const conv = useConversation({
    micMuted: muted,
    onMessage: (m: { message: string; source?: string; role?: string }) => {
      const who = (m.role ?? m.source) === 'user' ? 'you' : 'agent';
      if (m.message?.trim()) setLines((l) => [...l.slice(-1), { who, text: m.message }]);
    },
    onError: (message: string) => setError(message || 'The voice line dropped.'),
    onDisconnect: (details?: {
      reason?: string;
      message?: string;
      context?: { type?: string };
    }) => {
      if (ended.current) return;
      // The owner pressed End: close. Anything else says why the call ended.
      if (details?.reason === 'user') return onEnd();
      setOver(
        details?.reason === 'agent'
          ? 'Call ended. Everything we did is in this chat.'
          : details?.context?.type === 'max_duration_exceeded'
            ? "That's our time. Everything we did is in this chat."
            : `The line dropped${details?.message ? `: ${details.message}` : '.'} What was said is in this chat.`,
      );
    },
  });

  // One session per bar: it starts when the bar opens and ends when it closes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: start once, end on close
  useEffect(() => {
    let cancelled = false;
    ended.current = false;
    (async () => {
      try {
        const s = await api<Session>(agent, '/api/voice/session', { body: { threadId } });
        if (cancelled || !conv) return;
        const dynamicVariables = {
          thread_id: s.threadId,
          owner_name: s.ownerName,
          voice_session: randomUUID(),
        };
        if (s.token)
          await Promise.resolve(
            conv.startSession({
              conversationToken: s.token,
              connectionType: 'webrtc',
              dynamicVariables,
            }),
          );
        else if (s.signedUrl)
          await Promise.resolve(
            conv.startSession({
              signedUrl: s.signedUrl,
              connectionType: 'websocket',
              dynamicVariables,
            }),
          );
      } catch {
        if (!cancelled) setError("Couldn't start voice. Check that ElevenLabs is connected.");
      }
    })();
    return () => {
      cancelled = true;
      ended.current = true;
      conv?.endSession();
    };
  }, [attempt]);

  const status = conv?.status ?? 'disconnected';
  const speaking = Boolean(conv?.isSpeaking);
  const live = status === 'connected';
  const word = over
    ? over
    : error
      ? error
      : !live
        ? 'Connecting…'
        : muted
          ? 'Muted'
          : speaking
            ? 'Speaking'
            : 'Listening';
  const caption = lines.at(-1);
  const end = () => {
    ended.current = true;
    conv?.endSession();
    onEnd();
  };

  return (
    <View className="flex-row items-center gap-3 rounded-[22px] border border-line bg-surface p-2 pl-3">
      <Orb live={live} speaking={speaking} muted={muted} />
      <View className="min-h-10 flex-1 justify-center">
        <Text
          className={cn(
            'font-sans-medium text-[14px]',
            error && !over ? 'text-danger' : 'text-ink',
          )}
          numberOfLines={2}
        >
          {word}
        </Text>
        {caption && !error ? (
          <Text className="text-[13px] leading-[18px] text-muted" numberOfLines={2}>
            {caption.who === 'you' ? 'You: ' : ''}
            {caption.text}
          </Text>
        ) : !error ? (
          <Text className="text-[13px] text-muted" numberOfLines={1}>
            Say what you need: "check my email, then research…"
          </Text>
        ) : null}
      </View>
      {live && !over ? (
        <Pressable
          onPress={() => setMuted((m) => !m)}
          accessibilityLabel={muted ? 'Unmute' : 'Mute'}
          className={cn(
            'h-10 w-10 items-center justify-center rounded-[14px]',
            muted ? 'bg-orange/20' : 'bg-tab-card',
          )}
        >
          {muted ? <MicOff size={17} color="#FC9C06" /> : <Mic size={17} color="#A3A3A3" />}
        </Pressable>
      ) : null}
      {over || error ? (
        <>
          <Pressable
            onPress={() => {
              setOver(null);
              setError(null);
              setLines([]);
              setAttempt((n) => n + 1);
            }}
            accessibilityRole="button"
            className="h-10 flex-row items-center gap-1.5 rounded-[14px] bg-primary px-3 active:opacity-80"
          >
            <Mic size={15} color="#FFFFFF" />
            <Text className="font-sans-medium text-[13px] text-primary-ink">Talk again</Text>
          </Pressable>
          <Pressable
            onPress={end}
            accessibilityRole="button"
            accessibilityLabel="Close"
            className="h-10 items-center justify-center rounded-[14px] bg-tab-card px-3 active:opacity-80"
          >
            <Text className="font-sans-medium text-[13px] text-ink">Close</Text>
          </Pressable>
        </>
      ) : (
        <Pressable
          onPress={end}
          accessibilityRole="button"
          accessibilityLabel="End the conversation"
          className="h-10 flex-row items-center gap-1.5 rounded-[14px] bg-danger px-3 active:opacity-80"
        >
          <PhoneOff size={15} color="#FFFFFF" />
          <Text className="font-sans-medium text-[13px] text-white">End</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Breathes while listening, pulses while speaking, rests while connecting or muted. */
function Orb({ live, speaking, muted }: { live: boolean; speaking: boolean; muted: boolean }) {
  const scale = useSharedValue(1);
  const glow = useSharedValue(0.35);
  useEffect(() => {
    cancelAnimation(scale);
    cancelAnimation(glow);
    if (!live || muted) {
      scale.value = withTiming(1, { duration: 300 });
      glow.value = withTiming(0.2, { duration: 300 });
      return;
    }
    const d = speaking ? 260 : 1400;
    const to = speaking ? 1.22 : 1.08;
    scale.value = withRepeat(
      withSequence(
        withTiming(to, { duration: d, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: d, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
    );
    glow.value = withTiming(speaking ? 0.6 : 0.35, { duration: 300 });
  }, [live, speaking, muted, scale, glow]);
  const ring = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: glow.value,
  }));
  const core = useAnimatedStyle(() => ({ transform: [{ scale: 0.9 + (scale.value - 1) * 0.5 }] }));
  return (
    <View className="h-10 w-10 items-center justify-center">
      <Animated.View
        style={[
          {
            position: 'absolute',
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: '#097BFF',
          },
          ring,
        ]}
      />
      <Animated.View
        style={[
          {
            width: 28,
            height: 28,
            borderRadius: 14,
            backgroundColor: muted ? '#A3A3A3' : '#097BFF',
            alignItems: 'center',
            justifyContent: 'center',
          },
          core,
        ]}
      >
        <AudioLines size={14} color="#FFFFFF" />
      </Animated.View>
    </View>
  );
}
