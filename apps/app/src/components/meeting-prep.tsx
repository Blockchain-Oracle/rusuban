import { randomUUID } from 'expo-crypto';
import { openURL } from 'expo-linking';
import { router } from 'expo-router';
import { Sparkles, Video } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { timeAgo } from '@/lib/format';
import type { Item } from '@/lib/items';

interface Prep {
  docs: { id: string; name: string; url: string | null }[];
  lastThread: { threadId: string; subject: string; from: string; at: number } | null;
  note: string | null;
  failed?: boolean;
}

/**
 * The prep under the next meeting (PLAN S04): the agent's one-line note, the Drive docs that
 * look related, and the last email with the attendees. "Prep me" opens a chat about it.
 */
export function MeetingPrep({ event }: { event: Item }) {
  const d = event.detail as { meet?: string | null; attendees?: string[]; prep?: Prep };
  const prep = d.prep && !d.prep.failed ? d.prep : null;
  const others = Math.max(0, (d.attendees?.length ?? 1) - 1);
  const ask = () =>
    router.push({ pathname: '/chat/[id]', params: { id: randomUUID(), item: event.id } });

  return (
    <View className="gap-3 rounded-tile bg-tab-card p-3">
      {prep?.note ? (
        <View className="flex-row items-start gap-2">
          <Sparkles size={14} color="#097BFF" style={{ marginTop: 3 }} />
          <Text className="flex-1 text-[14px] leading-5 text-ink">{prep.note}</Text>
        </View>
      ) : (
        <Text className="text-[13px] text-muted">
          {others
            ? `With ${others} other${others === 1 ? '' : 's'}. Your agent prepares this 12 hours before.`
            : 'Just you on this one.'}
        </Text>
      )}
      {prep?.docs.map((doc) => (
        <Pressable
          key={doc.id}
          disabled={!doc.url}
          onPress={() => doc.url && void openURL(doc.url)}
          className="flex-row items-center gap-2 active:opacity-70"
        >
          <LogoTile slug="google-drive" name="Drive" size={22} />
          <Text className="flex-1 text-[13px] text-ink" numberOfLines={1}>
            {doc.name}
          </Text>
        </Pressable>
      ))}
      {prep?.lastThread ? (
        <View className="flex-row items-center gap-2">
          <LogoTile slug="gmail" name="Gmail" size={22} />
          <Text className="flex-1 text-[13px] text-ink" numberOfLines={1}>
            {prep.lastThread.subject}
          </Text>
          <Text className="text-[12px] text-muted">
            {prep.lastThread.from} · {timeAgo(prep.lastThread.at)}
          </Text>
        </View>
      ) : null}
      <View className="flex-row gap-2">
        <Pressable onPress={ask} className="rounded-lg bg-primary px-3 py-1.5 active:opacity-80">
          <Text className="font-sans-medium text-[13px] text-primary-ink">Prep me</Text>
        </Pressable>
        {d.meet ? (
          <Pressable
            onPress={() => void openURL(d.meet as string)}
            className="flex-row items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 active:opacity-70"
          >
            <Video size={13} color="#A3A3A3" />
            <Text className="text-[13px] text-muted">Join</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
