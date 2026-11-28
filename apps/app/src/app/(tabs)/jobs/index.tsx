import { router } from 'expo-router';
import {
  ArrowRight,
  ChevronRight,
  Eye,
  GitPullRequest,
  Globe,
  LayoutDashboard,
  LayoutGrid,
  Library,
  Phone,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings2,
  Table2,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { CaseRow } from '@/components/case-row';
import { ConditionBanners } from '@/components/conditions';
import { LogoTile } from '@/components/logo-tile';
import { MerchantMark } from '@/components/merchant-mark';
import { TasksPanel } from '@/components/tasks-panel';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { CALL_STATUS, callIsLive, useCalls } from '@/lib/calls';
import { cn } from '@/lib/cn';
import {
  APP_STATUS,
  CODE_STATUS,
  codeIsLive,
  ENGINE_LABEL,
  useCodeBasics,
  useCodeTasks,
  useMiniApps,
} from '@/lib/code';
import { timeAgo } from '@/lib/format';
import {
  type Case,
  caseAmount,
  headline,
  KIND_LABEL,
  money,
  STAGE_LABEL,
  useCases,
  useMoney,
  useScan,
} from '@/lib/money';
import { useFolders } from '@/lib/papers';
import { useResearchList, useStartResearch } from '@/lib/research';
import { useTables } from '@/lib/tables';
import { useIcon } from '@/lib/theme';
import {
  ERRAND_STATUS,
  errandIsLive,
  useErrands,
  useNewWatcher,
  useWatchers,
  WATCH_KIND,
  type WatcherKind,
} from '@/lib/web';

/**
 * Jobs: every multi-step piece of work the agent runs. Money back is the first
 * kind: totals, open and closed cases, and a scan on demand. Calls, errands, code and mini-apps
 * join here as they are built.
 */
export default function JobsScreen() {
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const m = useMoney();
  const list = useCases(tab);
  const scan = useScan();
  const owed = m.data ? headline(m.data.open) : null;
  const back = m.data ? headline(m.data.recovered) : null;
  const items = list.data?.items ?? [];
  const { width } = useWindowDimensions();

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[900px] gap-5 px-5 pb-10 pt-6">
          <Text className="font-sans-medium text-[32px] leading-10 text-muted">
            Work,{' '}
            <Text className="font-sans-medium text-[32px] leading-10 text-ink">
              everything running for you
            </Text>
          </Text>
          <NewRow onScan={() => scan.mutate()} />
          <ConditionBanners where="work" info />
          {/* Home shows Tasks beside the thread on wide screens; everywhere else it lives here. */}
          {Platform.OS !== 'web' || width < 1100 ? <TasksPanel /> : null}

          <View className="flex-row flex-wrap gap-3">
            <Stat label="Owed to you" value={owed?.main ?? '—'} more={owed?.more} />
            <Stat
              label="Charges coming"
              value={String(m.data?.comingCount ?? 0)}
              more={m.data?.coming?.[0] ? [m.data.coming[0].merchant] : undefined}
            />
            <Stat label="Recovered" value={back?.main ?? '—'} more={back?.more} />
          </View>
          <Pressable
            onPress={() => router.push('/jobs/money')}
            accessibilityRole="link"
            className="-mt-2 flex-row items-center gap-1.5 self-start px-1 active:opacity-70"
          >
            <Text className="text-[14px] text-primary">
              Open Money: payments, subscriptions and what's owed
            </Text>
            <ArrowRight size={14} color="#097BFF" />
          </Pressable>

          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            <View className="flex-row items-center justify-between px-3 pt-2">
              <View className="flex-row gap-5">
                {(['open', 'closed'] as const).map((t) => (
                  <Pressable key={t} onPress={() => setTab(t)} className="pb-2">
                    <Text
                      className={cn(
                        'text-[15px]',
                        tab === t ? 'font-sans-medium text-ink' : 'text-muted',
                      )}
                    >
                      {t === 'open' ? 'Open' : 'Closed'}
                    </Text>
                    {tab === t ? <View className="mt-1.5 h-0.5 rounded-full bg-primary" /> : null}
                  </Pressable>
                ))}
              </View>
              <Pressable
                onPress={() => scan.mutate()}
                disabled={m.data?.scanning || scan.isPending}
                className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
              >
                <RefreshCw size={13} color="#A3A3A3" />
                <Text className="text-[13px] text-muted">
                  {m.data?.scanning || scan.isPending ? 'Scanning…' : 'Scan my inbox'}
                </Text>
              </Pressable>
            </View>
            {items.map((c) => (
              <CaseRow key={c.id} c={c} />
            ))}
            {list.data && !items.length ? (
              <Text className="px-3 py-5 text-[14px] leading-5 text-muted">
                {tab === 'open'
                  ? m.data?.lastScanAt
                    ? `Nothing owed right now. Last checked ${timeAgo(m.data.lastScanAt)}.`
                    : 'Scans 90 days of Gmail for money owed to you.'
                  : 'Resolved and dismissed cases show up here.'}
              </Text>
            ) : null}
          </View>
          <ResearchSection />
          <CodeSection />
          <PapersSection />
          <TablesSection />
          <MiniAppsSection />
          <ErrandsSection />
          <WatchersSection />
          <CallsSection />
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

const RESEARCH_WORD = { running: 'Working', done: 'Ready', failed: 'Didn’t finish' } as const;

/**
 * Research: ask a question here and it goes straight to work (no chat needed); each brief keeps
 * its sources and the exact quotes its answer rests on.
 */
function ResearchSection() {
  const q = useResearchList();
  const start = useStartResearch();
  const [question, setQuestion] = useState('');
  const items = q.data?.items ?? [];
  const busy = start.error instanceof ApiError && start.error.status === 429;
  const send = () => {
    const text = question.trim();
    if (text.length < 8 || start.isPending) return;
    start.mutate(text, {
      onSuccess: (r) => {
        setQuestion('');
        router.push({ pathname: '/research/[id]', params: { id: r.id } });
      },
    });
  };
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Research</Text>
      </View>
      <View className="mx-1 flex-row items-center gap-2 rounded-tile bg-tab-card p-1.5 pl-3">
        <TextInput
          value={question}
          onChangeText={setQuestion}
          onSubmitEditing={send}
          returnKeyType="go"
          placeholder="What should it find out?"
          placeholderTextColor="#A3A3A3"
          className="flex-1 py-2 font-sans text-[15px] text-ink web:outline-none"
          accessibilityLabel="Research question"
        />
        <Pressable
          onPress={send}
          accessibilityRole="button"
          accessibilityLabel="Start the research"
          disabled={question.trim().length < 8 || start.isPending}
          className={cn(
            'flex-row items-center gap-1.5 rounded-xl px-3.5 py-2 active:opacity-80',
            question.trim().length < 8 ? 'bg-primary/40' : 'bg-primary',
          )}
        >
          {start.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Search size={14} color="#FFFFFF" />
          )}
          <Text className="font-sans-medium text-[14px] text-primary-ink">Research</Text>
        </Pressable>
      </View>
      {start.isError ? (
        <Text className="px-3 pt-1 text-[13px] text-danger">
          {busy
            ? 'Two research jobs are already running. Try again when one is done.'
            : 'Couldn’t start that. Try again in a moment.'}
        </Text>
      ) : null}
      {q.data && !items.length ? (
        <Text className="px-3 py-3 text-[14px] leading-5 text-muted">
          It searches the web and open papers (OpenAlex, arXiv), reads them, PDFs included, and
          writes a short answer. Every quote in it is checked word for word against its source.
        </Text>
      ) : null}
      {items.slice(0, 8).map((r) => (
        <Pressable
          key={r.id}
          onPress={() => router.push({ pathname: '/research/[id]', params: { id: r.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70 web:hover:bg-tab-card"
        >
          <View
            className={cn(
              'h-10 w-10 items-center justify-center rounded-tile',
              r.status === 'running' ? 'bg-cyan' : 'bg-cyan/15',
            )}
          >
            {r.status === 'running' ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Search size={17} color="#1EC7FA" />
            )}
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {r.question}
            </Text>
            <Text
              className={cn('text-[14px]', r.status === 'failed' ? 'text-danger' : 'text-muted')}
              numberOfLines={1}
            >
              {r.status === 'running'
                ? `${r.steps.at(-1)?.text ?? RESEARCH_WORD.running}…`
                : r.brief
                  ? `${r.brief.findings.length} checked quote${r.brief.findings.length === 1 ? '' : 's'} · ${r.sources.filter((s) => s.read).length} sources`
                  : RESEARCH_WORD[r.status]}
            </Text>
          </View>
          {r.status === 'running' ? null : (
            <Text className="text-[12px] text-muted">{timeAgo(r.updatedAt)}</Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

/** Code tasks: the coding agent, its repos, and every task with its diff size or PR. */
function CodeSection() {
  const basics = useCodeBasics();
  const q = useCodeTasks();
  const items = q.data?.items ?? [];
  const b = basics.data;
  const ready = Boolean(b?.configured && b.repos.length);
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between gap-2 px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Code</Text>
        <View className="flex-row items-center gap-2">
          {b ? (
            <Pressable
              onPress={() => router.push('/code/setup')}
              className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
            >
              <Settings2 size={13} color="#A3A3A3" />
              <Text className="text-[13px] text-muted">
                {ENGINE_LABEL[b.choice.engine]} · {b.repos.length} repo
                {b.repos.length === 1 ? '' : 's'}
              </Text>
            </Pressable>
          ) : null}
          {ready ? (
            <Pressable
              onPress={() => router.push({ pathname: '/start/[kind]', params: { kind: 'code' } })}
              className="flex-row items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 active:opacity-80"
            >
              <Plus size={13} color="#FFFFFF" />
              <Text className="text-[13px] text-primary-ink">New task</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {b && !ready && b.configured ? (
        <Pressable
          onPress={() => router.push('/code/setup')}
          className="mx-1 flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <LogoTile slug="github" name="GitHub" size={40} />
          <Text className="flex-1 text-[14px] leading-5 text-muted">
            Pick the repos it may work on, then ask: “add a /health route to my API”.
          </Text>
        </Pressable>
      ) : null}
      {items.slice(0, 20).map((t) => (
        <Pressable
          key={t.id}
          onPress={() => router.push({ pathname: '/code/[id]', params: { id: t.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <LogoTile slug="github" name="GitHub" size={40} />
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {t.task}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {t.repo} · {CODE_STATUS[t.status]}
            </Text>
          </View>
          <View className="items-end gap-1">
            {codeIsLive(t) ? (
              <ActivityIndicator size="small" color="#097BFF" />
            ) : t.status === 'pr_open' ? (
              <View className="flex-row items-center gap-1">
                <GitPullRequest size={13} color="#2BB673" />
                <Text className="text-[13px] text-ink">#{t.prNumber}</Text>
              </View>
            ) : t.stat ? (
              <Text className="text-[13px]">
                <Text className="text-[13px] text-success">+{t.stat.additions}</Text>{' '}
                <Text className="text-[13px] text-danger">−{t.stat.deletions}</Text>
              </Text>
            ) : null}
            <Text className="text-[12px] text-muted">{timeAgo(t.createdAt)}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Mini-apps: small read-only pages built from your own data. */
/** Tables the agent made: one home for them, each opens full screen. */
function PapersSection() {
  const q = useFolders();
  const items = q.data?.items ?? [];
  const icon = useIcon();
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Papers</Text>
        <Pressable
          onPress={() => router.push('/papers/new')}
          accessibilityRole="button"
          className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
        >
          <Plus size={13} color="#A3A3A3" />
          <Text className="text-[13px] text-muted">New folder</Text>
        </Pressable>
      </View>
      {items.map((f) => (
        <Pressable
          key={f.id}
          onPress={() => router.push({ pathname: '/papers/[id]', params: { id: f.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70 web:hover:bg-tab-card"
        >
          <View className="h-10 w-10 items-center justify-center rounded-tile bg-primary/10">
            <Library size={17} color={icon.primary} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {f.name}
            </Text>
            <Text className="text-[13px] text-muted" numberOfLines={1}>
              {f.count} paper{f.count === 1 ? '' : 's'}
              {f.provider === 'box' ? ' · in Box' : ''}
            </Text>
          </View>
          <ChevronRight size={16} color={icon.muted} />
        </Pressable>
      ))}
      {q.data && !items.length ? (
        <Text className="px-3 pb-3 text-[14px] leading-5 text-muted">
          A folder of papers you can read and ask about.
        </Text>
      ) : null}
    </View>
  );
}

function TablesSection() {
  const q = useTables();
  const items = q.data?.items ?? [];
  const icon = useIcon();
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Tables</Text>
      </View>
      {items.slice(0, 12).map((t) => (
        <Pressable
          key={t.id}
          onPress={() => router.push({ pathname: '/table/[id]', params: { id: t.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70 web:hover:bg-tab-card"
        >
          <View className="h-10 w-10 items-center justify-center rounded-tile bg-primary/10">
            <Table2 size={17} color={icon.primary} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {t.title}
            </Text>
            <Text className="text-[13px] text-muted" numberOfLines={1}>
              {t.summary}
              {t.drive ? ' · in Drive' : ''}
              {t.box ? ' · in Box' : ''}
            </Text>
          </View>
          <ChevronRight size={16} color={icon.muted} />
        </Pressable>
      ))}
      {q.data && !items.length ? (
        <Text className="px-3 pb-3 text-[14px] leading-5 text-muted">
          Ask for one: “show my subscriptions as a table”.
        </Text>
      ) : null}
    </View>
  );
}

function MiniAppsSection() {
  const q = useMiniApps();
  const items = q.data?.items ?? [];
  return (
    <View className="gap-2 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Live pages</Text>
        <Pressable
          onPress={() => router.push({ pathname: '/start/[kind]', params: { kind: 'page' } })}
          className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
        >
          <Plus size={13} color="#A3A3A3" />
          <Text className="text-[13px] text-muted">New live page</Text>
        </Pressable>
      </View>
      {items.length ? (
        <View className="flex-row flex-wrap gap-2 px-1 pb-1">
          {items.map((a) => (
            <Pressable
              key={a.id}
              onPress={() => router.push({ pathname: '/mini-app/[id]', params: { id: a.id } })}
              className="min-w-[150px] flex-1 basis-[45%] gap-3 rounded-tile bg-tab-card p-4 active:opacity-80"
            >
              <View className="h-10 w-10 items-center justify-center rounded-tile bg-orange/15">
                {a.status === 'building' ? (
                  <ActivityIndicator size="small" color="#FC9C06" />
                ) : (
                  <LayoutDashboard size={18} color="#FC9C06" />
                )}
              </View>
              <View className="gap-0.5">
                <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
                  {a.title}
                </Text>
                <Text className="text-[12px] text-muted">
                  {APP_STATUS[a.status]}
                  {a.publishedVersion ? ` · v${a.publishedVersion}` : ''}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : q.data ? (
        <Text className="px-3 pb-3 text-[14px] leading-5 text-muted">
          A dashboard from your own data. Try “money recovered this month”.
        </Text>
      ) : null}
    </View>
  );
}

/** Errands: browser runs, live ones first. */
function ErrandsSection() {
  const q = useErrands();
  const items = q.data?.items ?? [];
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <SectionHead title="Web errands" starter="browse" />
      {q.data && !items.length ? (
        <Text className="px-3 pb-3 text-[14px] leading-5 text-muted">
          A real browser does a task on the sites you allow: fill a form, compare prices, build a
          cart. Clicks that buy, send or submit wait for your OK, and you can watch and take over.
        </Text>
      ) : null}
      {items.slice(0, 20).map((e) => (
        <Pressable
          key={e.id}
          onPress={() => router.push({ pathname: '/errand/[id]', params: { id: e.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <View
            className={cn(
              'h-10 w-10 items-center justify-center rounded-tile',
              errandIsLive(e) ? 'bg-primary' : 'bg-primary/10',
            )}
          >
            <Globe size={17} color={errandIsLive(e) ? '#FFFFFF' : '#097BFF'} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {e.plan.goal}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {errandIsLive(e) || e.status === 'done'
                ? (e.result ?? e.plan.domains.join(', '))
                : (e.reasonText ?? e.plan.domains.join(', '))}
            </Text>
          </View>
          <View className="items-end gap-1">
            <Text className="text-[12px] text-muted">{timeAgo(e.createdAt)}</Text>
            <Text className="text-[12px] text-ink">{ERRAND_STATUS[e.status]}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Watchers: pages checked on a schedule, with a form to add one. */
function WatchersSection() {
  const q = useWatchers();
  const items = (q.data?.items ?? []).filter((w) => w.status !== 'done');
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Watchers</Text>
        <Pressable
          onPress={() => router.push('/start/watch')}
          className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
        >
          <Plus size={13} color="#097BFF" />
          <Text className="text-[13px] text-ink">New watcher</Text>
        </Pressable>
      </View>
      {items.map((w) => (
        <Pressable
          key={w.id}
          onPress={() => router.push({ pathname: '/watcher/[id]', params: { id: w.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <View className="h-10 w-10 items-center justify-center rounded-tile bg-cyan/15">
            <Eye size={17} color="#097BFF" />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {w.title ?? w.domain}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {w.want}
            </Text>
          </View>
          <View className="items-end gap-1">
            {w.lastValue?.price ? (
              <Text className="font-sans-medium text-[15px] text-ink">
                {money(w.lastValue.price.minor, w.lastValue.price.currency)}
              </Text>
            ) : null}
            <Text className="text-[12px] text-muted">
              {w.status === 'paused'
                ? 'Paused'
                : w.hitCount
                  ? `${w.hitCount} hit${w.hitCount === 1 ? '' : 's'}`
                  : 'Watching'}
            </Text>
          </View>
        </Pressable>
      ))}
      {q.data && !items.length ? (
        <Text className="px-3 py-4 text-[14px] leading-5 text-muted">
          Tell it what to watch in your words: a price, a restock, a new listing, tickets, a job
          posting. It finds the page and tells you when it happens.
        </Text>
      ) : null}
    </View>
  );
}

/** Calls: every call the agent placed or proposed, newest first. */
function CallsSection() {
  const q = useCalls();
  const items = q.data?.items ?? [];
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <SectionHead title="Calls" starter="call" />
      {q.data && !items.length ? (
        <Text className="px-3 pb-3 text-[14px] leading-5 text-muted">
          It calls a business for you and brings back what was agreed. Each call waits for your OK.
        </Text>
      ) : null}
      {items.slice(0, 20).map((k) => (
        <Pressable
          key={k.id}
          onPress={() => router.push({ pathname: '/call/[id]', params: { id: k.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <View
            className={cn(
              'h-10 w-10 items-center justify-center rounded-tile',
              callIsLive(k) ? 'bg-primary' : 'bg-primary/10',
            )}
          >
            <Phone size={17} color={callIsLive(k) ? '#FFFFFF' : '#097BFF'} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {k.business}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {k.summary ?? k.goal}
            </Text>
          </View>
          <View className="items-end gap-1">
            <Text className="text-[12px] text-muted">{timeAgo(k.createdAt)}</Text>
            <Text className="text-[12px] text-ink">{CALL_STATUS[k.status]}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

function Stat({ label, value, more }: { label: string; value: string; more?: string[] }) {
  return (
    <Pressable
      onPress={() => router.push('/jobs/money')}
      accessibilityRole="link"
      accessibilityLabel={`${label}: ${value}`}
      className="min-w-[140px] flex-1 gap-1 rounded-card border border-line bg-surface p-4 active:opacity-80"
    >
      <Text className="text-[13px] text-muted">{label}</Text>
      <Text className="font-sans-semibold text-[26px] text-ink">{value}</Text>
      {more?.length ? (
        <Text className="text-[12px] text-muted" numberOfLines={1}>
          {label === 'Charges coming' ? more.join(', ') : `+ ${more.join(' + ')}`}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** A section heading with its own New (it starts the request in your thread). */
function SectionHead({ title, starter }: { title: string; starter: string }) {
  return (
    <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
      <Text className="font-sans-medium text-[15px] text-ink">{title}</Text>
      <Pressable
        onPress={() => router.push({ pathname: '/start/[kind]', params: { kind: starter } })}
        className="flex-row items-center gap-1 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
      >
        <Plus size={13} color="#097BFF" />
        <Text className="text-[13px] text-ink">New</Text>
      </Pressable>
    </View>
  );
}

/** Start any kind of work from one place. */
function NewRow({ onScan }: { onScan: () => void }) {
  const go = (kind: string) => router.push({ pathname: '/start/[kind]', params: { kind } });
  const items: { label: string; icon: typeof Plus; onPress: () => void }[] = [
    { label: 'Research', icon: Search, onPress: () => go('research') },
    { label: 'Web errand', icon: Globe, onPress: () => go('browse') },
    { label: 'Watch a page', icon: Eye, onPress: () => go('watch') },
    { label: 'Call', icon: Phone, onPress: () => go('call') },
    { label: 'Code task', icon: GitPullRequest, onPress: () => go('code') },
    { label: 'Live page', icon: LayoutGrid, onPress: () => go('page') },
    { label: 'Routine', icon: Repeat, onPress: () => go('routine') },
    { label: 'Find money owed', icon: RefreshCw, onPress: onScan },
  ];
  return (
    <View className="flex-row flex-wrap gap-2">
      {items.map((i) => (
        <Pressable
          key={i.label}
          onPress={i.onPress}
          className="flex-row items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 active:bg-tab-card"
        >
          <i.icon size={14} color="#097BFF" strokeWidth={2.2} />
          <Text className="font-sans-medium text-[13px] text-ink">{i.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
