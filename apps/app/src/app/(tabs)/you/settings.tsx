import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { LeaveSection } from '@/components/leave';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Card, Field, Loading, Note, Page, Pill, Segmented, SwitchRow } from '@/components/you-ui';
import { api } from '@/lib/api';
import { type Appearance, setAppearance, useAppearance } from '@/lib/appearance';
import { setSounds, useFirstRun } from '@/lib/first-run';
import { enablePush } from '@/lib/push';
import { useAgent } from '@/lib/session';
import { play } from '@/lib/sounds';
import { useNotificationsOff, useSaveSettings, useSettings } from '@/lib/you';

const PROVIDER_NAME: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  ollama: 'Ollama',
  gemini: 'Gemini',
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Settings: you, your clock, how it looks here, notifications, models. */
export default function SettingsScreen() {
  const agent = useAgent();
  const q = useSettings();
  const save = useSaveSettings();
  const pushOff = useNotificationsOff();
  const appearance = useAppearance();
  const firstRun = useFirstRun();
  const s = q.data;
  const [name, setName] = useState('');
  const [tz, setTz] = useState('');
  const [brief, setBrief] = useState('');
  const [brain, setBrain] = useState('');
  const [fast, setFast] = useState('');
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  useEffect(() => {
    if (!s) return;
    setName(s.name ?? '');
    setTz(s.timezone);
    setBrief(s.briefTime);
    const o = s.provider ? s.overrides[s.provider] : undefined;
    setBrain(o?.brain ?? '');
    setFast(o?.fast ?? '');
  }, [s]);

  const put = (body: Record<string, unknown>, what: string) =>
    save.mutate(body, {
      onSuccess: () => setSaved(`${what} saved.`),
      onError: () => setSaved(`Couldn't save ${what.toLowerCase()}.`),
    });

  return (
    <Page muted="Settings," title="how Rusuban works for you">
      {q.isLoading ? <Loading /> : null}
      {saved ? <Note>{saved}</Note> : null}
      {s ? (
        <>
          <Card title="You">
            <Text className="text-[13px] text-muted">Your name (the agent says it on calls)</Text>
            <View className="flex-row items-center gap-2">
              <Field
                value={name}
                onChangeText={setName}
                placeholder="Your first name"
                className="flex-1"
              />
              <Pill
                label="Save"
                tone="primary"
                disabled={!name.trim() || name === s.name}
                onPress={() => put({ name: name.trim() }, 'Name')}
              />
            </View>
            <SwitchRow
              label="Show my first name publicly"
              hint="On the live view anyone can open, and in replies to people who email Rusuban. Off: it says “the owner”."
              value={s.nameOnLiveView}
              disabled={save.isPending}
              onChange={(v) => put({ nameOnLiveView: v }, 'Name setting')}
            />
            <Text className="text-[13px] text-muted">
              Timezone (the brief, routines and quiet hours)
            </Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Field
                value={tz}
                onChangeText={setTz}
                placeholder="Africa/Lagos"
                className="min-w-[180px] flex-1"
              />
              <Pill
                label="Save"
                tone="primary"
                disabled={!tz.trim() || tz === s.timezone}
                onPress={() => put({ timezone: tz.trim() }, 'Timezone')}
              />
              {deviceTz && deviceTz !== s.timezone ? (
                <Pill
                  label={`Use ${deviceTz}`}
                  onPress={() => put({ timezone: deviceTz }, 'Timezone')}
                />
              ) : null}
            </View>
            <Text className="text-[13px] text-muted">Morning brief at</Text>
            <View className="flex-row items-center gap-2">
              <Field
                value={brief}
                onChangeText={setBrief}
                className="w-[90px]"
                label="Brief time"
              />
              <Pill
                label="Save"
                tone="primary"
                disabled={!HHMM.test(brief) || brief === s.briefTime}
                onPress={() => put({ briefTime: brief }, 'Brief time')}
              />
              <Pill label="Quiet hours" onPress={() => router.push('/you/routines')} />
            </View>
          </Card>

          <Card title="On this device">
            <Text className="text-[13px] text-muted">Appearance</Text>
            <Segmented<Appearance>
              options={[
                { value: 'system', label: 'Like the system' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
              value={appearance}
              onChange={setAppearance}
            />
            <Text className="text-[13px] text-muted">Notifications</Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Pill
                label="Turn on for this device"
                onPress={async () => {
                  const r = await enablePush(agent).catch(() => 'unsupported' as const);
                  setPushNote(
                    r === 'granted'
                      ? 'On for this device.'
                      : r === 'denied'
                        ? 'Blocked in system settings.'
                        : 'Not available here.',
                  );
                }}
              />
              <Pill
                label="Turn off here"
                onPress={() =>
                  pushOff.mutate(undefined, {
                    onSuccess: () => setPushNote('Off for this device.'),
                    onError: () => setPushNote("Couldn't turn it off. Try again."),
                  })
                }
              />
              <Pill
                label="Send a test"
                onPress={() =>
                  void api<{ sent: number }>(agent, '/api/push/test', { method: 'POST' })
                    .then((r) =>
                      setPushNote(
                        r.sent
                          ? 'Sent. It should arrive in a moment.'
                          : 'Not on for this device yet.',
                      ),
                    )
                    .catch(() => setPushNote("Couldn't send one. Try again."))
                }
              />
              {pushNote ? <Text className="text-[13px] text-muted">{pushNote}</Text> : null}
            </View>
            <SwitchRow
              label="Sounds"
              hint="A soft sound when you send, when your agent answers, and when a card needs you."
              value={firstRun.prefs.sounds}
              onChange={(on) => {
                setSounds(on);
                if (on) play('receive');
              }}
            />
          </Card>

          <Card title="Models">
            <Note>The brain answers chat and plans; the fast model drafts and summarises.</Note>
            <View className="flex-row flex-wrap gap-2">
              {s.providers.map((p) => (
                <View key={p} className="flex-row items-center">
                  <Pill
                    label={PROVIDER_NAME[p] ?? p}
                    active={s.provider === p}
                    onPress={() => put({ provider: p }, 'Brain')}
                  />
                </View>
              ))}
            </View>
            {s.provider ? (
              <View className="gap-2">
                <View className="flex-row items-center gap-2">
                  <LogoTile slug={s.provider} name={s.provider} size={28} />
                  <Text className="text-[13px] text-muted">
                    Model ids for {PROVIDER_NAME[s.provider] ?? s.provider} (empty = Rusuban's
                    default)
                  </Text>
                </View>
                <Field
                  value={brain}
                  onChangeText={setBrain}
                  placeholder="Brain, e.g. gpt-5.5"
                  mono
                />
                <Field
                  value={fast}
                  onChangeText={setFast}
                  placeholder="Fast, e.g. gpt-5.4-mini"
                  mono
                />
                <View className="flex-row">
                  <Pill
                    label="Save models"
                    tone="primary"
                    onPress={() =>
                      put(
                        {
                          models: {
                            provider: s.provider,
                            brain: brain.trim() || undefined,
                            fast: fast.trim() || undefined,
                          },
                        },
                        'Models',
                      )
                    }
                  />
                </View>
                <Note>
                  If the chosen service isn't connected, Rusuban uses the first one that is.
                </Note>
              </View>
            ) : null}
          </Card>
          <LeaveSection />
          <Text className="text-center text-[12px] text-muted">Rusuban {s.version}</Text>
        </>
      ) : null}
    </Page>
  );
}
