import { router } from 'expo-router';
import {
  Activity,
  Eye,
  GitPullRequest,
  HandCoins,
  Inbox,
  Lock,
  type LucideIcon,
  Phone,
  Receipt,
  Repeat,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Switch, TextInput, View } from 'react-native';
import { OwnAgentOnly } from '@/components/conditions';
import { LogoTile } from '@/components/logo-tile';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDatasets, useNewMiniApp } from '@/lib/code';
import { RequirePaired } from '@/lib/session';

/** A new mini-app: what it should show and which of your data it may see. */
export default function NewMiniAppScreen() {
  return (
    <RequirePaired>
      <Sheet label="New mini-app">
        <OwnAgentOnly where="pages">
          <NewApp />
        </OwnAgentOnly>
      </Sheet>
    </RequirePaired>
  );
}

function NewApp() {
  const sets = useDatasets();
  const create = useNewMiniApp();
  const [title, setTitle] = useState('');
  const [want, setWant] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const field =
    'rounded-xl border border-line bg-surface px-3.5 py-3 font-sans text-[15px] text-ink';
  // The owner's own picks win: suggestions only pre-switch until they touch a switch.
  const touched = useRef(false);
  const toggle = (name: string) => {
    touched.current = true;
    setScopes((s) => (s.includes(name) ? s.filter((x) => x !== name) : [...s, name]));
  };
  useEffect(() => {
    if (touched.current) return;
    setScopes(suggestedFor(want, sets.data?.items ?? []));
  }, [want, sets.data]);

  return (
    <View className="gap-5">
      <Text className="font-sans-medium text-[26px] leading-8 text-muted">
        A small app,{' '}
        <Text className="font-sans-medium text-[26px] leading-8 text-ink">from your own data</Text>
      </Text>
      <View className="gap-2">
        <Text className="text-[13px] text-muted">Name</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Money recovered"
          placeholderTextColor="#A3A3A3"
          className={field}
        />
      </View>
      <View className="gap-2">
        <Text className="text-[13px] text-muted">What it should show</Text>
        <TextInput
          value={want}
          onChangeText={setWant}
          multiline
          textAlignVertical="top"
          placeholder="A dashboard of money recovered this month: the total, each merchant as a bar, and what's still open."
          placeholderTextColor="#A3A3A3"
          className={cn(field, 'min-h-[110px]')}
        />
      </View>
      <ScopePicker
        sets={sets.data?.items}
        scopes={scopes}
        want={want}
        onToggle={toggle}
        onSet={(names) => {
          touched.current = true;
          setScopes(names);
        }}
      />
      {create.isError ? (
        <Text className="text-[13px] text-danger">
          {create.error instanceof ApiError && create.error.code.length > 12
            ? create.error.code
            : 'Couldn’t start the build. Try again.'}
        </Text>
      ) : null}
      <View className="flex-row">
        <Action
          label={
            create.isPending
              ? 'Starting…'
              : scopes.length
                ? `Build with ${scopes.length} source${scopes.length === 1 ? '' : 's'}`
                : 'Pick what it may see'
          }
          primary
          disabled={
            title.trim().length < 2 || want.trim().length < 5 || !scopes.length || create.isPending
          }
          onPress={() =>
            create.mutate(
              { title: title.trim(), want: want.trim(), scopes },
              {
                onSuccess: (a) =>
                  router.replace({ pathname: '/mini-app/[id]', params: { id: a.id } }),
              },
            )
          }
        />
      </View>
      <Text className="text-[12px] leading-5 text-muted">
        It’s built in your sandboxed workshop from the shape of the data only, never the data
        itself. It goes live after you approve it, runs with no network, and only reads.
      </Text>
    </View>
  );
}

const GMAIL = { slug: 'gmail', name: 'Gmail' };

/** Each dataset as the thing it stands for: its icon, where its data comes from, and the words that suggest it. */
const DATASET: Record<
  string,
  { icon: LucideIcon; from: { slug: string; name: string } | null; hint: RegExp }
