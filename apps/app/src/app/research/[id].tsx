import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowUpRight,
  BadgeCheck,
  FileText,
  Globe,
  GraduationCap,
  RotateCcw,
  X,
} from 'lucide-react-native';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { DeleteJobButton } from '@/components/delete-job';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { useExportPdf } from '@/lib/exports';
import { plainText, timeAgo } from '@/lib/format';
import {
  boxFileUrl,
  type Research,
  type ResearchFinding,
  type ResearchSource,
  useResearch,
  useRetryResearch,
  VIA,
} from '@/lib/research';
import { RequirePaired } from '@/lib/session';

/**
 * A research brief: the question, the answer, and each claim with the exact words it rests on —
 * every quote was found word for word in its source by code on the agent (for a PDF, on the
 * page shown). While it works, its steps arrive live.
 */
export default function ResearchScreen() {
  return (
    <RequirePaired>
      <ResearchDetail />
    </RequirePaired>
  );
}

function ResearchDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useResearch(id);
  const body = (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-10">
      <View className="flex-row items-center justify-between">
        <Text className="text-[13px] text-muted">Research</Text>
        <View className="flex-row items-center gap-1">
          <DeleteJobButton kind="research" id={id} />
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
            hitSlop={12}
            accessibilityLabel="Close"
            className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
          >
            <X size={18} color="#A3A3A3" />
          </Pressable>
        </View>
      </View>
      {q.data ? <Detail r={q.data} /> : null}
      {q.isLoading ? <Loading /> : null}
      {q.isError ? (
        <Text className="text-[15px] text-danger">Couldn't load this research.</Text>
      ) : null}
    </ScrollView>
  );
  if (Platform.OS !== 'web') return <View className="flex-1 bg-canvas">{body}</View>;
  return (
    <View className="flex-1 flex-row">
      <Pressable
        onPress={() => router.back()}
        className="flex-1 bg-black/40"
        accessibilityLabel="Close"
      />
      <View className="w-full max-w-[760px] border-l border-line bg-canvas shadow-2xl">{body}</View>
    </View>
  );
}

