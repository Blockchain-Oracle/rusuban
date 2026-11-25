import * as Clipboard from 'expo-clipboard';
import { openBrowserAsync } from 'expo-web-browser';
import { Check, Copy, ExternalLink, Lock, Search } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Switch, TextInput, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Action, MONO, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  type Auth,
  type Engine,
  type LoginView,
  type Repo,
  useAvailableRepos,
  useCodeSetup,
  useLogin,
  useLoginAction,
  useSaveRepos,
  useSetEngine,
  useStartLogin,
  type WorkshopStatus,
} from '@/lib/code';
import { timeAgo } from '@/lib/format';
import { queryClient } from '@/lib/query';
import { RequirePaired } from '@/lib/session';

/**
 * Code settings (PLAN S08): which coding agent runs code tasks, its sign-in, and the repos it
 * may touch. The ChatGPT sign-in happens on the owner's own workshop Sprite with a one-time code
 * (Codex device sign-in); the token never reaches this app or the agent.
 */
export default function CodeSetupScreen() {
  return (
    <RequirePaired>
      <Sheet label="Code settings" width={680}>
        <Setup />
      </Sheet>
    </RequirePaired>
  );
}

interface Option {
  engine: Engine;
  auth: Auth;
  logo: string;
  name: string;
  how: string;
  available: (w: WorkshopStatus) => boolean;
  missing: string;
}

const OPTIONS: Option[] = [
  {
    engine: 'codex',
    auth: 'chatgpt',
    logo: 'openai',
    name: 'Codex · your ChatGPT plan',
    how: 'Sign in once with a code. Runs on your plan’s Codex limits.',
    available: (w) => w.engines.codex.installed,
    missing: 'Codex isn’t installed on the workshop.',
  },
  {
    engine: 'codex',
    auth: 'api_key',
    logo: 'openai',
    name: 'Codex · OpenAI API key',
    how: 'Uses the OpenAI key in your Sprites connector, paid per use.',
    available: (w) => w.engines.codex.installed && w.engines.codex.apiKey,
    missing: 'Add an OpenAI key to the workshop with the installer.',
  },
  {
    engine: 'claude',
    auth: 'api_key',
    logo: 'anthropic',
    name: 'Claude Code · Anthropic API key',
    how: 'Uses an Anthropic key in a Sprites connector. (Claude subscription sign-in isn’t allowed for apps like this.)',
    available: (w) => w.engines.claude.installed && w.engines.claude.apiKey,
    missing: 'Add an Anthropic key to the workshop with the installer.',
  },
];

function Setup() {
  const q = useCodeSetup();
  const setEngine = useSetEngine();
  const d = q.data;
  return (
    <View className="gap-6">
      <Text className="font-sans-medium text-[26px] leading-8 text-muted">
        Your coding agent,{' '}
        <Text className="font-sans-medium text-[26px] leading-8 text-ink">
          and the repos it may touch
        </Text>
      </Text>

      {q.isPending ? (
        <View className="flex-row items-center gap-3 rounded-tile bg-surface p-4">
          <ActivityIndicator color="#097BFF" />
          <Text className="text-[14px] text-muted">Waking the workshop…</Text>
        </View>
      ) : null}
      {d && !d.configured ? (
        <Notice text="The workshop Sprite isn’t set up yet. Run the installer’s “workshop” step on your Mac." />
      ) : null}
      {d?.workshopError && d.configured ? (
        <View className="gap-3 rounded-tile bg-orange/15 p-4">
          <Text className="text-[14px] leading-5 text-ink">{d.workshopError}</Text>
          <Action label="Try again" onPress={() => void q.refetch()} />
        </View>
      ) : null}

      {d?.workshop ? (
        <View className="gap-3">
          <Text className="font-sans-medium text-[15px] text-ink">Runs with</Text>
          {OPTIONS.map((o) => {
            const ok = o.available(d.workshop as WorkshopStatus);
            const chosen = d.choice.engine === o.engine && d.choice.auth === o.auth;
            return (
              <Pressable
                key={`${o.engine}-${o.auth}`}
                disabled={!ok || setEngine.isPending}
                onPress={() => setEngine.mutate({ engine: o.engine, auth: o.auth })}
                className={cn(
                  'flex-row items-start gap-3 rounded-tile border bg-surface p-4',
                  chosen ? 'border-primary' : 'border-line',
                  !ok && 'opacity-60',
                )}
              >
                <LogoTile slug={o.logo} name={o.name} size={40} />
                <View className="flex-1 gap-1">
                  <Text className="font-sans-medium text-[15px] text-ink">{o.name}</Text>
                  <Text className="text-[13px] leading-5 text-muted">{ok ? o.how : o.missing}</Text>
                  {o.auth === 'chatgpt' && ok ? (
                    <ChatgptState w={d.workshop as WorkshopStatus} />
                  ) : null}
                </View>
                <View
                  className={cn(
                    'mt-1 h-5 w-5 items-center justify-center rounded-full border',
                    chosen ? 'border-primary bg-primary' : 'border-line',
                  )}
                >
                  {chosen ? <Check size={12} color="#FFFFFF" strokeWidth={3} /> : null}
                </View>
              </Pressable>
            );
          })}
          {d.choice.engine === 'codex' && d.choice.auth === 'chatgpt' ? (
            <SignIn account={d.workshop.engines.codex.chatgpt} initial={d.workshop.login} />
          ) : null}
        </View>
      ) : null}

      {d?.configured ? <Repos picked={d.repos} /> : null}
    </View>
  );
}

