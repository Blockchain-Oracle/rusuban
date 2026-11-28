import { router } from 'expo-router';
import { FlaskConical, Lock, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { Card, Field, Loading, Note, Page, Pill, Segmented, SwitchRow } from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import {
  type RulesData,
  type RuleView,
  useRuleAction,
  useRules,
  useSaveSettings,
  useSettings,
  useWhatIf,
} from '@/lib/you';

const EFFECT_CLS: Record<RuleView['effect'], string> = {
  allow: 'bg-success/15 text-success',
  ask: 'bg-primary/10 text-primary',
  deny: 'bg-danger/10 text-danger',
  handoff: 'bg-tab-card text-muted',
};

/** Rules: the locked floor, your rules, and what would happen. */
export default function RulesScreen() {
  const q = useRules();
  const d = q.data;
  return (
    <Page
      muted="Rules,"
      title="what may happen without asking"
      right={
        <Pill
          label="New rule"
          icon={Plus}
          tone="primary"
          onPress={() => router.push({ pathname: '/start/[kind]', params: { kind: 'rule' } })}
        />
      }
    >
      {q.isLoading ? <Loading /> : null}
      {d ? (
        <>
          <Prepares />
          <Card title="Always asks (locked)">
            <Note>No rule can lift these. Every one waits for your OK, every time.</Note>
            {d.floor.map((f) => (
              <View key={f.id} className="flex-row items-start gap-3">
                <View className="mt-0.5 h-7 w-7 items-center justify-center rounded-tile bg-tab-card">
                  <Lock size={13} color="#A3A3A3" />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] text-ink">{f.title}</Text>
                  <Text className="text-[13px] leading-5 text-muted">{f.detail}</Text>
                </View>
              </View>
            ))}
          </Card>

          {d.pending.length ? (
            <Card title="Waiting for another device">
              {d.pending.map((p) => (
                <View key={p.approvalId} className="flex-row items-center gap-3">
                  <Text className="flex-1 text-[14px] text-ink">
                    Allow without asking: {p.kindTitle}
                    {p.target === '*' ? '' : ` for ${p.target}`}
                  </Text>
                  <Pill
                    label="Open card"
                    onPress={() => router.push(`/approval/${p.approvalId}`)}
                  />
                </View>
              ))}
              <Note>
                Approve it on a different paired device, so a stolen session can't add rules.
              </Note>
            </Card>
          ) : null}

          <RuleList
            title="Your rules"
            rules={d.rules}
            empty="None yet. Add one below, or choose “Approve, and always allow” on a card."
          />
          {d.allowances.length ? (
            <RuleList title="Allowed in one conversation" rules={d.allowances} empty="" />
          ) : null}
          <AddRule kinds={d.kinds} />
          <Tester kinds={d.kinds} />
        </>
      ) : null}
    </Page>
  );
}

/** The agent's own initiative: prepare the next step when something needs you. */
function Prepares() {
  const settings = useSettings();
  const save = useSaveSettings();
  const on = settings.data?.prepares ?? true;
  return (
    <Card title="Works on its own">
      <SwitchRow
        label="Prepares the next step when something needs you"
        value={on}
        onChange={(v) => save.mutate({ prepares: v })}
      />
      <Note>
        It drafts the reply, the claim or the calendar change, and looks up what it needs. Anything
        that leaves still waits for your OK on a card.
      </Note>
    </Card>
  );
}

function RuleList({ title, rules, empty }: { title: string; rules: RuleView[]; empty: string }) {
  const act = useRuleAction();
  return (
    <Card title={title}>
      {rules.length === 0 ? <Note>{empty}</Note> : null}
      {rules.map((r) => (
        <View key={r.id} className="gap-1.5 border-b border-line pb-3 last:border-b-0 last:pb-0">
          <View className="flex-row items-center gap-2">
            <Text className={cn('rounded-full px-2.5 py-1 text-[12px]', EFFECT_CLS[r.effect])}>
              {r.effectText}
            </Text>
            <Text className="flex-1 text-[14px] text-ink" numberOfLines={2}>
              {r.kindTitle}
              {r.target === '*' ? '' : ` · ${r.target}`}
            </Text>
            <Pill label="Remove" onPress={() => act.mutate({ action: 'revoke', id: r.id })} />
          </View>
          <Text className="text-[12px] leading-4 text-muted">
            {r.conversationTitle ? `In “${r.conversationTitle}” · ` : ''}
            {r.basis ?? `Added ${timeAgo(r.createdAt)}`}
          </Text>
        </View>
      ))}
    </Card>
  );
}

