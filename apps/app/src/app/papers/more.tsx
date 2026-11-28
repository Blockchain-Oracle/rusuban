import { router, useLocalSearchParams } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { useAddPaper, useFindMore } from '@/lib/papers';
import { RequirePaired } from '@/lib/session';

/**
 * Find more like these: open-access papers related to the folder's, each with a box to tick;
 * only the ones picked are added (each with its PDF).
 */
export default function FindMoreScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequirePaired>
      <Sheet label="Find more" width={640}>
        <FindMore folderId={id} />
      </Sheet>
    </RequirePaired>
  );
}

function FindMore({ folderId }: { folderId: string }) {
  const q = useFindMore(folderId);
  const add = useAddPaper(folderId);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<{ done: number; of: number } | null>(null);
  if (q.isLoading) return <Loading />;
  const items = (q.data?.items ?? []).filter((p) => p.doi);
  if (q.isError)
    return (
      <View className="gap-3">
        <Text className="text-[15px] text-danger">Couldn’t search right now.</Text>
        <Action label="Try again" onPress={() => void q.refetch()} />
      </View>
    );
  if (!items.length)
    return (
      <Text className="text-[15px] text-muted">
        {q.data?.note === 'needs_doi'
          ? 'Add a paper with a DOI first; more are found from it.'
          : 'Nothing new found for these papers.'}
      </Text>
    );
  const toggle = (doi: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(doi)) n.delete(doi);
      else n.add(doi);
      return n;
    });
  const addPicked = async () => {
    const dois = [...picked];
    setAdding({ done: 0, of: dois.length });
    for (const [i, doi] of dois.entries()) {
      await add.mutateAsync(doi).catch(() => undefined);
      setAdding({ done: i + 1, of: dois.length });
    }
    // Back to the folder, whether it is open beneath this list or not.
    router.dismissTo({ pathname: '/papers/[id]', params: { id: folderId } });
  };
  return (
    <View className="gap-4">
      <Text className="font-sans-medium text-[20px] leading-7 text-ink">Pick the ones to add</Text>
      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        {items.map((p) => {
          const on = picked.has(p.doi as string);
          return (
            <Pressable
              key={p.doi}
              onPress={() => toggle(p.doi as string)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              className="flex-row gap-3 rounded-tile px-3 py-3 active:opacity-70 web:hover:bg-tab-card"
            >
              <View
                className={cn(
                  'mt-0.5 h-5 w-5 items-center justify-center rounded-md border',
                  on ? 'border-primary bg-primary' : 'border-line',
                )}
              >
                {on ? <Check size={13} color="#FFFFFF" strokeWidth={3} /> : null}
              </View>
              <View className="flex-1 gap-0.5">
                <Text className="font-sans-medium text-[15px] leading-5 text-ink">{p.title}</Text>
                <Text className="text-[13px] text-muted" numberOfLines={1}>
                  {[p.year, p.venue, p.authors].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Action
        label={
          adding
            ? `Adding ${adding.done} of ${adding.of}…`
            : picked.size
              ? `Add ${picked.size} paper${picked.size === 1 ? '' : 's'}`
              : 'Pick papers to add'
        }
        primary
        disabled={!picked.size || Boolean(adding)}
        onPress={() => void addPicked()}
      />
    </View>
  );
}