function ChatgptState({ w }: { w: WorkshopStatus }) {
  const a = w.engines.codex.chatgpt;
  if (!a.signedIn) return <Text className="text-[13px] text-orange">Not signed in yet</Text>;
  return (
    <Text className="text-[13px] text-success">
      Signed in{a.email ? ` as ${a.email}` : ''}
      {a.plan ? ` · ${a.plan.charAt(0).toUpperCase()}${a.plan.slice(1)}` : ''}
    </Text>
  );
}

/** Device-code sign-in: the code big and centred, one tap to OpenAI, then it waits. */
function SignIn({
  account,
  initial,
}: {
  account: WorkshopStatus['engines']['codex']['chatgpt'];
  initial: LoginView;
}) {
  const start = useStartLogin();
  const action = useLoginAction();
  const [active, setActive] = useState(initial.state === 'waiting');
  const login = useLogin(active);
  const view: LoginView = login.data?.login ?? (start.data ? start.data : initial);
  const signedIn = view.state === 'signed_in' || (account.signedIn && view.state !== 'waiting');
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());
  // Once Codex has the sign-in, the account line (email, plan) comes from a fresh status.
  useEffect(() => {
    if (view.state === 'signed_in')
      void queryClient.invalidateQueries({ queryKey: ['code-setup'] });
  }, [view.state]);
  useEffect(() => {
    if (view.state !== 'waiting') return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [view.state]);

  if (signedIn) {
    const who = login.data?.account ?? account;
    return (
      <View className="flex-row items-center gap-3 rounded-tile bg-success/10 p-4">
        <View className="h-9 w-9 items-center justify-center rounded-full bg-success">
          <Check size={18} color="#FFFFFF" strokeWidth={3} />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[15px] text-ink">ChatGPT is signed in</Text>
          <Text className="text-[13px] text-muted">
            {who.email ?? 'On your workshop'}
            {who.plan ? ` · ${who.plan}` : ''} · the token stays on your workshop Sprite
          </Text>
        </View>
        <Action
          label="Sign out"
          danger
          onPress={() => action.mutate('logout', { onSettled: () => start.reset() })}
        />
      </View>
    );
  }

  if (view.state === 'waiting') {
    const left = Math.max(0, Math.round((view.expiresAt - now) / 1000));
    const host = view.url.replace(/^https:\/\//, '').split('/')[0];
    return (
      <View className="items-center gap-4 rounded-card border border-line bg-surface p-6">
        <Text className="text-center text-[14px] leading-5 text-muted">
          1. Open {host} and sign in to ChatGPT{'\n'}2. Enter this code
        </Text>
        <Pressable
          onPress={async () => {
            await Clipboard.setStringAsync(view.code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1_500);
          }}
          className="flex-row items-center gap-3 rounded-2xl bg-tab-card px-5 py-4 active:opacity-80"
          accessibilityLabel="Copy the code"
        >
          <Text
            selectable
            className="text-[30px] tracking-[4px] text-ink"
            style={{ fontFamily: MONO }}
          >
            {view.code}
          </Text>
          {copied ? <Check size={18} color="#2BB673" /> : <Copy size={18} color="#A3A3A3" />}
        </Pressable>
        <Pressable
          onPress={() => void openBrowserAsync(view.url)}
          className="flex-row items-center gap-2 rounded-xl bg-primary px-5 py-3 active:opacity-80"
        >
          <ExternalLink size={15} color="#FFFFFF" />
          <Text className="font-sans-medium text-[15px] text-primary-ink">Open OpenAI sign-in</Text>
        </Pressable>
        <View className="flex-row items-center gap-2">
          <ActivityIndicator size="small" color="#097BFF" />
          <Text className="text-[13px] text-muted">
            Waiting for you to approve · {Math.floor(left / 60)}:
            {String(left % 60).padStart(2, '0')}
          </Text>
        </View>
        <Pressable
          onPress={() =>
            action.mutate('cancel', {
              onSettled: () => {
                start.reset();
                setActive(false);
              },
            })
          }
        >
          <Text className="text-[13px] text-muted">Cancel</Text>
        </Pressable>
      </View>
    );
  }

  const failed = view.state === 'failed' ? view.error : start.isError ? errText(start.error) : null;
  return (
    <View className="gap-3 rounded-tile bg-surface p-4">
      <Text className="text-[13px] leading-5 text-muted">
        First turn on “device code” sign-in in ChatGPT → Settings → Security. Then sign in here:
        you’ll get a code to enter at OpenAI. Your ChatGPT login stays on your own workshop Sprite.
      </Text>
      {failed ? <Text className="text-[13px] leading-5 text-danger">{failed}</Text> : null}
      <View className="flex-row">
        <Action
          label={
            start.isPending ? 'Getting a code…' : failed ? 'Try again' : 'Sign in with ChatGPT'
          }
          primary
          disabled={start.isPending}
          onPress={() => start.mutate(undefined, { onSuccess: () => setActive(true) })}
        />
      </View>
    </View>
  );
}

function errText(err: unknown): string {
  if (err instanceof ApiError)
    return err.code.length > 3 ? err.code : 'The workshop didn’t answer. Try again.';
  return 'The workshop didn’t answer. Try again.';
}

/** The repo picker (Factory pattern): search, a switch per repo, the picked count. */
function Repos({ picked }: { picked: string[] }) {
  const q = useAvailableRepos(true);
  const save = useSaveRepos();
  const [filter, setFilter] = useState('');
  const [mine, setMine] = useState<Set<string>>(new Set(picked.map((r) => r.toLowerCase())));
  useEffect(() => setMine(new Set(picked.map((r) => r.toLowerCase()))), [picked]);
  const items = q.data?.items ?? [];
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = f ? items.filter((r) => r.fullName.toLowerCase().includes(f)) : items;
    // Picked first, then most recently pushed (the API's order).
    return [...list].sort(
      (a, b) =>
        Number(mine.has(b.fullName.toLowerCase())) - Number(mine.has(a.fullName.toLowerCase())),
    );
  }, [items, filter, mine]);
  const toggle = (r: Repo, on: boolean) => {
    const next = new Set(mine);
    if (on) next.add(r.fullName.toLowerCase());
    else next.delete(r.fullName.toLowerCase());
    setMine(next);
    save.mutate(items.filter((x) => next.has(x.fullName.toLowerCase())).map((x) => x.fullName));
  };
  const notConnected = q.error instanceof ApiError && q.error.code === 'github_not_connected';
  return (
    <View className="gap-3">
      <View className="flex-row items-end justify-between">
        <View className="gap-0.5">
          <Text className="font-sans-medium text-[15px] text-ink">Repos it may work on</Text>
          <Text className="text-[13px] text-muted">
            Code tasks and pull requests only ever touch these.
          </Text>
        </View>
        <Text className="text-[13px] text-muted">
          {mine.size} picked{items.length ? ` of ${items.length}` : ''}
        </Text>
      </View>
      {notConnected ? (
        <Notice text="GitHub isn’t connected. Run the installer’s “oauth” step and approve GitHub." />
      ) : null}
      {q.isPending ? (
        <View className="flex-row items-center gap-3 p-2">
          <ActivityIndicator color="#097BFF" />
          <Text className="text-[14px] text-muted">Loading your repos from GitHub…</Text>
        </View>
      ) : null}
      {items.length ? (
        <View className="overflow-hidden rounded-tile border border-line bg-surface">
          <View className="flex-row items-center gap-2 border-b border-line px-3.5 py-2.5">
            <Search size={15} color="#A3A3A3" />
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder="Search repos"
              placeholderTextColor="#A3A3A3"
              autoCapitalize="none"
              className="flex-1 font-sans text-[15px] text-ink"
            />
          </View>
          {shown.slice(0, 60).map((r) => {
            const on = mine.has(r.fullName.toLowerCase());
            return (
              <View
                key={r.fullName}
                className="flex-row items-center gap-3 border-b border-line px-3.5 py-3 last:border-b-0"
              >
                <LogoTile slug="github" name="GitHub" size={34} />
                <View className="flex-1 gap-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <Text className="font-sans-medium text-[14px] text-ink" numberOfLines={1}>
                      {r.fullName}
                    </Text>
                    {r.private ? <Lock size={12} color="#A3A3A3" /> : null}
                  </View>
                  <Text className="text-[12px] text-muted" numberOfLines={1}>
                    {[
                      r.language,
                      r.pushedAt ? `pushed ${timeAgo(Date.parse(r.pushedAt))}` : null,
                      r.description,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Switch
                  value={on}
                  onValueChange={(v) => toggle(r, v)}
                  trackColor={{ true: '#097BFF', false: undefined }}
                  accessibilityLabel={`Let code tasks use ${r.fullName}`}
                />
              </View>
            );
          })}
        </View>
      ) : null}
      {save.isError ? (
        <Text className="text-[13px] text-danger">Couldn’t save the repos. Try again.</Text>
      ) : null}
    </View>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <View className="rounded-tile bg-orange/15 p-4">
      <Text className="text-[14px] leading-5 text-ink">{text}</Text>
    </View>
  );
}
