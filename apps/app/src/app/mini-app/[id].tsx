import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Check, Copy, LayoutDashboard, Link2, Maximize2 } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, TextInput, View } from 'react-native';
import { AppFrame } from '@/components/app-frame';
import { ApprovalCard } from '@/components/approval-card';
import { CodeSteps } from '@/components/code-steps';
import { DeleteJobButton } from '@/components/delete-job';
import { Action, MONO, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { useApproval } from '@/lib/approvals';
import { cn } from '@/lib/cn';
import { APP_STATUS, type ShareInfo, useMiniApp, useMiniAppAction } from '@/lib/code';
import { timeAgo } from '@/lib/format';
import { RequirePaired } from '@/lib/session';

/**
 * A live page: the build's steps, then a preview and the publish card, then the
 * live app with share links you can turn off. The page runs sandboxed and only reads.
 */
export default function MiniAppScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequirePaired>
      <Sheet label="Live page" width={980} action={<DeleteJobButton kind="page" id={id} />}>
        <MiniApp />
      </Sheet>
    </RequirePaired>
  );
}

function MiniApp() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [preview, setPreview] = useState(false);
  const q = useMiniApp(id, preview);
  return (
    <>
      {q.isPending ? <ActivityIndicator color="#097BFF" /> : null}
      {q.isError ? (
        <Text className="text-[15px] text-danger">Couldn't load this live page.</Text>
      ) : null}
      {q.data ? <Detail d={q.data} preview={preview} setPreview={setPreview} /> : null}
    </>
  );
}

type Data = NonNullable<ReturnType<typeof useMiniApp>['data']>;