function KindPicker({
  kinds,
  value,
  onChange,
  unlockedOnly,
}: {
  kinds: RulesData['kinds'];
  value: string;
  onChange: (k: string) => void;
  unlockedOnly?: boolean;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
      {kinds
        .filter((k) => !unlockedOnly || !k.locked)
        .map((k) => (
          <Pill
            key={k.kind}
            label={k.title}
            active={value === k.kind}
            onPress={() => onChange(k.kind)}
          />
        ))}
    </ScrollView>
  );
}

function AddRule({ kinds }: { kinds: RulesData['kinds'] }) {
  const act = useRuleAction();
  const [kind, setKind] = useState('email.reply');
  const [target, setTarget] = useState('');
  const [effect, setEffect] = useState<'allow' | 'ask' | 'deny'>('allow');
  const [done, setDone] = useState<string | null>(null);
  const locked = kinds.find((k) => k.kind === kind)?.locked;
  return (
    <Card title="Add a rule">
      <KindPicker kinds={kinds} value={kind} onChange={setKind} />
      <Field
        value={target}
        onChangeText={setTarget}
        placeholder="For whom or what: dana@example.com, or * for anyone"
      />
      <Segmented
        options={[
          { value: 'allow', label: 'Allow without asking' },
          { value: 'ask', label: 'Always ask' },
          { value: 'deny', label: 'Never do' },
        ]}
        value={effect}
        onChange={setEffect}
      />
      {effect === 'allow' && locked ? (
        <Note tone="danger">This action is on the locked floor: it always asks.</Note>
      ) : effect === 'allow' ? (
        <Note>
          Allowing makes a card you confirm on another paired device. Even then it only runs when
          your own message asks for it and nothing from outside is in the chat.
        </Note>
      ) : null}
      <View className="flex-row items-center gap-2">
        <Pill
          label={act.isPending ? 'Adding…' : 'Add rule'}
          icon={Plus}
          tone="primary"
          disabled={!target.trim() || (effect === 'allow' && locked) || act.isPending}
          onPress={() =>
            act.mutate(
              { action: 'add', kind, target: target.trim(), effect },
              {
                onSuccess: (r) => {
                  setTarget('');
                  setDone(
                    'card' in r && r.card
                      ? 'Card made: approve it on your other device.'
                      : 'Rule added.',
                  );
                },
              },
            )
          }
        />
        {done ? <Text className="text-[13px] text-muted">{done}</Text> : null}
      </View>
    </Card>
  );
}

const VERDICT = {
  run: { label: 'Runs without asking', cls: 'bg-success/15 text-success' },
  ask: { label: 'Asks you first', cls: 'bg-primary/10 text-primary' },
  deny: { label: 'Never happens', cls: 'bg-danger/10 text-danger' },
};

function Tester({ kinds }: { kinds: RulesData['kinds'] }) {
  const w = useWhatIf();
  const [kind, setKind] = useState('email.reply');
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const [untrusted, setUntrusted] = useState(false);
  const v = w.data ? VERDICT[w.data.verdict] : null;
  return (
    <Card title="What would happen">
      <Note>Try an action against your rules and the floor. Nothing is sent.</Note>
      <KindPicker kinds={kinds} value={kind} onChange={setKind} />
      <Field value={target} onChangeText={setTarget} placeholder="To: dana@example.com" />
      <Field
        value={text}
        onChangeText={setText}
        placeholder="What you'd say: reply to Dana that Friday works"
      />
      <SwitchRow
        label="An email or web page was read in this chat"
        value={untrusted}
        onChange={setUntrusted}
      />
      <View className="flex-row">
        <Pill
          label={w.isPending ? 'Checking…' : 'Check'}
          icon={FlaskConical}
          tone="primary"
          onPress={() =>
            w.mutate({
              kind,
              target: target.trim() || '*',
              text: text.trim() || undefined,
              untrusted,
            })
          }
        />
      </View>
      {w.data && v ? (
        <View className="gap-2 rounded-tile bg-canvas p-3">
          <Text className={cn('self-start rounded-full px-3 py-1 text-[13px]', v.cls)}>
            {v.label}
          </Text>
          {w.data.rule ? (
            <Text className="text-[13px] text-muted">
              Rule: {w.data.rule.effectText}
              {w.data.rule.target === '*' ? '' : ` for ${w.data.rule.target}`}
            </Text>
          ) : w.data.verdict === 'ask' && !w.data.locked ? (
            <Text className="text-[13px] text-muted">No rule covers this, so it asks.</Text>
          ) : null}
          {w.data.reasons.map((r) => (
            <Text key={r} className="text-[13px] leading-5 text-ink">
              · {r}
            </Text>
          ))}
        </View>
      ) : null}
      {w.isError ? <Note tone="danger">Couldn't check. Try again.</Note> : null}
    </Card>
  );
}