> = {
  money: { icon: HandCoins, from: GMAIL, hint: /money|refund|owed|recover|claim/i },
  payments: { icon: Receipt, from: GMAIL, hint: /pay|spen[dt]|charge|expense|budget/i },
  subscriptions: { icon: Repeat, from: GMAIL, hint: /subscri|recurring|renew/i },
  needs_you: { icon: Inbox, from: GMAIL, hint: /inbox|e-?mail|\bmail|needs you/i },
  calls: { icon: Phone, from: null, hint: /\bcalls?\b/i },
  watchers: { icon: Eye, from: null, hint: /watch|price|in stock/i },
  activity: { icon: Activity, from: null, hint: /activity|what (my|the) agent did/i },
  code: {
    icon: GitPullRequest,
    from: { slug: 'github', name: 'GitHub' },
    hint: /\bcode\b|pull request|\brepo|\bprs?\b/i,
  },
};

/** The datasets the request mentions ("money recovered" → Money back). */
function suggestedFor(want: string, sets: { name: string }[]): string[] {
  return sets.filter((d) => DATASET[d.name]?.hint.test(want)).map((d) => d.name);
}

/**
 * "It may see": one grouped list, a switch per row (Apple Health's access sheet, Amie's
 * integrations, Claude's connector permissions). Each row says what it is and where it comes
 * from; a lock line says it only reads.
 */
function ScopePicker({
  sets,
  scopes,
  want,
  onToggle,
  onSet,
}: {
  sets: { name: string; label: string }[] | undefined;
  scopes: string[];
  want: string;
  onToggle: (name: string) => void;
  onSet: (names: string[]) => void;
}) {
  const all = sets ?? [];
  const suggested = new Set(suggestedFor(want, all));
  const everything = all.length > 0 && scopes.length === all.length;
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between px-1">
        <Text className="font-sans-medium text-[15px] text-ink">It may see</Text>
        {all.length ? (
          <Pressable onPress={() => onSet(everything ? [] : all.map((d) => d.name))} hitSlop={8}>
            <Text className="font-sans-medium text-[14px] text-primary">
              {everything ? 'Clear' : 'Choose all'}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <View className="overflow-hidden rounded-card border border-line bg-surface">
        {!sets
          ? [0, 1, 2].map((n) => <View key={n} className="m-3 h-10 rounded-tile bg-tab-card" />)
          : all.map((d, i) => {
              const meta = DATASET[d.name];
              const Icon = meta?.icon ?? Inbox;
              const [title, ...rest] = d.label.split(':');
              const holds = rest.join(':').trim();
              const on = scopes.includes(d.name);
              return (
                <View key={d.name}>
                  {i ? <View className="ml-[60px] h-px bg-line" /> : null}
                  <Pressable
                    onPress={() => onToggle(d.name)}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={title}
                    className="flex-row items-center gap-3 px-4 py-3 active:bg-tab-card web:hover:bg-nav-hover"
                  >
                    <View className="h-8 w-8 items-center justify-center rounded-tile bg-tab-card">
                      <Icon size={16} color={on ? '#097BFF' : '#A3A3A3'} />
                    </View>
                    <View className="flex-1 gap-0.5">
                      <View className="flex-row flex-wrap items-center gap-2">
                        <Text className="font-sans-medium text-[15px] text-ink">{title}</Text>
                        {suggested.has(d.name) ? (
                          <Text className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                            Suggested
                          </Text>
                        ) : null}
                      </View>
                      {holds ? (
                        <Text className="text-[13px] leading-5 text-muted">{holds}</Text>
                      ) : null}
                      {meta?.from ? (
                        <View className="flex-row items-center gap-1.5 pt-0.5">
                          <LogoTile slug={meta.from.slug} name={meta.from.name} size={16} />
                          <Text className="text-[12px] text-muted">from {meta.from.name}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Switch
                      value={on}
                      onValueChange={() => onToggle(d.name)}
                      trackColor={{ true: '#097BFF', false: undefined }}
                      accessibilityLabel={title}
                    />
                  </Pressable>
                </View>
              );
            })}
      </View>
      <View className="flex-row items-center gap-1.5 px-1">
        <Lock size={13} color="#A3A3A3" />
        <Text className="text-[12px] leading-5 text-muted">
          Read-only. Never phone numbers, full card numbers or message text.
        </Text>
      </View>
    </View>
  );
}
