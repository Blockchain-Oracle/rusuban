import { useLocalSearchParams } from 'expo-router';
import { Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Card, Field, Loading, Note, Page, Pill } from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { type Memory, SOURCE_LOGO, SOURCE_NAME, useMemory, useMemoryAction } from '@/lib/you';

/** Memory (surfaces §6, C11, R6): what Rusuban keeps, by source, and how to make it forget. */
export default function MemoryScreen() {
  const params = useLocalSearchParams<{ source?: string }>();
  const [source, setSource] = useState<string | null>(params.source ?? null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState('');
  const [confirm, setConfirm] = useState(false);
  const m = useMemory(source, q);
  const act = useMemoryAction();
  const sources = m.data?.sources ?? [];
  const total = sources.reduce((n, s) => n + s.count, 0);
  const current = sources.find((s) => s.source === source);

  return (
    <Page muted="Memory," title="what Rusuban keeps about you">
      {m.data && !m.data.pinecone ? (
        <Note tone="danger">Pinecone isn't connected: memory works on keywords only.</Note>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2"
      >
        <SourceTab label={`All · ${total}`} active={!source} onPress={() => setSource(null)} />
        {sources.map((s) => (
          <SourceTab
            key={s.source}
            label={`${SOURCE_NAME[s.source] ?? s.source} · ${s.count}`}
            logo={SOURCE_LOGO[s.source]}
            active={source === s.source}
            onPress={() => {
              setSource(s.source);
              setConfirm(false);
            }}
          />
        ))}
      </ScrollView>

      <Card>
        <Field value={q} onChangeText={setQ} placeholder="Search memory…" />
        <View className="flex-row items-center gap-2">
          <Field
            value={adding}
            onChangeText={setAdding}
            placeholder="Add a fact: Dana is my accountant"
            className="flex-1"
            onSubmitEditing={() =>
              adding.trim().length >= 3 &&
              act.mutate({ action: 'add', fact: adding }, { onSuccess: () => setAdding('') })
            }
          />
          <Pill
            label="Add"
            icon={Plus}
            tone="primary"
            disabled={adding.trim().length < 3}
            onPress={() =>
              act.mutate({ action: 'add', fact: adding }, { onSuccess: () => setAdding('') })
            }
          />
        </View>
      </Card>

      {m.isLoading ? <Loading /> : null}
      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        {(m.data?.items ?? []).length === 0 && !m.isLoading ? (
          <Text className="px-3 py-4 text-[14px] text-muted">
            {q
              ? 'Nothing matches.'
              : 'Nothing kept yet. Facts arrive from chat ("remember…") and from mail that needs you.'}
          </Text>
        ) : null}
        {(m.data?.items ?? []).map((x) => (
          <FactRow key={x.id} m={x} />
        ))}
      </View>

      {source && current ? (
        <Card title={`Forget everything from ${SOURCE_NAME[source] ?? source}`}>
          <Note>
            Deletes all {current.count} fact{current.count === 1 ? '' : 's'} here and the whole{' '}
            {source} namespace in Pinecone. This can't be undone.
          </Note>
          {confirm ? (
            <View className="flex-row flex-wrap gap-2">
              <Pill
                label={act.isPending ? 'Forgetting…' : `Yes, forget ${current.count}`}
                icon={Trash2}
                tone="danger"
                onPress={() =>
                  act.mutate(
                    { action: 'forget-source', source },
                    {
                      onSuccess: () => {
                        setConfirm(false);
                        setSource(null);
                      },
                    },
                  )
                }
              />
              <Pill label="Keep" onPress={() => setConfirm(false)} />
            </View>
          ) : (
            <View className="flex-row">
              <Pill
                label="Forget everything"
                icon={Trash2}
                tone="danger"
                onPress={() => setConfirm(true)}
              />
            </View>
          )}
        </Card>
      ) : null}
    </Page>
  );
}

function SourceTab({
  label,
  logo,
  active,
  onPress,
}: {
  label: string;
  logo?: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      className={cn(
        'flex-row items-center gap-2 rounded-full border px-3 py-1.5',
        active ? 'border-primary bg-primary/10' : 'border-line bg-surface',
      )}
    >
      {logo ? <LogoTile slug={logo} name={label} size={20} /> : null}
      <Text className={cn('text-[13px]', active ? 'text-primary' : 'text-ink')}>{label}</Text>
    </Pressable>
  );
}

function FactRow({ m }: { m: Memory }) {
  const act = useMemoryAction();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.fact);
  const logo = SOURCE_LOGO[m.source];
  return (
    <View className="gap-2 px-3 py-3">
      <View className="flex-row items-start gap-3">
        {logo ? (
          <LogoTile slug={logo} name={m.source} size={26} />
        ) : (
          <View className="h-[26px] w-[26px] items-center justify-center rounded-tile bg-tab-card">
            <Text className="text-[11px] text-muted">
              {(SOURCE_NAME[m.source] ?? m.source).slice(0, 1)}
            </Text>
          </View>
        )}
        <View className="flex-1 gap-0.5">
          {editing ? (
            <Field value={text} onChangeText={setText} multiline autoFocus label="Edit fact" />
          ) : (
            <Text
              className={cn(
                'text-[14px] leading-5',
                m.offAt ? 'text-muted line-through' : 'text-ink',
              )}
            >
              {m.fact}
            </Text>
          )}
          <Text className="text-[12px] text-muted">
            {SOURCE_NAME[m.source] ?? m.source} · {timeAgo(m.createdAt)}
            {m.pineconeId ? '' : ' · local only'}
            {m.offAt ? ' · off' : ''}
          </Text>
        </View>
        <Switch
          value={!m.offAt}
          onValueChange={(on) => act.mutate({ action: 'off', id: m.id, off: !on })}
          trackColor={{ true: '#097BFF', false: undefined }}
          accessibilityLabel="Use this fact"
        />
      </View>
      <View className="flex-row gap-2 pl-[38px]">
        {editing ? (
          <>
            <Pill
              label="Save"
              tone="primary"
              disabled={text.trim().length < 3}
              onPress={() =>
                act.mutate(
                  { action: 'edit', id: m.id, fact: text },
                  { onSuccess: () => setEditing(false) },
                )
              }
            />
            <Pill label="Cancel" onPress={() => setEditing(false)} />
          </>
        ) : (
          <>
            <Pill label="Edit" onPress={() => setEditing(true)} />
            <Pill
              label="Forget"
              tone="danger"
              onPress={() => act.mutate({ action: 'forget', id: m.id })}
            />
          </>
        )}
      </View>
    </View>
  );
}
