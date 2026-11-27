import { useQuery } from '@tanstack/react-query';
import { type Href, router } from 'expo-router';
import { AlertTriangle, ArrowRight } from 'lucide-react-native';
import { Platform, Pressable, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { useAgent } from '@/lib/session';

const MONO = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, Menlo, monospace',
});

type Where = 'home' | 'inbox' | 'rules' | 'settings';

interface Condition {
  id: string;
  copy: string;
  fix: string | null;
  fixCopy: string | null;
  where: Where[];
  level: 'warning' | 'info';
}

export function useConditions() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['home', 'conditions'],
    queryFn: () => api<{ items: Condition[] }>(agent, '/api/conditions'),
    staleTime: 60_000,
  });
}

/**
 * Why something isn't working right now, in one line, with the exact fix: a screen to open, or
 * the setup command to run on the Mac. Never a silent gap.
 */
export function ConditionBanners({ where }: { where: Where }) {
  const q = useConditions();
  const list = (q.data?.items ?? []).filter(
    (c) => c.level === 'warning' && c.where.includes(where),
  );
  if (!list.length) return null;
  return (
    <View className="gap-2">
      {list.map((c) => {
        const place = c.fix?.startsWith('place:') ? c.fix.slice('place:'.length) : null;
        const cli = c.fix?.startsWith('cli:') ? c.fix.slice('cli:'.length) : null;
        return (
          <View key={c.id} className="gap-2 rounded-card border border-orange/40 bg-orange/10 p-4">
            <View className="flex-row items-start gap-2.5">
              <AlertTriangle size={16} color="#FC9C06" />
              <Text className="flex-1 text-[14px] leading-5 text-ink">{c.copy}.</Text>
            </View>
            {place ? (
              <Pressable
                onPress={() => router.push(place as Href)}
                className="flex-row items-center gap-1.5 self-start pl-6"
              >
                <Text className="font-sans-medium text-[14px] text-primary">{c.fixCopy}</Text>
                <ArrowRight size={14} color="#097BFF" />
              </Pressable>
            ) : null}
            {cli ? (
              <View className="gap-1 pl-6">
                <Text className="text-[13px] text-muted">{c.fixCopy}: run this on your Mac</Text>
                <Text
                  selectable
                  className="rounded-lg bg-tab-card px-2.5 py-1.5 text-[12px] text-ink"
                  style={{ fontFamily: MONO }}
                >
                  {cli}
                </Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
