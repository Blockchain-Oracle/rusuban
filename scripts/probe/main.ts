import { createGatewayClient, type GatewayList, listGateway } from '@rusuban/sprites';
import { CHECKS } from './checks.ts';
import type { CheckResult, Ctx, ProbeEnv } from './lib.ts';

/**
 * Runs inside the agent Sprite: `node probe.mjs > probe-results.md`.
 * Inputs (all optional, ids only, never secrets) come from the environment, set by the installer:
 *   PROBE_COMPOSIO_USER_ID, PROBE_COMPOSIO_GMAIL, PROBE_COMPOSIO_GOOGLECALENDAR,
 *   PROBE_COMPOSIO_GOOGLEDRIVE, PROBE_PINECONE_DOC_INDEX, PROBE_PINECONE_LEGACY_INDEX,
 *   PROBE_GITHUB_REPO (owner/name).
 */

function readEnv(): ProbeEnv {
  const accounts: Record<string, string> = {};
  for (const toolkit of ['gmail', 'googlecalendar', 'googledrive']) {
    const id = process.env[`PROBE_COMPOSIO_${toolkit.toUpperCase()}`];
    if (id) accounts[toolkit] = id;
  }
  return {
    composioUserId: process.env.PROBE_COMPOSIO_USER_ID,
    composioAccounts: accounts,
    pineconeDocIndex: process.env.PROBE_PINECONE_DOC_INDEX,
    pineconeLegacyIndex: process.env.PROBE_PINECONE_LEGACY_INDEX,
    githubRepo: process.env.PROBE_GITHUB_REPO,
  };
}

const ICON = { pass: '✅', fail: '❌', warn: '⚠️', skip: '⏭️' } as const;

async function main() {
  const started = new Date();
  let list: GatewayList | null = null;
  let listError = '';
  try {
    list = await listGateway();
  } catch (err) {
    listError = String(err);
  }
  const ctx: Ctx = {
    list,
    gw: list ? createGatewayClient(list) : null,
    env: readEnv(),
    found: new Map(),
  };
  // The gateway client also answers for Custom API stand-ins (e.g. "composio"), so ask it.
  const connected = { has: (provider: string) => ctx.gw?.has(provider) ?? false };

  const results: CheckResult[] = [];
  for (const check of CHECKS) {
    const t0 = Date.now();
    let outcome: { status?: CheckResult['status']; detail: string };
    if (check.provider && !connected.has(check.provider)) {
      outcome = { status: 'skip', detail: `${check.provider} not connected to this Sprite` };
    } else {
      try {
        outcome = await check.run(ctx);
      } catch (err) {
        outcome = { status: 'fail', detail: `threw: ${String(err).slice(0, 240)}` };
      }
    }
    const result: CheckResult = {
      id: check.id,
      area: check.area,
      title: check.title,
      status: outcome.status ?? 'pass',
      detail: outcome.detail,
      ms: Date.now() - t0,
    };
    results.push(result);
    process.stderr.write(`${ICON[result.status]} ${result.id} ${result.title}\n`);
  }

  const count = (s: CheckResult['status']) => results.filter((r) => r.status === s).length;
  const lines = [
    '---',
    'title: Day-1 probe results (run inside the agent Sprite)',
    `ran_at: ${started.toISOString()}`,
    '---',
    '',
    '# Day-1 probe results',
    '',
    `${count('pass')} pass · ${count('warn')} warn · ${count('fail')} fail · ${count('skip')} skip`,
    '',
    listError ? `Gateway list error: \`${listError}\`\n` : '',
    '| | Id | Area | Check | Result |',
    '|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${ICON[r.status]} | ${r.id} | ${r.area} | ${r.title} | ${r.detail.replace(/\|/g, '\\|')} |`,
    ),
    '',
    'Outside-in checks (CORS preflight, long-lived SSE through the proxy, client-IP header) run from',
    'the laptop against the public URL in S01.',
    '',
  ];
  process.stdout.write(lines.join('\n'));
}

main().catch((err) => {
  process.stderr.write(`probe crashed: ${String(err)}\n`);
  process.exit(1);
});
