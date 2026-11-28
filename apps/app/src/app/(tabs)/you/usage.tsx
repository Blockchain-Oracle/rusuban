import { type Href, router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Card, Field, Loading, Note, Page, Pill } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { workspaceIdOf } from '@/lib/cloud';
import { timeAgo } from '@/lib/format';
import { useAgent } from '@/lib/session';
import { usd, useSetLimit, useUsage } from '@/lib/you';

const SERVICE: Record<string, { name: string; logo?: string }> = {
  openai: { name: 'OpenAI', logo: 'openai' },
  anthropic: { name: 'Anthropic', logo: 'anthropic' },
  ollama: { name: 'Ollama Cloud', logo: 'ollama' },
  gemini: { name: 'Gemini', logo: 'gemini' },
  gmail: { name: 'Gmail (Composio)', logo: 'gmail' },
  calendar: { name: 'Calendar (Composio)', logo: 'google-calendar' },
  drive: { name: 'Drive (Composio)', logo: 'google-drive' },
  composio: { name: 'Composio', logo: 'composio' },
  slack: { name: 'Slack', logo: 'slack' },
  box: { name: 'Box', logo: 'box' },
  github: { name: 'GitHub', logo: 'github' },
  pinecone: { name: 'Pinecone', logo: 'pinecone' },
  typesafe: { name: 'TypeSafe Jev', logo: 'typesafe' },
  elevenlabs: { name: 'ElevenLabs', logo: 'elevenlabs' },
  browserbase: { name: 'Browserbase', logo: 'browserbase' },
  firecrawl: { name: 'Firecrawl', logo: 'firecrawl' },
  exa: { name: 'Exa', logo: 'exa' },
  agentmail: { name: 'AgentMail' },
  sprite: { name: 'Fly Sprite', logo: 'fly' },
};

const UNIT: Record<string, (n: number) => string> = {
  tokens: (n) =>
    `${n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : n} tokens`,
  call: (n) => `${n.toLocaleString()} request${n === 1 ? '' : 's'}`,
  wake: (n) => `${n.toLocaleString()} wake${n === 1 ? '' : 's'}`,
  minute: (n) => `${n.toFixed(1)} min`,
};

/** Usage: this month by service, the estimated model spend and its limit. */
export default function UsageScreen() {
  const u = useUsage();
  const setLimit = useSetLimit();
  const cloud = Boolean(workspaceIdOf(useAgent()));
  const [limit, setLimitText] = useState('');
  const d = u.data;
  const spent = d?.spentMicros ?? 0;
  const cap = d?.limitUsd ? d.limitUsd * 1e6 : null;
  const share = cap ? Math.min(1, spent / cap) : 0;
  const month = new Date(d?.since ?? Date.now()).toLocaleDateString(undefined, { month: 'long' });

  return (
    <Page muted="Usage," title={`what ${month} cost so far`}>
      {u.isLoading ? <Loading /> : null}
      {d ? (
        <View className="gap-4 rounded-card bg-primary p-6">
          <Text className="text-[13px] text-white/80">Model spend this month (estimate)</Text>
          <Text className="font-sans-medium text-[44px] leading-[48px] text-white">
            {usd(spent)}
          </Text>
          {cap ? (
            <View className="gap-2">
              <View className="h-2 overflow-hidden rounded-full bg-white/25">
                <View
                  className="h-2 rounded-full bg-white"
                  style={{ width: `${Math.round(share * 100)}%` }}
                />
              </View>
              <Text className="text-[13px] text-white/85">
                {share >= 1
                  ? `Limit of $${d.limitUsd} reached: checks, watchers and routines are paused.`
                  : `${Math.round(share * 100)}% of your $${d.limitUsd} limit`}
              </Text>
            </View>
          ) : (
            <Text className="text-[13px] text-white/85">No monthly limit set.</Text>
          )}
        </View>
      ) : null}

      <Card title="Monthly limit">
        <Note>
          When the estimate reaches it, background work (checks, watchers, routines, the brief)
          pauses until next month. What you start yourself still runs.
        </Note>
        <View className="flex-row items-center gap-2">
          <Text className="text-[18px] text-muted">$</Text>
          <Field
            value={limit}
            onChangeText={(t) => setLimitText(t.replace(/[^0-9.]/g, ''))}
            placeholder={d?.limitUsd ? String(d.limitUsd) : '20'}
            className="w-[120px]"
            label="Monthly limit in dollars"
          />
          <Pill
            label={setLimit.isPending ? 'Saving…' : 'Save'}
            tone="primary"
            disabled={!Number(limit) || setLimit.isPending}
            onPress={() => setLimit.mutate(Number(limit), { onSuccess: () => setLimitText('') })}
          />
          {/* On Cloud the limit can go down, never off: Remove would only be refused. */}
          {d?.limitUsd && !cloud ? (
            <Pill label="Remove" onPress={() => setLimit.mutate(null)} />
          ) : null}
        </View>
        {setLimit.error instanceof ApiError && setLimit.error.code === 'cloud_cap' ? (
          <Note tone="danger">On Rusuban Cloud the limit can go down, not up.</Note>
        ) : null}
      </Card>

      {d ? (
        <Card title="By service">
          {d.services.length === 0 ? <Note>Nothing used yet this month.</Note> : null}
          {d.services.map((s) => {
            const meta = SERVICE[s.service] ?? { name: s.service };
            return (
              <View key={`${s.service}:${s.unit}`} className="flex-row items-center gap-3">
                <LogoTile slug={meta.logo ?? ''} name={meta.name} size={32} />
                <View className="flex-1">
                  <Text className="text-[15px] text-ink">{meta.name}</Text>
                  <Text className="text-[13px] text-muted">
                    {(UNIT[s.unit] ?? ((n: number) => `${n} ${s.unit}`))(s.units)} · last{' '}
                    {timeAgo(s.lastAt)}
                  </Text>
                </View>
                <Text className="font-sans-medium text-[15px] text-ink">
                  {s.costMicros ? usd(s.costMicros) : s.unit === 'tokens' ? 'not priced' : '—'}
                </Text>
              </View>
            );
          })}
          <Note>
            Model prices are OpenAI's published standard rates; other models are counted in tokens
            and don't count toward the limit. Other services are counted in their own units; their
            bills come from each provider.
          </Note>
        </Card>
      ) : null}
      {d?.jobs.length ? (
        <Card title="By job">
          {d.jobs.map((j) => (
            <Pressable
              key={j.jobId}
              disabled={!j.href}
              onPress={() => j.href && router.push(j.href as Href)}
              className="flex-row items-center gap-3 active:opacity-70"
            >
              <Text className="flex-1 text-[14px] text-ink" numberOfLines={1}>
                {j.label}
              </Text>
              <Text className="text-[13px] text-muted">
                {j.costMicros ? usd(j.costMicros) : `${Math.round(j.units * 10) / 10}`}
              </Text>
            </Pressable>
          ))}
        </Card>
      ) : null}
    </Page>
  );
}
