import { History, Save } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Card, Field, Loading, Note, Page, Pill } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { useAgentAction, useAgentInfo } from '@/lib/you';

/** The agent: its Sprite, checkpoints and Rewind. */
export default function AgentScreen() {
  const q = useAgentInfo();
  const act = useAgentAction();
  const [pick, setPick] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [started, setStarted] = useState<string | null>(null);
  const a = q.data;

  return (
    <Page muted="Your agent," title={a?.cloud ? 'on Rusuban Cloud' : 'on its own Fly Sprite'}>
      {q.isLoading ? <Loading /> : null}
      {a ? (
        <View className="gap-4 rounded-card border border-white/10 bg-night p-5">
          <View className="flex-row items-center gap-3">
            <LogoTile slug="fly" name="Fly" size={40} />
            <View className="flex-1">
              <Text className="font-sans-medium text-[17px] text-white">{a.name}</Text>
              <Text className="text-[13px] text-white/60" numberOfLines={1}>
                {a.url?.replace('https://', '') ?? 'no public URL'}
              </Text>
            </View>
          </View>
          <View className="flex-row flex-wrap gap-x-6 gap-y-2">
            <Stat label="Version" value={a.version} />
            <Stat label="Up since" value={a.startedAt ? timeAgo(a.startedAt) : '—'} />
            <Stat label="Sleeps" value="when idle" />
            {a.cloud ? <Stat label="Runs" value="in its own folder" /> : null}
          </View>
        </View>
      ) : null}

      {started ? (
        <Card title="Rewinding">
          <Note>
            The manifest is saved in Box and your agent is restarting on {started}. When it's back,
            open cards are asked again and nothing it already sent goes out twice. This page reloads
            by itself.
          </Note>
        </Card>
      ) : null}

      {a?.cloud ? (
        <Card title="Checkpoints">
          <Note>Checkpoints and Rewind come with your own agent on your own Sprite.</Note>
        </Card>
      ) : null}

      {a && !a.cloud ? (
        <Card
          title="Checkpoints"
          right={
            <Pill
              label={
                act.isPending && act.variables?.action === 'checkpoint' ? 'Saving…' : 'Save one now'
              }
              icon={Save}
              onPress={() => act.mutate({ action: 'checkpoint' })}
            />
          }
        >
          <Note>
            The whole computer, saved: code, database, everything. Every deploy saves one, and Save
            one now keeps today as it is.
          </Note>
          {a.checkpointError ? <Note tone="danger">{a.checkpointError}</Note> : null}
          {a.checkpoints.map((c, i) => (
            <View
              key={c.id}
              className={cn('gap-2 rounded-tile p-3', pick === c.id ? 'bg-canvas' : '')}
            >
              <View className="flex-row items-center gap-3">
                <View className="h-8 w-8 items-center justify-center rounded-tile bg-primary/10">
                  <History size={15} color="#097BFF" />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] text-ink">
                    {c.id}
                    {i === 0 ? ' · newest' : ''}
                  </Text>
                  <Text className="text-[13px] text-muted">
                    {timeAgo(Date.parse(c.createdAt))}
                    {c.comment ? ` · ${c.comment}` : ''}
                  </Text>
                </View>
                {pick !== c.id ? (
                  c.rewindable ? (
                    <Pill
                      label="Rewind"
                      onPress={() => {
                        setPick(c.id);
                        setTyped('');
                      }}
                    />
                  ) : (
                    <Text className="text-[12px] text-muted">Before Rewind</Text>
                  )
                ) : null}
              </View>
              {pick === c.id ? (
                <View className="gap-2 rounded-tile border border-danger/30 bg-danger/5 p-3">
                  <Text className="text-[14px] leading-5 text-ink">
                    Rewinding puts the whole agent back to {c.id}. What happened since is undone on
                    the Sprite, except what must hold:
                  </Text>
                  {[
                    'Devices you removed stay removed.',
                    'Nothing already sent is sent again.',
                    'Every card waiting now expires and is asked again.',
                    'Facts you made it forget stay forgotten.',
                  ].map((t) => (
                    <Text key={t} className="text-[13px] leading-5 text-ink">
                      · {t}
                    </Text>
                  ))}
                  <Text className="text-[13px] text-muted">Type {c.id} to confirm.</Text>
                  <View className="flex-row items-center gap-2">
                    <Field
                      value={typed}
                      onChangeText={setTyped}
                      className="w-[110px]"
                      label="Checkpoint id"
                    />
                    <Pill
                      label={act.isPending ? 'Starting…' : `Rewind to ${c.id}`}
                      tone="danger"
                      disabled={typed.trim() !== c.id || act.isPending}
                      onPress={() =>
                        act.mutate(
                          { action: 'rewind', checkpointId: c.id },
                          {
                            onSuccess: () => {
                              setStarted(c.id);
                              setPick(null);
                              setTimeout(() => void q.refetch(), 20_000);
                            },
                          },
                        )
                      }
                    />
                    <Pill label="Keep" onPress={() => setPick(null)} />
                  </View>
                  {act.isError ? (
                    <Note tone="danger">
                      {act.error instanceof ApiError && act.error.code === 'busy'
                        ? 'Your agent is busy. Try again in a minute.'
                        : act.error instanceof ApiError && act.error.code === 'checkpoint_too_old'
                          ? 'That checkpoint is from before Rewind existed.'
                          : "Couldn't start: Box must be connected to keep the record."}
                    </Note>
                  ) : null}
                </View>
              ) : null}
            </View>
          ))}
          {a.lastRewind ? (
            <Text className="text-[12px] text-muted">
              Last: {a.lastRewind.title} · {timeAgo(a.lastRewind.at)}
            </Text>
          ) : null}
        </Card>
      ) : null}
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-0.5">
      <Text className="text-[12px] text-white/60">{label}</Text>
      <Text className="font-sans-medium text-[15px] text-white">{value}</Text>
    </View>
  );
}