function Detail({ r }: { r: Research }) {
  const pdf = useExportPdf('research', r.id);
  const retry = useRetryResearch();
  const byId = new Map(r.sources.map((s) => [s.id, s]));
  const read = r.sources.filter((s) => s.read);
  return (
    <View className="gap-5">
      <Text className="font-sans-medium text-[22px] leading-7 text-ink">{r.question}</Text>

      {r.status === 'running' ? (
        <Working r={r} />
      ) : r.status === 'failed' ? (
        <View className="gap-1 rounded-tile bg-danger/10 px-4 py-3">
          <Text className="font-sans-medium text-[15px] text-ink">Couldn't finish this one</Text>
          {r.error ? <Text className="text-[14px] leading-5 text-muted">{r.error}</Text> : null}
          <Pressable
            onPress={() =>
              retry.mutate(r.id, {
                onSuccess: (n) =>
                  router.replace({ pathname: '/research/[id]', params: { id: n.id } }),
              })
            }
            disabled={retry.isPending}
            accessibilityRole="button"
            className="mt-2 flex-row items-center gap-1.5 self-start rounded-full bg-primary px-3.5 py-1.5 active:opacity-80"
          >
            <RotateCcw size={13} color="#FFFFFF" />
            <Text className="font-sans-medium text-[13px] text-primary-ink">
              {retry.isPending ? 'Starting…' : 'Try again'}
            </Text>
          </Pressable>
          {retry.isError ? (
            <Text className="text-[13px] text-danger">
              Couldn't start it again. Try in a moment.
            </Text>
          ) : null}
        </View>
      ) : null}

      {r.brief ? (
        <>
          <View className="gap-3 rounded-tile bg-surface p-4">
            <Text className="text-[16px] leading-6 text-ink" selectable>
              {r.brief.answer}
            </Text>
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              <Text className="text-[13px] text-muted">
                {r.brief.findings.length} quote{r.brief.findings.length === 1 ? '' : 's'} from{' '}
                {read.length} source{read.length === 1 ? '' : 's'} · {timeAgo(r.updatedAt)}
              </Text>
              <Pressable
                onPress={() => pdf.mutate()}
                accessibilityRole="button"
                className="active:opacity-70"
              >
                <Text className="text-[13px] text-primary">
                  {pdf.isPending ? 'Preparing…' : 'Download PDF'}
                </Text>
              </Pressable>
              {r.boxFileId ? (
                <Pressable
                  onPress={() => void Linking.openURL(boxFileUrl(r.boxFileId as string))}
                  className="flex-row items-center gap-1.5 active:opacity-70"
                >
                  <LogoTile slug="box" name="Box" size={18} />
                  <Text className="text-[13px] text-primary">Saved in Box</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {r.brief.findings.length ? (
            <View className="gap-2">
              <Text className="font-sans-medium text-[13px] text-muted">
                What it found, in the sources' own words
              </Text>
              {r.brief.findings.map((f) => (
                <Finding
                  key={`${f.sourceId}-${f.quote.slice(0, 40)}`}
                  f={f}
                  s={byId.get(f.sourceId)}
                />
              ))}
            </View>
          ) : null}

          {r.brief.caveats || r.brief.dropped ? (
            <View className="gap-1.5 rounded-tile bg-tab-card px-4 py-3">
              {r.brief.caveats ? (
                <Text className="text-[14px] leading-5 text-ink">{r.brief.caveats}</Text>
              ) : null}
              {r.brief.dropped ? (
                <Text className="text-[13px] leading-5 text-muted">
                  {r.brief.dropped} quote{r.brief.dropped === 1 ? '' : 's'} couldn't be found word
                  for word in {r.brief.dropped === 1 ? 'its' : 'their'} source, so{' '}
                  {r.brief.dropped === 1 ? 'it was' : 'they were'} left out.
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}

      {r.sources.length ? (
        <View className="gap-2">
          <Text className="font-sans-medium text-[13px] text-muted">Sources</Text>
          <View className="overflow-hidden rounded-tile bg-surface">
            {r.sources.map((s, i) => (
              <SourceRow key={s.id} s={s} last={i === r.sources.length - 1} />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** The live part: what it is doing now, the newest step first. */
function Working({ r }: { r: Research }) {
  const steps = [...r.steps].reverse();
  return (
    <View className="gap-3 rounded-tile bg-primary px-4 py-3">
      <View className="flex-row items-center gap-2.5">
        <View className="h-2.5 w-2.5 rounded-full bg-white" />
        <Text className="flex-1 font-sans-medium text-[15px] text-primary-ink">
          {steps[0]?.text ?? 'Working'}…
        </Text>
      </View>
      {steps.slice(1, 6).map((s) => (
        <Text key={`${s.at}-${s.text.slice(0, 24)}`} className="text-[13px] text-primary-ink/75">
          {s.text}
        </Text>
      ))}
      <Text className="text-[12px] text-primary-ink/75">
        Usually a minute or two. You can close this; it'll tell you in the chat when it's ready.
      </Text>
    </View>
  );
}

function Finding({ f, s }: { f: ResearchFinding; s: ResearchSource | undefined }) {
  const open = s ? () => void Linking.openURL(s.url) : undefined;
  return (
    <View className="gap-2.5 rounded-tile bg-surface p-4">
      <Text className="font-sans-medium text-[15px] leading-6 text-ink">{f.claim}</Text>
      <View className="border-l-2 border-primary pl-3">
        <Text className="text-[14px] leading-[22px] text-ink/80" selectable>
          “{plainText(f.quote)}”
        </Text>
      </View>
      <Pressable
        onPress={open}
        disabled={!open}
        className="flex-row flex-wrap items-center gap-x-2 gap-y-1 active:opacity-70"
      >
        <Badge id={f.sourceId} />
        <Text className="max-w-[70%] text-[13px] text-primary" numberOfLines={1}>
          {s?.title ?? f.sourceId}
        </Text>
        {f.page ? <Text className="text-[13px] text-muted">page {f.page}</Text> : null}
        <View className="flex-row items-center gap-1">
          <BadgeCheck size={13} color="#2BB673" />
          <Text className="text-[12px] text-success">Checked word for word</Text>
        </View>
      </Pressable>
    </View>
  );
}

const KIND_ICON = { web: Globe, paper: GraduationCap, pdf: FileText } as const;

function SourceRow({ s, last }: { s: ResearchSource; last: boolean }) {
  const Icon = KIND_ICON[s.kind] ?? Globe;
  const meta = [
    VIA[s.via],
    s.authors,
    s.year ? String(s.year) : null,
    s.pages ? `${s.pages} pages read` : null,
    s.read ? null : "couldn't be read",
  ].filter(Boolean);
  return (
    <Pressable
      onPress={() => void Linking.openURL(s.url)}
      className={cn(
        'flex-row items-center gap-3 px-4 py-3 active:opacity-70 web:hover:bg-tab-card',
        last ? '' : 'border-b border-line',
      )}
    >
      <Badge id={s.id} />
      <View className="flex-1 gap-0.5">
        <Text
          className={cn('text-[14px] leading-5', s.read ? 'text-ink' : 'text-muted')}
          numberOfLines={2}
        >
          {s.title}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <Icon size={12} color="#A3A3A3" />
          <Text className="flex-1 text-[12px] text-muted" numberOfLines={1}>
            {meta.join(' · ')}
          </Text>
        </View>
      </View>
      <ArrowUpRight size={15} color="#097BFF" />
    </Pressable>
  );
}

/** The numbered square badge the brief cites by (S1, S2…). */
function Badge({ id }: { id: string }) {
  return (
    <View className="h-6 min-w-6 items-center justify-center rounded-md bg-ink px-1.5">
      <Text className="font-sans-medium text-[11px] text-canvas">{id.replace(/^S/, '')}</Text>
    </View>
  );
}
