import { type Href, router, useLocalSearchParams } from 'expo-router';
import { History, Play, Plus, Undo2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { ConditionBanners, useAllowancePaused } from '@/components/conditions';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import {
  Card,
  Field,
  Loading,
  Note,
  OUTCOME_DOT,
  Page,
  Pill,
  Segmented,
  SwitchRow,
  untilText,
} from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import {
  type Routine,
  type RoutineDefinition,
  type Schedule,
  SOURCE_LOGO,
  useRoutineAction,
  useRoutineHistory,
  useRoutines,
  useSaveQuiet,
} from '@/lib/you';

const GROUPS: { id: Routine['group']; title: string; empty?: string }[] = [
  { id: 'brief', title: 'Every morning' },
  {
    id: 'yours',
    title: 'Your routines',
    empty: 'None yet. Add one, or ask in chat: "every Friday at 5pm tell me what money came back".',
  },
  { id: 'checks', title: 'Checks' },
  { id: 'watchers', title: 'Watchers', empty: 'Watch a page from Jobs or chat.' },
  { id: 'followups', title: 'Follow-ups' },
];
const INTERVALS = [5, 15, 30, 60, 120, 240];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Routines: one list of everything that runs on its own. */
export default function RoutinesScreen() {
  const q = useRoutines();
  const [open, setOpen] = useState<string | null>(null);
  // Opened from the routine sheet's "Set the schedule yourself": the form is already open.
  const { new: fresh } = useLocalSearchParams<{ new?: string }>();
  const [creating, setCreating] = useState(fresh === '1');
  const items = q.data?.items ?? [];

  return (
    <Page
      muted="Routines,"
      title="what runs on its own"
      right={
        <Pill
          label="New routine"
          icon={Plus}
          tone="primary"
          onPress={() => router.push({ pathname: '/start/[kind]', params: { kind: 'routine' } })}
        />
      }
    >
      {/* Over the AI allowance nothing below runs on its own: say so above the switches. */}
      <ConditionBanners where="routines" />
      {creating ? <Editor onDone={() => setCreating(false)} /> : null}
      {q.isLoading ? <Loading /> : null}
      {GROUPS.map((g) => {
        const rows = items.filter((r) => r.group === g.id);
        if (!rows.length && !g.empty) return null;
        return (
          <View key={g.id} className="gap-2">
            <Text className="px-1 text-[12px] uppercase tracking-[1.2px] text-muted">
              {g.title}
            </Text>
            <View className="gap-1 rounded-card border border-line bg-surface p-2">
              {rows.length === 0 ? (
                <Text className="px-3 py-3 text-[14px] leading-5 text-muted">{g.empty}</Text>
              ) : null}
              {rows.map((r) => (
                <RoutineRow
                  key={r.key}
                  r={r}
                  open={open === r.key}
                  onToggleOpen={() => setOpen(open === r.key ? null : r.key)}
                />
              ))}
            </View>
          </View>
        );
      })}
      {q.data ? <QuietHours quiet={q.data.quiet} timezone={q.data.timezone} /> : null}
    </Page>
  );
}

function RoutineRow({
  r,
  open,
  onToggleOpen,
}: {
  r: Routine;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const act = useRoutineAction();
  const paused = useAllowancePaused();
  const [editing, setEditing] = useState(false);
  const logo = r.source ? SOURCE_LOGO[r.source] : undefined;
  const switchable = r.group !== 'followups';
  return (
    <View className={cn('rounded-tile', open && 'bg-canvas')}>
      <Pressable
        onPress={() => (r.edit === 'link' && r.href ? router.push(r.href as Href) : onToggleOpen())}
        className="flex-row items-center gap-3 px-3 py-3 active:opacity-70"
        accessibilityRole="button"
        accessibilityLabel={`${r.title}, ${r.starts}`}
      >
        {logo ? (
          <LogoTile slug={logo} name={r.title} size={32} />
        ) : (
          <View className="h-8 w-8 items-center justify-center rounded-tile bg-primary/10">
            <View className={cn('h-2 w-2 rounded-full', r.enabled ? 'bg-primary' : 'bg-muted')} />
          </View>
        )}
        <View className="flex-1 gap-0.5">
          <Text
            className={cn('text-[15px]', r.enabled ? 'text-ink' : 'text-muted')}
            numberOfLines={1}
          >
            {r.title}
          </Text>
          <Text className="text-[13px] text-muted" numberOfLines={1}>
            {r.starts}
            {r.does === 'act'
              ? ' · may propose actions'
              : r.does === 'tell' && r.group === 'yours'
                ? ' · reports only'
                : ''}
            {r.enabled && r.nextRunAt
              ? paused
                ? ' · paused'
                : ` · next ${untilText(r.nextRunAt)}`
              : r.enabled
                ? ''
                : ' · off'}
          </Text>
        </View>
        {r.lastRun ? (
          <View
            className={cn('h-2 w-2 rounded-full', OUTCOME_DOT[r.lastRun.outcome] ?? 'bg-muted')}
          />
        ) : null}
        {switchable ? (
          <Switch
            value={r.enabled}
            onValueChange={(enabled) => act.mutate({ action: 'enabled', r, enabled })}
            trackColor={{ true: '#097BFF', false: undefined }}
            accessibilityLabel={`${r.title} on`}
          />
        ) : null}
      </Pressable>

      {open ? (
        <View className="gap-3 px-3 pb-4">
          <Text className="text-[14px] leading-5 text-ink">{r.what}</Text>
          {r.edit === 'interval' && r.everyMinutes ? (
            <View className="gap-2">
              <Text className="text-[13px] text-muted">How often</Text>
              <View className="flex-row flex-wrap gap-2">
                {INTERVALS.map((m) => (
                  <Pill
                    key={m}
                    label={m >= 60 ? `${m / 60} h` : `${m} min`}
                    active={r.everyMinutes === m}
                    onPress={() =>
                      act.mutate({ action: 'system', key: r.key, change: { everyMinutes: m } })
                    }
                  />
                ))}
              </View>
              {r.source === 'gmail' || r.source === 'calendar' || r.source === 'drive' ? (
                <Note>
                  ≈ {Math.round((30 * 24 * 60) / r.everyMinutes).toLocaleString()} Composio calls a
                  month (the free plan has 10,000).
                </Note>
              ) : null}
            </View>
          ) : null}
          {r.edit === 'time' ? <BriefTime r={r} /> : null}
          {r.edit === 'full' && editing && r.definition ? (
            <Editor routine={r} onDone={() => setEditing(false)} />
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            <Pill
              label={act.isPending ? 'Starting…' : 'Run now'}
              icon={Play}
              tone="primary"
              onPress={() => act.mutate({ action: 'run', key: r.key })}
            />
            {r.edit === 'full' && !editing ? (
              <Pill label="Edit" onPress={() => setEditing(true)} />
            ) : null}
            {r.canUndo ? (
              <Pill
                label="Undo last change"
                icon={Undo2}
                onPress={() => act.mutate({ action: 'undo', r })}
              />
            ) : null}
            {r.href && r.group === 'yours' ? (
              <Pill label="Open its chat" onPress={() => router.push(r.href as Href)} />
            ) : null}
            {r.group === 'yours' ? (
              <Pill
                label="Delete"
                tone="danger"
                onPress={() => act.mutate({ action: 'delete', key: r.key })}
              />
            ) : null}
          </View>
          {act.isError ? <Note tone="danger">That didn't work. Try again.</Note> : null}
          <RunHistory routineKey={r.key} />
        </View>
      ) : null}
    </View>
  );
}

function BriefTime({ r }: { r: Routine }) {
  const act = useRoutineAction();
  const [time, setTime] = useState(r.time ?? '08:00');
  return (
    <View className="flex-row items-center gap-2">
      <Text className="text-[13px] text-muted">At</Text>
      <Field value={time} onChangeText={setTime} className="w-[90px]" label="Brief time" />
      <Pill
        label="Save"
        tone="primary"
        disabled={!HHMM.test(time) || time === r.time}
        onPress={() => act.mutate({ action: 'system', key: r.key, change: { time } })}
      />
    </View>
  );
}

function RunHistory({ routineKey }: { routineKey: string }) {
  const h = useRoutineHistory(routineKey);
  const rows = h.data?.items ?? [];
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-1.5">
        <History size={13} color="#A3A3A3" />
        <Text className="text-[12px] uppercase tracking-[1px] text-muted">Recent runs</Text>
      </View>
      {rows.length === 0 ? <Note>Not run yet.</Note> : null}
      {rows.slice(0, 8).map((x) => (
        <View key={x.id} className="flex-row items-center gap-2">
          <View className={cn('h-1.5 w-1.5 rounded-full', OUTCOME_DOT[x.outcome] ?? 'bg-muted')} />
          <Text className="w-[92px] text-[12px] text-muted">{timeAgo(x.at)}</Text>
          <Text className="flex-1 text-[12px] text-muted" numberOfLines={1}>
            {x.outcome === 'ok' ? `done in ${(x.ms / 1000).toFixed(1)} s` : (x.note ?? x.outcome)}
          </Text>
        </View>
      ))}
    </View>
  );
}

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function Editor({ routine, onDone }: { routine?: Routine; onDone: () => void }) {
  const act = useRoutineAction();
  const d = routine?.definition;
  const [title, setTitle] = useState(d?.title ?? '');
  const [prompt, setPrompt] = useState(d?.prompt ?? '');
  const [type, setType] = useState<Schedule['type']>(d?.schedule.type ?? 'weekly');
  const [time, setTime] = useState(d && d.schedule.type !== 'every' ? d.schedule.time : '17:00');
  const [days, setDays] = useState<number[]>(d?.schedule.type === 'weekly' ? d.schedule.days : [5]);
  const [minutes, setMinutes] = useState(d?.schedule.type === 'every' ? d.schedule.minutes : 60);
  const [does, setDoes] = useState<'tell' | 'act'>(d?.does ?? 'tell');
  // Optional last day (YYYY-MM-DD, kept until the end of that day on this device's clock).
  const [until, setUntil] = useState(d?.until ? new Date(d.until).toLocaleDateString('en-CA') : '');
  const [error, setError] = useState<string | null>(null);

  const schedule: Schedule =
    type === 'every' ? { type, minutes } : type === 'daily' ? { type, time } : { type, days, time };
  const valid =
    title.trim().length > 0 &&
    prompt.trim().length >= 3 &&
    (type === 'every' || HHMM.test(time)) &&
    (type !== 'weekly' || days.length > 0) &&
    (!until || /^\d{4}-\d{2}-\d{2}$/.test(until));

  const save = () => {
    const definition: RoutineDefinition = {
      title: title.trim(),
      prompt: prompt.trim(),
      schedule,
      does,
      until: until ? new Date(`${until}T23:59:59`).getTime() : null,
    };
    act.mutate(
      routine
        ? { action: 'update', key: routine.key, definition }
        : { action: 'create', definition },
      {
        onSuccess: onDone,
        onError: (e) =>
          setError(
            e instanceof ApiError ? "That schedule or wording wasn't accepted." : 'Try again.',
          ),
      },
    );
  };

  return (
    <Card
      title={routine ? 'Edit routine' : 'New routine'}
      right={<Pill label="Cancel" onPress={onDone} />}
    >
      <Field value={title} onChangeText={setTitle} placeholder="Name, e.g. Friday money check" />
      <Field
        value={prompt}
        onChangeText={setPrompt}
        placeholder="What to do, in your words: tell me what money came back this week and what is still owed"
        multiline
      />
      <Segmented
        options={[
          { value: 'daily', label: 'Every day' },
          { value: 'weekly', label: 'On days' },
          { value: 'every', label: 'Every few hours' },
        ]}
        value={type}
        onChange={setType}
      />
      {type === 'weekly' ? (
        <View className="flex-row gap-2">
          {DAYS.map((label, i) => (
            <Pressable
              // biome-ignore lint/suspicious/noArrayIndexKey: the seven weekdays are fixed
              key={i}
              onPress={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}
              accessibilityLabel={
                ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]
              }
              accessibilityState={{ selected: days.includes(i) }}
              className={cn(
                'h-9 w-9 items-center justify-center rounded-full',
                days.includes(i) ? 'bg-primary' : 'bg-tab-card',
              )}
            >
              <Text
                className={cn('text-[13px]', days.includes(i) ? 'text-primary-ink' : 'text-ink')}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {type === 'every' ? (
        <View className="flex-row flex-wrap gap-2">
          {[60, 120, 240, 480, 720].map((m) => (
            <Pill
              key={m}
              label={`${m / 60} h`}
              active={minutes === m}
              onPress={() => setMinutes(m)}
            />
          ))}
        </View>
      ) : (
        <View className="flex-row items-center gap-2">
          <Text className="text-[13px] text-muted">At</Text>
          <Field value={time} onChangeText={setTime} className="w-[90px]" label="Time" />
        </View>
      )}
      <View className="flex-row items-center gap-2">
        <Text className="text-[13px] text-muted">Until</Text>
        <Field
          value={until}
          onChangeText={setUntil}
          placeholder="no end (or 2026-12-31)"
          className="w-[190px]"
          label="Last day, optional"
        />
        {until ? <Pill label="No end" onPress={() => setUntil('')} /> : null}
      </View>
      <SwitchRow
        label="May propose actions"
        hint={
          does === 'act'
            ? 'It can draft replies, events or calls; every one waits for your OK.'
            : 'It only reads and tells you.'
        }
        value={does === 'act'}
        onChange={(v) => setDoes(v ? 'act' : 'tell')}
      />
      {error ? <Note tone="danger">{error}</Note> : null}
      <View className="flex-row gap-2">
        <Pill
          label={act.isPending ? 'Saving…' : 'Save'}
          tone="primary"
          disabled={!valid || act.isPending}
          onPress={save}
        />
      </View>
    </Card>
  );
}

function QuietHours({
  quiet,
  timezone,
}: {
  quiet: { enabled: boolean; start: string; end: string };
  timezone: string;
}) {
  const save = useSaveQuiet();
  const [start, setStart] = useState(quiet.start);
  const [end, setEnd] = useState(quiet.end);
  return (
    <Card title="Quiet hours">
      <SwitchRow
        label={quiet.enabled ? `Quiet ${quiet.start}–${quiet.end}` : 'Off'}
        hint={`Cards, hits and call results wait and arrive together at the end (${timezone}). Your brief and your own routines still come at the time you chose.`}
        value={quiet.enabled}
        onChange={(enabled) => save.mutate({ ...quiet, enabled })}
      />
      <View className="flex-row items-center gap-2">
        <Field value={start} onChangeText={setStart} className="w-[90px]" label="Quiet from" />
        <Text className="text-muted">to</Text>
        <Field value={end} onChangeText={setEnd} className="w-[90px]" label="Quiet until" />
        <Pill
          label="Save"
          tone="primary"
          disabled={
            !HHMM.test(start) || !HHMM.test(end) || (start === quiet.start && end === quiet.end)
          }
          onPress={() => save.mutate({ enabled: true, start, end })}
        />
      </View>
    </Card>
  );
}
