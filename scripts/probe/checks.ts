import { JEV, MODEL, PINECONE } from '@rusuban/shared';
import { insideSprite, listCheckpoints, withLease } from '@rusuban/sprites';
import {
  type Check,
  type Ctx,
  errSnippet,
  jsonBody,
  type RawResponse,
  raw,
  sh,
  shape,
  statusLine,
  tryJson,
} from './lib.ts';

/**
 * Day-1 probe (PLAN §11). Read-only or harmless writes only: no email, call, PR or purchase.
 * Results record HTTP status and response *shape*, never the owner's data.
 */

const pass = (detail: string) => ({ status: 'pass' as const, detail });
const fail = (detail: string) => ({ status: 'fail' as const, detail });
const warn = (detail: string) => ({ status: 'warn' as const, detail });
const skip = (detail: string) => ({ status: 'skip' as const, detail });

const verdict = (r: RawResponse, extra = '') =>
  r.ok
    ? pass(`${statusLine(r)}${extra ? ` · ${extra}` : ''}`)
    : fail(`${statusLine(r)} · ${errSnippet(r.text)}`);

// ── Platform ────────────────────────────────────────────────────────────────

const platform: Check[] = [
  {
    id: 'P1',
    area: 'Sprite',
    title: 'Runtime: socket, CPU, Node, Claude Code, services',
    async run() {
      const inside = insideSprite();
      const [arch, node, claude, services] = await Promise.all([
        sh('uname', ['-m']),
        sh('node', ['--version']),
        sh('claude', ['--version']),
        sh('sprite-env', ['services', 'list']),
      ]);
      const detail = `inside=${inside} · arch=${arch} · node=${node} · claude=${claude} · services=${services.split('\n').length} line(s)`;
      return inside ? pass(detail) : fail(`${detail} (not inside a Sprite)`);
    },
  },
  {
    id: 'P2',
    area: 'Sprite',
    title: 'Tasks API lease (create → heartbeat → release)',
    async run() {
      if (!insideSprite()) return skip('not inside a Sprite (lease is a no-op here)');
      const notes: string[] = [];
      await withLease(
        'probe',
        async () => {
          await new Promise((r) => setTimeout(r, 500));
        },
        (m) => notes.push(m),
      );
      return notes.length ? warn(notes.join(' | ')) : pass('lease acquired and released');
    },
  },
  {
    id: 'P3',
    area: 'Sprite',
    title: 'Checkpoints list over the management socket',
    async run() {
      if (!insideSprite()) return skip('not inside a Sprite');
      const list = await listCheckpoints();
      return pass(`shape ${shape(list)}`);
    },
  },
  {
    id: 'P4',
    area: 'Gateway',
    title: 'GET /v1/gateway/list — connectors visible to this Sprite',
    async run(ctx) {
      if (!ctx.list) return fail('gateway list failed (see error above)');
      const providers = ctx.list.connections.map((c) => c.provider).sort();
      const available = (ctx.list.available ?? []).map((a) => a.provider).sort();
      const bases = ctx.list.connections
        .map((c) => `${c.provider}=${c.gateway_base_url.replace(/[A-Za-z0-9_-]{12,}/g, '<id>')}`)
        .join(' ');
      return pass(
        `connected: ${providers.join(', ') || 'none'} · available to set up: ${available.join(', ') || 'none'} · bases: ${bases}`,
      );
    },
  },
];

// ── Models ─────────────────────────────────────────────────────────────────