function Detail({
  d,
  preview,
  setPreview,
}: {
  d: Data;
  preview: boolean;
  setPreview: (v: boolean) => void;
}) {
  const a = d.app;
  const act = useMiniAppAction();
  const [change, setChange] = useState('');
  const [shareCard, setShareCard] = useState<string | null>(null);
  const building = a.status === 'building';
  const newer = Boolean(a.publishedVersion && a.draftHash && a.draftHash !== a.publishedHash);
  const frameHeight = Platform.OS === 'web' ? 620 : 520;

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-tile bg-orange/15">
          <LayoutDashboard size={22} color="#FC9C06" />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[20px] leading-6 text-ink">{a.title}</Text>
          <Text className="text-[13px] text-muted">
            {APP_STATUS[a.status]}
            {a.publishedVersion ? ` · v${a.publishedVersion}` : ''} · {a.scopes.join(', ')}
          </Text>
        </View>
      </View>

      {a.error ? <Text className="text-[14px] leading-5 text-danger">{a.error}</Text> : null}

      {building ? <CodeSteps steps={a.steps} live /> : null}

      {d.approval?.status === 'pending' ? <ApprovalCard approval={d.approval} /> : null}

      {newer ? (
        <View className="flex-row gap-2 self-start rounded-full bg-tab-card p-1">
          {[
            { k: false, label: `Live v${a.publishedVersion}` },
            { k: true, label: 'New version' },
          ].map((o) => (
            <Pressable
              key={o.label}
              onPress={() => setPreview(o.k)}
              className={cn('rounded-full px-3 py-1.5', preview === o.k ? 'bg-surface' : '')}
            >
              <Text className={cn('text-[13px]', preview === o.k ? 'text-ink' : 'text-muted')}>
                {o.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {d.doc ? (
        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-[12px] text-muted">
              {d.preview
                ? 'Preview with your data · only you can see it'
                : `Live v${a.publishedVersion ?? 1}`}
            </Text>
            <Pressable
              onPress={() => router.push({ pathname: '/page/[id]', params: { id: a.id } })}
              accessibilityRole="button"
              accessibilityLabel="Open the live page full screen"
              className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
            >
              <Maximize2 size={13} color="#097BFF" />
              <Text className="text-[13px] text-ink">Full screen</Text>
            </Pressable>
          </View>
          <View className="rounded-[24px] border border-line bg-canvas">
            <AppFrame doc={d.doc} height={frameHeight} title={a.title} />
          </View>
        </View>
      ) : null}

      {a.status === 'published' && !building ? (
        <View className="gap-3">
          <View className="flex-row flex-wrap gap-2">
            <Action
              label={
                act.isPending && act.variables?.action === 'share' ? 'Preparing…' : 'Share a link'
              }
              onPress={() =>
                act.mutate(
                  { id: a.id, action: 'share' },
                  { onSuccess: (r) => setShareCard(r.approvalId ?? null) },
                )
              }
            />
          </View>
          {shareCard ? <ShareCard id={shareCard} /> : null}
          {act.isError && act.variables?.action === 'share' ? (
            <Text className="text-[13px] text-danger">Couldn’t make a share card. Try again.</Text>
          ) : null}
          {d.shares.length ? <Shares appId={a.id} shares={d.shares} /> : null}
        </View>
      ) : null}

      {!building ? (
        <View className="gap-2 rounded-tile bg-surface p-4">
          <Text className="text-[13px] text-muted">Change something</Text>
          <TextInput
            value={change}
            onChangeText={setChange}
            multiline
            textAlignVertical="top"
            placeholder="e.g. Add a chart by week, and hide dismissed cases."
            placeholderTextColor="#A3A3A3"
            className="min-h-[70px] rounded-xl border border-line bg-canvas px-3 py-2.5 font-sans text-[15px] text-ink"
          />
          <View className="flex-row flex-wrap gap-2">
            <Action
              label="Rebuild"
              primary
              disabled={change.trim().length < 5 || act.isPending}
              onPress={() =>
                act.mutate(
                  { id: a.id, action: 'rebuild', want: `${a.want}\n\nChange: ${change.trim()}` },
                  { onSuccess: () => setChange('') },
                )
              }
            />
            <Action
              label="Archive"
              danger
              onPress={() =>
                act.mutate({ id: a.id, action: 'archive' }, { onSuccess: () => router.back() })
              }
            />
          </View>
        </View>
      ) : null}

      {a.summary && !building ? (
        <Text className="text-[13px] leading-5 text-muted">{a.summary}</Text>
      ) : null}
    </View>
  );
}

/** The share card the owner just asked for: what will be public, as of now. */
function ShareCard({ id }: { id: string }) {
  const q = useApproval(id);
  if (q.data?.status !== 'pending') return null;
  return <ApprovalCard approval={q.data} />;
}

function Shares({ appId, shares }: { appId: string; shares: ShareInfo[] }) {
  const act = useMiniAppAction();
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <View className="overflow-hidden rounded-tile border border-line bg-surface">
      {shares.map((s) => (
        <View key={s.id} className="flex-row items-center gap-3 border-b border-line px-4 py-3">
          <Link2 size={16} color={s.status === 'active' ? '#097BFF' : '#A3A3A3'} />
          <View className="flex-1 gap-0.5">
            <Text
              className={cn(
                'text-[13px]',
                s.status === 'active' ? 'text-ink' : 'text-muted line-through',
              )}
              style={{ fontFamily: MONO }}
              numberOfLines={1}
            >
              {s.url ?? 'link'}
            </Text>
            <Text className="text-[12px] text-muted">
              v{s.version} · {s.views} view{s.views === 1 ? '' : 's'} · {timeAgo(s.createdAt)}
              {s.status === 'revoked' ? ' · turned off' : ''}
            </Text>
          </View>
          {s.status === 'active' && s.url ? (
            <>
              <Pressable
                onPress={async () => {
                  await Clipboard.setStringAsync(s.url as string);
                  setCopied(s.id);
                  setTimeout(() => setCopied(null), 1_500);
                }}
                hitSlop={8}
                accessibilityLabel="Copy link"
              >
                {copied === s.id ? (
                  <Check size={16} color="#2BB673" />
                ) : (
                  <Copy size={16} color="#A3A3A3" />
                )}
              </Pressable>
              <Pressable
                onPress={() => act.mutate({ id: appId, action: 'revoke', shareId: s.id })}
                className="rounded-lg bg-tab-card px-2.5 py-1.5"
              >
                <Text className="text-[12px] text-danger">Turn off</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ))}
    </View>
  );
}