const models: Check[] = [
  {
    id: 'A1',
    area: 'Anthropic',
    title: 'GET /v1/models',
    provider: 'anthropic',
    async run(ctx) {
      const r = await raw(ctx, 'anthropic', '/v1/models', {
        headers: { 'anthropic-version': '2023-06-01' },
      });
      const body = tryJson(r.text) as { data?: { id: string }[] } | undefined;
      const ids = (body?.data ?? [])
        .map((m) => m.id)
        .slice(0, 8)
        .join(', ');
      return verdict(r, ids ? `models: ${ids}` : shape(body));
    },
  },
  {
    id: 'A2',
    area: 'Anthropic',
    title: 'POST /v1/messages (no auth header) — AI SDK path',
    provider: 'anthropic',
    async run(ctx) {
      const r = await raw(ctx, 'anthropic', '/v1/messages', {
        ...jsonBody({
          model: MODEL.byProvider.anthropic.fast,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'Say ok.' }],
        }),
        headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      });
      return verdict(r, `shape ${shape(tryJson(r.text), 1)}`);
    },
  },
  {
    id: 'A3',
    area: 'Anthropic',
    title:
      'POST /v1/messages?beta=true with placeholder x-api-key + anthropic-beta (Claude Code path)',
    provider: 'anthropic',
    async run(ctx) {
      const r = await raw(ctx, 'anthropic', '/v1/messages?beta=true', {
        ...jsonBody({
          model: MODEL.byProvider.anthropic.fast,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'Say ok.' }],
        }),
        headers: {
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
          'anthropic-beta': 'claude-code-20250219',
          'x-api-key': 'sprites',
        },
      });
      return r.ok
        ? pass(`${statusLine(r)} · placeholder key + beta header tolerated`)
        : fail(
            `${statusLine(r)} · ${errSnippet(r.text)} → use the header-stripping shim (PLAN §11.2)`,
          );
    },
  },
  {
    id: 'A4',
    area: 'Anthropic',
    title: 'Streaming /v1/messages: first byte and event count',
    provider: 'anthropic',
    async run(ctx) {
      if (!ctx.gw) return fail('no gateway');
      const started = Date.now();
      const res = await fetch(`${ctx.gw.baseUrl('anthropic')}/v1/messages`, {
        ...jsonBody({
          model: MODEL.byProvider.anthropic.fast,
          max_tokens: 40,
          stream: true,
          messages: [{ role: 'user', content: 'Count from 1 to 10.' }],
        }),
        headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok || !res.body) return fail(`HTTP ${res.status} · ${errSnippet(await res.text())}`);
      let firstMs = -1;
      let events = 0;
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        if (firstMs < 0) firstMs = Date.now() - started;
        events += (decoder.decode(chunk as Uint8Array).match(/^event:/gm) ?? []).length;
      }
      return pass(
        `first byte ${firstMs} ms · ${events} SSE events · total ${Date.now() - started} ms`,
      );
    },
  },
  {
    id: 'O1',
    area: 'Ollama',
    title: 'GET /v1/models',
    provider: 'ollama',
    async run(ctx) {
      const r = await raw(ctx, 'ollama', '/v1/models');
      const body = tryJson(r.text) as { data?: { id: string }[] } | undefined;
      const ids = (body?.data ?? []).map((m) => m.id);
      const hasDrafter = ids.includes(MODEL.byProvider.ollama.brain);
      return verdict(
        r,
        `${ids.length} models · ${MODEL.byProvider.ollama.brain} ${hasDrafter ? 'present' : 'NOT listed'}`,
      );
    },
  },
  {
    id: 'O2',
    area: 'Ollama',
    title: 'Chat completion with a tool, streamed',
    provider: 'ollama',
    async run(ctx) {
      const r = await raw(ctx, 'ollama', '/v1/chat/completions', {
        ...jsonBody({
          model: MODEL.byProvider.ollama.brain,
          stream: true,
          messages: [{ role: 'user', content: 'What is the weather in Lagos? Use the tool.' }],
          tools: [
            {
              type: 'function',
              function: {
                name: 'get_weather',
                description: 'Weather for a city',
                parameters: {
                  type: 'object',
                  properties: { city: { type: 'string' } },
                  required: ['city'],
                },
              },
            },
          ],
        }),
        timeoutMs: 60_000,
      });
      const toolCall = /"tool_calls"/.test(r.text);
      const chunks = (r.text.match(/^data:/gm) ?? []).length;
      return r.ok
        ? toolCall
          ? pass(`${statusLine(r)} · ${chunks} SSE chunks · tool call streamed`)
          : warn(`${statusLine(r)} · ${chunks} chunks but no tool call`)
        : fail(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
  {
    id: 'O3',
    area: 'Ollama',
    title: 'POST /v1/embeddings (memory fallback)',
    provider: 'ollama',
    async run(ctx) {
      const r = await raw(
        ctx,
        'ollama',
        '/v1/embeddings',
        jsonBody({ model: 'embeddinggemma', input: 'hello' }),
      );
      return r.ok
        ? verdict(r, shape(tryJson(r.text), 1))
        : warn(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
  {
    id: 'GM1',
    area: 'Gemini',
    title: 'List models, then one tiny generateContent',
    provider: 'gemini',
    async run(ctx) {
      const list = await raw(ctx, 'gemini', '/v1beta/models?pageSize=100');
      if (!list.ok) return fail(`models ${statusLine(list)} · ${errSnippet(list.text)}`);
      const models =
        (
          tryJson(list.text) as
            | { models?: { name: string; supportedGenerationMethods?: string[] }[] }
            | undefined
        )?.models ?? [];
      const usable = models.filter((m) =>
        m.supportedGenerationMethods?.includes('generateContent'),
      );
      const flash = usable.find((m) => /flash/.test(m.name)) ?? usable[0];
      if (!flash) return fail(`no generateContent model among ${models.length}`);
      const gen = await raw(
        ctx,
        'gemini',
        `/v1beta/${flash.name}:generateContent`,
        jsonBody({ contents: [{ role: 'user', parts: [{ text: 'Say ok.' }] }] }),
      );
      return gen.ok
        ? pass(`${models.length} models · ${flash.name} answered in ${gen.ms} ms`)
        : fail(`${flash.name} ${statusLine(gen)} · ${errSnippet(gen.text)}`);
    },
  },
  {
    id: 'OA1',
    area: 'OpenAI',
    title: 'List models, then Responses API (AI SDK default) + Chat Completions',
    provider: 'openai',
    async run(ctx) {
      const list = await raw(ctx, 'openai', '/v1/models');
      if (!list.ok) return fail(`models ${statusLine(list)} · ${errSnippet(list.text)}`);
      const ids = ((tryJson(list.text) as { data?: { id: string }[] } | undefined)?.data ?? []).map(
        (m) => m.id,
      );
      // gpt-5-mini is the model in the connector's own usage snippet; otherwise a plain text model
      // (the list also holds audio, realtime, image, tts and transcribe models).
      const textModel = (id: string) =>
        /^gpt-/.test(id) &&
        !/audio|realtime|transcribe|tts|image|search|instruct|codex|embedding|moderation/.test(id);
      const model = ids.includes('gpt-5-mini')
        ? 'gpt-5-mini'
        : (ids.find((id) => textModel(id) && /mini/.test(id)) ?? ids.find(textModel));
      if (!model) return fail(`no plain gpt text model among ${ids.length}`);
      const resp = await raw(
        ctx,
        'openai',
        '/v1/responses',
        jsonBody({ model, input: 'Say ok.', max_output_tokens: 256 }),
      );
      const chat = await raw(
        ctx,
        'openai',
        '/v1/chat/completions',
        jsonBody({
          model,
          messages: [{ role: 'user', content: 'Say ok.' }],
          max_completion_tokens: 256,
        }),
      );
      const detail = `${ids.length} models · ${model} · responses ${resp.status} · chat ${chat.status}`;
      if (resp.ok && chat.ok) return pass(detail);
      return fail(`${detail} · ${errSnippet(resp.ok ? chat.text : resp.text)}`);
    },
  },
  {
    id: 'J1',
    area: 'TypeSafe Jev',
    title: 'POST /v1/systemone with noul + choice + score',
    provider: 'typesafe',
    async run(ctx) {
      const r = await raw(
        ctx,
        'typesafe',
        '/v1/systemone',
        jsonBody({
          model: JEV.model,
          state: {
            email: {
              from: 'billing@example.com',
              subject: 'Your refund of $18',
              body: 'We owe you $18 for the cancelled ride.',
            },
          },
          questions: {
            needs_owner: { type: 'noul', instructions: 'Does `email` ask the owner to act?' },
            bucket: {
              type: 'choice',
              instructions: 'How should the owner handle `email`?',
              criteria: {
                needs_you: 'Owner must act',
                can_wait: 'Read later',
                ignore: 'Promo or automated',
              },
            },
            urgency: {
              type: 'score',
              instructions: 'How time-sensitive is `email`?',
              criteria: ['No deadline', 'This week', 'Within 24 hours'],
            },
          },
        }),
      );
      const body = tryJson(r.text) as { answers?: Record<string, unknown> } | undefined;
      return verdict(r, `answers ${shape(body?.answers, 1)}`);
    },
  },
];

// ── Composio (Gmail, Calendar, Drive) ─────────────────────────────────────────

const COMPOSIO_PREFIXES = ['', '/api/v3.1', '/api/v3'];

const composio: Check[] = [
  {
    id: 'C1',
    area: 'Composio',
    title: 'Tool discovery: which path prefix the gateway forwards',
    provider: 'composio',
    async run(ctx) {
      const out: string[] = [];
      for (const prefix of COMPOSIO_PREFIXES) {
        const r = await raw(
          ctx,
          'composio',
          `${prefix}/tools?toolkit_slug=gmail&limit=1&toolkit_versions=latest`,
        );
        out.push(`'${prefix || '/'}'→${r.status}`);
        if (r.ok && !ctx.found.has('composioPrefix')) ctx.found.set('composioPrefix', prefix);
      }
      const p = ctx.found.get('composioPrefix');
      return p !== undefined
        ? pass(`working prefix '${p || '(none)'}' · ${out.join(' ')}`)
        : fail(out.join(' '));
    },
  },
  ...(
    [
      [
        'C2',
        'gmail',
        'GMAIL_FETCH_EMAILS',
        { user_id: 'me', query: 'in:inbox', max_results: 1, ids_only: true },
      ],
      [
        'C3',
        'googlecalendar',
        'GOOGLECALENDAR_EVENTS_LIST',
        {
          calendarId: 'primary',
          maxResults: 1,
          fields: 'items(id,updated),nextPageToken,nextSyncToken',
        },
      ],
      ['C4', 'googledrive', 'GOOGLEDRIVE_FIND_FILE', { pageSize: 1 }],
    ] as const
  ).map(
    ([id, toolkit, slug, args]): Check => ({
      id,
      area: 'Composio',
      title: `Execute ${slug} (read-only)`,
      provider: 'composio',
      async run(ctx) {
        const prefix = ctx.found.get('composioPrefix');
        if (prefix === undefined) return skip('no working Composio prefix (C1)');
        const account = ctx.env.composioAccounts[toolkit];
        if (!account || !ctx.env.composioUserId)
          return skip(`no connected account id for ${toolkit} passed to the probe`);
        const r = await raw(
          ctx,
          'composio',
          `${prefix}/tools/execute/${slug}`,
          jsonBody({
            connected_account_id: account,
            user_id: ctx.env.composioUserId,
            version: 'latest',
            arguments: args,
          }),
        );
        return verdict(r, `envelope ${shape(tryJson(r.text), 2)}`);
      },
    }),
  ),
  {
    id: 'C5',
    area: 'Composio',
    title: 'Gmail query with after:<epoch seconds>',
    provider: 'composio',
    async run(ctx) {
      const prefix = ctx.found.get('composioPrefix');
      const account = ctx.env.composioAccounts.gmail;
      if (prefix === undefined || !account || !ctx.env.composioUserId)
        return skip('needs C1 + a Gmail account id');
      const since = Math.floor(Date.now() / 1000) - 3 * 86_400;
      const r = await raw(
        ctx,
        'composio',
        `${prefix}/tools/execute/GMAIL_FETCH_EMAILS`,
        jsonBody({
          connected_account_id: account,
          user_id: ctx.env.composioUserId,
          version: 'latest',
          arguments: {
            user_id: 'me',
            query: `in:inbox after:${since}`,
            max_results: 5,
            ids_only: true,
          },
        }),
      );
      const body = tryJson(r.text) as { successful?: boolean; error?: unknown } | undefined;
      return r.ok && body?.successful !== false
        ? pass(`${statusLine(r)} · accepted (inspect counts in S04)`)
        : fail(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
];

// ── Pinecone ────────────────────────────────────────────────────────────────

const pcHeaders = {
  'content-type': 'application/json',
  'X-Pinecone-Api-Version': PINECONE.apiVersion,
};

const pinecone: Check[] = [
  {
    id: 'PC1',
    area: 'Pinecone',
    title: 'GET /indexes (connection check)',
    provider: 'pinecone',
    async run(ctx) {
      const r = await raw(ctx, 'pinecone', '/indexes', { headers: pcHeaders });
      const body = tryJson(r.text) as { indexes?: { name: string }[] } | undefined;
      const names = (body?.indexes ?? []).map((i) => i.name);
      const ours = [ctx.env.pineconeDocIndex, ctx.env.pineconeLegacyIndex].filter(
        (n): n is string => Boolean(n),
      );
      const present = ours.map((n) => (names.includes(n) ? 'yes' : 'no')).join('/') || 'n/a';
      return verdict(r, `${names.length} index(es) · Rusuban indexes present: ${present}`);
    },
  },
  {
    id: 'PC2',
    area: 'Pinecone',
    title: 'Document index: upsert → search → delete namespace',
    provider: 'pinecone',
    async run(ctx) {
      const index = ctx.env.pineconeDocIndex;
      if (!index) return skip('no document index name passed');
      const ns = 'probe';
      const up = await raw(ctx, 'pinecone', `/indexes/${index}/namespaces/${ns}/documents/upsert`, {
        method: 'POST',
        headers: pcHeaders,
        body: JSON.stringify({
          documents: [{ _id: 'probe-1', text: 'The owner prefers morning meetings.' }],
        }),
      });
      if (!up.ok) return fail(`upsert ${statusLine(up)} · ${errSnippet(up.text)}`);
      await new Promise((r) => setTimeout(r, 4000));
      const se = await raw(ctx, 'pinecone', `/indexes/${index}/namespaces/${ns}/documents/search`, {
        method: 'POST',
        headers: pcHeaders,
        body: JSON.stringify({
          top_k: 1,
          score_by: [{ type: 'embed', fields: ['text'], query: 'meetings' }],
          include_fields: ['text'],
        }),
      });
      const del = await raw(ctx, 'pinecone', `/indexes/${index}/namespaces/${ns}`, {
        method: 'DELETE',
        headers: pcHeaders,
      });
      return se.ok && del.ok
        ? pass(
            `upsert ${up.status} · search ${se.status} ${shape(tryJson(se.text), 1)} · delete ${del.status}`,
          )
        : fail(
            `upsert ${up.status} · search ${se.status} ${errSnippet(se.text)} · delete ${del.status} ${errSnippet(del.text)}`,
          );
    },
  },
  {
    id: 'PC3',
    area: 'Pinecone',
    title: 'Legacy integrated index: records upsert (NDJSON) → search',
    provider: 'pinecone',
    async run(ctx) {
      const index = ctx.env.pineconeLegacyIndex;
      if (!index) return skip('no legacy index name passed');
      const ns = 'probe';
      const up = await raw(ctx, 'pinecone', `/indexes/${index}/records/namespaces/${ns}/upsert`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-ndjson',
          'X-Pinecone-Api-Version': PINECONE.apiVersion,
        },
        body: `${JSON.stringify({ _id: 'probe-1', chunk_text: 'The owner prefers morning meetings.' })}\n`,
      });
      if (!up.ok) return fail(`upsert ${statusLine(up)} · ${errSnippet(up.text)}`);
      await new Promise((r) => setTimeout(r, 4000));
      const se = await raw(ctx, 'pinecone', `/indexes/${index}/records/namespaces/${ns}/search`, {
        method: 'POST',
        headers: pcHeaders,
        body: JSON.stringify({
          query: { inputs: { text: 'meetings' }, top_k: 1 },
          fields: ['chunk_text'],
        }),
      });
      // "Forget a whole source" needs one of these two (namespace delete, or deleteAll in it).
      const del = await raw(ctx, 'pinecone', `/indexes/${index}/namespaces/${ns}`, {
        method: 'DELETE',
        headers: pcHeaders,
      });
      const delAll = await raw(ctx, 'pinecone', `/indexes/${index}/vectors/delete`, {
        method: 'POST',
        headers: pcHeaders,
        body: JSON.stringify({ deleteAll: true, namespace: ns }),
      });
      const detail = `upsert ${up.status} · search ${se.status} · DELETE namespace ${del.status} · vectors/delete deleteAll ${delAll.status}`;
      if (!se.ok) return fail(`search ${statusLine(se)} · ${errSnippet(se.text)}`);
      return del.ok || delAll.ok ? pass(detail) : warn(`${detail} → no way to forget a source`);
    },
  },
  {
    id: 'PC4',
    area: 'Pinecone',
    title: 'POST /embed (hosted embeddings)',
    provider: 'pinecone',
    async run(ctx) {
      const r = await raw(ctx, 'pinecone', '/embed', {
        method: 'POST',
        headers: pcHeaders,
        body: JSON.stringify({
          model: 'llama-text-embed-v2',
          parameters: { input_type: 'passage', truncate: 'END' },
          inputs: [{ text: 'hello' }],
        }),
      });
      return r.ok
        ? verdict(r, shape(tryJson(r.text), 1))
        : warn(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
];

// ── Box ─────────────────────────────────────────────────────────────────────

const box: Check[] = [
  {
    id: 'B1',
    area: 'Box',
    title: 'List root folder',
    provider: 'box',
    async run(ctx) {
      // Paths follow the connector's own usage snippet: API under /2.0, uploads under /upload.
      const r = await raw(ctx, 'box', '/2.0/folders/0/items?limit=5&fields=id,type,name');
      return verdict(r, shape(tryJson(r.text), 1));
    },
  },
  {
    id: 'B2',
    area: 'Box',
    title: 'Create (or reuse) the "Rusuban" folder',
    provider: 'box',
    async run(ctx) {
      const r = await raw(
        ctx,
        'box',
        '/2.0/folders',
        jsonBody({ name: 'Rusuban', parent: { id: '0' } }),
      );
      const body = tryJson(r.text) as
        | { id?: string; context_info?: { conflicts?: { id: string }[] | { id: string } } }
        | undefined;
      const conflict = body?.context_info?.conflicts;
      const id = body?.id ?? (Array.isArray(conflict) ? conflict[0]?.id : conflict?.id);
      if (id) ctx.found.set('boxFolder', id);
      return r.ok || r.status === 409
        ? pass(`${statusLine(r)} · folder id ${id ? 'known' : 'NOT found in 409 body'}`)
        : fail(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
  {
    id: 'B3',
    area: 'Box',
    title: 'Upload a small file: which path maps to upload.box.com',
    provider: 'box',
    async run(ctx) {
      const folder = ctx.found.get('boxFolder');
      if (!folder) return skip('no folder id from B2');
      // One fixed file name: the first run creates it, later runs upload a new version, so the
      // probe never piles files up (the connector forwards no deletes).
      const out: string[] = [];
      const upload = (path: string, attributes: object) => {
        const form = new FormData();
        form.append('attributes', JSON.stringify(attributes));
        form.append('file', new Blob([`rusuban probe ${new Date().toISOString()}`]), 'probe.txt');
        return raw(ctx, 'box', path, { method: 'POST', body: form });
      };
      for (const base of ['/upload', '/2.0', '']) {
        const r = await upload(`${base}/files/content`, {
          name: 'probe.txt',
          parent: { id: folder },
        });
        out.push(`${base || '/'}files/content→${r.status}`);
        let fileId: string | undefined;
        if (r.ok) {
          fileId = (tryJson(r.text) as { entries?: { id: string }[] } | undefined)?.entries?.[0]
            ?.id;
        } else if (r.status === 409) {
          const conflict = (
            tryJson(r.text) as
              | { context_info?: { conflicts?: { id: string } | { id: string }[] } }
              | undefined
          )?.context_info?.conflicts;
          const existingId = Array.isArray(conflict) ? conflict[0]?.id : conflict?.id;
          if (existingId) {
            const v = await upload(`${base}/files/${existingId}/content`, { name: 'probe.txt' });
            out.push(`new version→${v.status}`);
            if (v.ok) fileId = existingId;
          }
        }
        if (fileId) {
          ctx.found.set('boxFile', fileId);
          ctx.found.set('boxUploadPath', `${base}/files/content`);
          break;
        }
      }
      const p = ctx.found.get('boxUploadPath');
      return p ? pass(`upload works at ${p} · ${out.join(' ')}`) : fail(out.join(' '));
    },
  },
  {
    id: 'B4',
    area: 'Box',
    title: 'Download: redirect passed through or followed',
    provider: 'box',
    async run(ctx) {
      const file = ctx.found.get('boxFile');
      if (!file) return skip('no file id from B3');
      const r = await raw(ctx, 'box', `/2.0/files/${file}/content`, { redirect: 'manual' });
      const loc = r.headers.get('location');
      return r.status === 302 || r.status === 200
        ? pass(
            `${statusLine(r)}${loc ? ` · redirect to ${new URL(loc).host}` : ' · content returned directly'}`,
          )
        : fail(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
];

// ── GitHub ──────────────────────────────────────────────────────────────────

const github: Check[] = [
  {
    id: 'G1',
    area: 'GitHub',
    title: 'GET /user and recent repos',
    provider: 'github',
    async run(ctx) {
      const r = await raw(ctx, 'github', '/user', {
        headers: { accept: 'application/vnd.github+json' },
      });
      const user = tryJson(r.text) as { login?: string } | undefined;
      if (ctx.env.githubRepo === 'none') {
        // The owner chose no repo: G2/G3 skip.
      } else if (!ctx.env.githubRepo) {
        const repos = await raw(ctx, 'github', '/user/repos?per_page=1&sort=updated', {
          headers: { accept: 'application/vnd.github+json' },
        });
        const first = (tryJson(repos.text) as { full_name: string }[] | undefined)?.[0]?.full_name;
        if (first) ctx.found.set('githubRepo', first);
      } else ctx.found.set('githubRepo', ctx.env.githubRepo);
      return verdict(
        r,
        `login ${user?.login ? 'present' : 'missing'} · repo for G2/G3: ${ctx.found.has('githubRepo') ? 'known' : 'none'}`,
      );
    },
  },
  {
    id: 'G2',
    area: 'GitHub',
    title: 'Tarball download: redirect behaviour (repo fetch for the workshop)',
    provider: 'github',
    async run(ctx) {
      const repo = ctx.found.get('githubRepo');
      if (!repo) return skip('no repo');
      const r = await raw(ctx, 'github', `/repos/${repo}/tarball`, { redirect: 'manual' });
      const loc = r.headers.get('location');
      return r.status === 302 || r.status === 200
        ? pass(
            `${statusLine(r)}${loc ? ` · redirect to ${new URL(loc).host}` : ' · body returned'}`,
          )
        : fail(`${statusLine(r)} · ${errSnippet(r.text)} → fall back to trees + blobs`);
    },
  },
  {
    id: 'G3',
    area: 'GitHub',
    title: 'Git Data API read (default branch ref)',
    provider: 'github',
    async run(ctx) {
      const repo = ctx.found.get('githubRepo');
      if (!repo) return skip('no repo');
      const meta = await raw(ctx, 'github', `/repos/${repo}`, {
        headers: { accept: 'application/vnd.github+json' },
      });
      const branch =
        (tryJson(meta.text) as { default_branch?: string } | undefined)?.default_branch ?? 'main';
      const r = await raw(ctx, 'github', `/repos/${repo}/git/ref/heads/${branch}`, {
        headers: { accept: 'application/vnd.github+json' },
      });
      return verdict(
        r,
        `ref ${shape(tryJson(r.text), 1)} (writes are tested in S08 on a repo you pick)`,
      );
    },
  },
];

// ── Slack ───────────────────────────────────────────────────────────────────

const slack: Check[] = [
  {
    id: 'S1',
    area: 'Slack',
    title: 'auth.test',
    provider: 'slack',
    async run(ctx) {
      const r = await raw(ctx, 'slack', '/auth.test');
      const body = tryJson(r.text) as { ok?: boolean; error?: string } | undefined;
      return body?.ok
        ? pass(statusLine(r))
        : fail(`${statusLine(r)} · ${body?.error ?? errSnippet(r.text)}`);
    },
  },
  {
    id: 'S2',
    area: 'Slack',
    title: 'search.messages (mentions source)',
    provider: 'slack',
    async run(ctx) {
      const r = await raw(ctx, 'slack', '/search.messages?query=hello&count=1&sort=timestamp');
      const body = tryJson(r.text) as { ok?: boolean; error?: string } | undefined;
      return body?.ok
        ? pass(`${statusLine(r)} · ${shape(body, 1)}`)
        : fail(`${statusLine(r)} · ${body?.error ?? errSnippet(r.text)}`);
    },
  },
  {
    id: 'S3',
    area: 'Slack',
    title: 'DM listing (expected: missing_scope)',
    provider: 'slack',
    async run(ctx) {
      const r = await raw(ctx, 'slack', '/conversations.list?types=im&limit=1');
      const body = tryJson(r.text) as { ok?: boolean; error?: string } | undefined;
      return body?.ok
        ? pass(`${statusLine(r)} · DMs readable`)
        : warn(
            `${statusLine(r)} · ${body?.error ?? errSnippet(r.text)} (DMs stay out of the brief unless add_scopes works)`,
          );
    },
  },
];

// ── ElevenLabs ──────────────────────────────────────────────────────────────

const elevenlabs: Check[] = [
  {
    id: 'E1',
    area: 'ElevenLabs',
    title: 'List agents',
    provider: 'elevenlabs',
    async run(ctx) {
      const r = await raw(ctx, 'elevenlabs', '/v1/convai/agents?page_size=1');
      return verdict(r, shape(tryJson(r.text), 1));
    },
  },
  {
    id: 'E2',
    area: 'ElevenLabs',
    title: 'List phone numbers (is the Twilio number imported?)',
    provider: 'elevenlabs',
    async run(ctx) {
      const r = await raw(ctx, 'elevenlabs', '/v1/convai/phone-numbers');
      const body = tryJson(r.text);
      const count = Array.isArray(body) ? body.length : undefined;
      return r.ok
        ? count
          ? pass(
              `${statusLine(r)} · ${count} number(s) · item ${shape(Array.isArray(body) ? body[0] : body, 0)}`,
            )
          : warn(`${statusLine(r)} · no numbers imported yet`)
        : fail(`${statusLine(r)} · ${errSnippet(r.text)}`);
    },
  },
  {
    id: 'E3',
    area: 'ElevenLabs',
    title: 'Workspace settings (expected refused by the connector)',
    provider: 'elevenlabs',
    async run(ctx) {
      const r = await raw(ctx, 'elevenlabs', '/v1/convai/settings');
      return r.ok
        ? warn(`${statusLine(r)} · settings readable`)
        : pass(`${statusLine(r)} · refused as expected`);
    },
  },
];

// ── Web: Browserbase, Firecrawl, Exa; AgentMail ──────────────────────────────

const CDP_TIMEOUT_MS = 30_000;
const CDP_FRAME_WAIT_MS = 8_000;

/**
 * Drives a Browserbase session over raw CDP (Node's built-in WebSocket, straight to Browserbase,
 * not through the gateway) and proves the self-built live view: a screenshot, one screencast
 * frame and one input event. The signed connectUrl is a credential and is never printed.
 */
async function cdpLiveCheck(connectUrl: string): Promise<string> {
  const ws = new WebSocket(connectUrl);
  const pending = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  const listeners = new Set<(method: string, params: Record<string, unknown>) => void>();
  let nextId = 0;
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '{}') as {
      id?: number;
      result?: unknown;
      error?: { message: string };
      method?: string;
      params?: Record<string, unknown>;
    };
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p?.no(new Error(msg.error.message));
      else p?.ok(msg.result);
    } else if (msg.method) for (const l of listeners) l(msg.method, msg.params ?? {});
  });
  const send = <T>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((ok, no) => {
      const id = ++nextId;
      pending.set(id, { ok: ok as (v: unknown) => void, no });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const waitFor = (method: string, ms: number) =>
    new Promise<Record<string, unknown> | undefined>((ok) => {
      const timer = setTimeout(() => {
        listeners.delete(l);
        ok(undefined);
      }, ms);
      const l = (m: string, params: Record<string, unknown>) => {
        if (m !== method) return;
        clearTimeout(timer);
        listeners.delete(l);
        ok(params);
      };
      listeners.add(l);
    });

  const run = async (): Promise<string> => {
    await new Promise<void>((ok, no) => {
      ws.addEventListener('open', () => ok(), { once: true });
      ws.addEventListener('error', () => no(new Error('websocket error')), { once: true });
    });
    const { targetInfos } = await send<{ targetInfos: { targetId: string; type: string }[] }>(
      'Target.getTargets',
    );
    const targetId =
      targetInfos.find((t) => t.type === 'page')?.targetId ??
      (await send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    await send('Page.enable', {}, sessionId);
    const loaded = waitFor('Page.loadEventFired', CDP_FRAME_WAIT_MS);
    await send('Page.navigate', { url: 'https://example.com' }, sessionId);
    await loaded;
    const shot = await send<{ data: string }>(
      'Page.captureScreenshot',
      { format: 'jpeg', quality: 50 },
      sessionId,
    );
    const frameWait = waitFor('Page.screencastFrame', CDP_FRAME_WAIT_MS);
    await send(
      'Page.startScreencast',
      { format: 'jpeg', quality: 40, maxWidth: 800, everyNthFrame: 1 },
      sessionId,
    );
    const frame = await frameWait;
    if (frame) await send('Page.screencastFrameAck', { sessionId: frame.sessionId }, sessionId);
    await send('Page.stopScreencast', {}, sessionId);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 }, sessionId);
    const kb = (b64: unknown) =>
      typeof b64 === 'string' ? `${Math.round((b64.length * 0.75) / 1024)} KB` : '—';
    return `CDP attach ok · screenshot ${kb(shot.data)} · screencast frame ${frame ? kb(frame.data) : 'none in 8 s'} · input ok`;
  };

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new Error('CDP timed out')), CDP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    ws.close();
  }
}

const web: Check[] = [
  {
    id: 'BB1',
    area: 'Browserbase',
    title: 'Session create → CDP attach (screenshot, screencast, input) → release',
    provider: 'browserbase',
    async run(ctx) {
      const c = await raw(ctx, 'browserbase', '/v1/sessions', jsonBody({ timeout: 120 }));
      if (!c.ok) return fail(`create ${statusLine(c)} · ${errSnippet(c.text)}`);
      const s = tryJson(c.text) as { id?: string; connectUrl?: string } | undefined;
      if (!s?.id) return fail(`create returned ${shape(s, 1)}`);
      // The hosted live view URL (/debug) is not forwarded by the connector (probe 2026-11-25),
      // so the live view is built from CDP: screencast frames out, input events in.
      const d = await raw(ctx, 'browserbase', `/v1/sessions/${s.id}/debug`);
      let cdp: string;
      let cdpOk = false;
      if (s.connectUrl) {
        try {
          cdp = await cdpLiveCheck(s.connectUrl);
          cdpOk = true;
        } catch (err) {
          cdp = `CDP failed: ${String(err).slice(0, 160)}`;
        }
      } else cdp = 'no connectUrl';
      const rel = await raw(
        ctx,
        'browserbase',
        `/v1/sessions/${s.id}`,
        jsonBody({ status: 'REQUEST_RELEASE' }),
      );
      const parts = [
        `create ${c.status}`,
        cdp,
        `/debug ${d.status}${d.ok ? '' : ' (hosted live view refused)'}`,
        `release ${rel.status}`,
      ];
      return cdpOk ? pass(parts.join(' · ')) : fail(parts.join(' · '));
    },
  },
  {
    id: 'F1',
    area: 'Firecrawl',
    title: 'POST /v2/scrape example.com',
    provider: 'firecrawl',
    async run(ctx) {
      const r = await raw(
        ctx,
        'firecrawl',
        '/v2/scrape',
        jsonBody({ url: 'https://example.com', formats: ['markdown'] }),
      );
      return verdict(r, shape(tryJson(r.text), 1));
    },
  },
  {
    id: 'X1',
    area: 'Exa',
    title: 'POST /search',
    provider: 'exa',
    async run(ctx) {
      const r = await raw(
        ctx,
        'exa',
        '/search',
        jsonBody({ query: 'Fly.io Sprites', numResults: 1, type: 'auto' }),
      );
      return verdict(r, shape(tryJson(r.text), 1));
    },
  },
  {
    id: 'AM1',
    area: 'AgentMail',
    title: 'List inboxes',
    provider: 'agentmail',
    async run(ctx) {
      const r = await raw(ctx, 'agentmail', '/v0/inboxes');
      return verdict(r, shape(tryJson(r.text), 1));
    },
  },
];

export const CHECKS: Check[] = [
  ...platform,
  ...models,
  ...composio,
  ...pinecone,
  ...box,
  ...github,
  ...slack,
  ...elevenlabs,
  ...web,
];

export type { Ctx };
