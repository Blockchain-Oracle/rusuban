import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkedActionKind } from '../src/approvals/kinds-linked.ts';
import { recordsIn, thingOf } from '../src/modules/linked/feed.ts';
import {
  appFloor,
  destroysByArguments,
  isPermitted,
  labelForTool,
  toolEffect,
} from '../src/modules/linked/policy.ts';

const t = (slug: string, tags: string[] = [], scopes: string[] = []) => ({ slug, tags, scopes });

test('a tool reads only when its name and its hints both say so', () => {
  assert.equal(toolEffect('outlook', t('OUTLOOK_LIST_MESSAGES', ['readOnlyHint'])), 'read');
  assert.equal(toolEffect('notion', t('NOTION_SEARCH_NOTION_PAGE', ['readOnlyHint'])), 'read');
  // A "read" hint on a name that writes is not trusted.
  assert.equal(toolEffect('outlook', t('OUTLOOK_SEND_EMAIL', ['readOnlyHint'])), 'write');
  // A read-sounding name with a write hint writes.
  assert.equal(toolEffect('trello', t('TRELLO_GET_AND_UPDATE', ['updateHint'])), 'write');
  assert.equal(toolEffect('notion', t('NOTION_CREATE_NOTION_PAGE', ['createHint'])), 'write');
  // No hints at all: it asks (fails closed), whatever the name or scopes say.
  assert.equal(toolEffect('linear', t('LINEAR_LIST_LINEAR_ISSUES')), 'write');
  assert.equal(toolEffect('x', t('X_SYNC_STUFF', [], ['files.read'])), 'write');
  assert.equal(toolEffect('linear', t('LINEAR_LIST_LINEAR_ISSUES', ['readOnlyHint'])), 'read');
});

test('tools that run whatever they are handed always ask, even with a read hint', () => {
  assert.equal(
    toolEffect('monday', t('MONDAY_GET_MUTATION_COMPLEXITY', ['readOnlyHint'])),
    'destructive',
  );
  assert.equal(
    toolEffect('linear', t('LINEAR_RUN_GRAPHQL_QUERY', ['readOnlyHint'])),
    'destructive',
  );
  assert.equal(toolEffect('x', t('X_PROXY_REQUEST')), 'destructive');
  assert.equal(toolEffect('supabase', t('SUPABASE_EXECUTE_SQL', ['readOnlyHint'])), 'destructive');
});

test('an update that archives or trashes counts as a delete', () => {
  assert.equal(destroysByArguments({ page_id: 'p', archived: true }), true);
  assert.equal(destroysByArguments({ page_id: 'p', archived: false }), false);
  assert.equal(destroysByArguments({ properties: { status: 'Cancelled' } }), true);
  assert.equal(destroysByArguments({ title: 'Archive plan for Q1' }), false);
  assert.equal(destroysByArguments({ in_trash: true }), true);
});

test('deletes are destructive whatever the hints say', () => {
  assert.equal(
    toolEffect('notion', t('NOTION_ARCHIVE_NOTION_PAGE', ['updateHint'])),
    'destructive',
  );
  assert.equal(toolEffect('todoist', t('TODOIST_DELETE_TASK')), 'destructive');
  assert.equal(toolEffect('x', t('X_DO_THING', ['destructiveHint'])), 'destructive');
});

test('sends, money, sharing and deletes always ask; plain creates may follow rules', () => {
  assert.match(appFloor('outlook', 'OUTLOOK_SEND_EMAIL', 'write') ?? '', /sends/);
  assert.match(appFloor('notion', 'NOTION_ARCHIVE_NOTION_PAGE', 'destructive') ?? '', /deletes/);
  assert.match(appFloor('shop', 'SHOP_CREATE_ORDER', 'write') ?? '', /money/);
  assert.match(appFloor('notion', 'NOTION_UPDATE_PAGE_PERMISSIONS', 'write') ?? '', /who can see/);
  assert.equal(appFloor('notion', 'NOTION_CREATE_NOTION_PAGE', 'write'), null);
  assert.equal(appFloor('todoist', 'TODOIST_CREATE_TASK', 'write'), null);
});

test('second brains, money movers and general executors are not offered', () => {
  assert.equal(isPermitted({ slug: 'notion', categories: ['productivity'] }), true);
  assert.equal(isPermitted({ slug: 'outlook', categories: ['email'] }), true);
  assert.equal(isPermitted({ slug: 'stripe', categories: [] }), false);
  assert.equal(isPermitted({ slug: 'notion_mcp', categories: [] }), false);
  assert.equal(isPermitted({ slug: 'composio', categories: ['ai agents'] }), false);
  assert.equal(isPermitted({ slug: 'anything', categories: ['Crypto'] }), false);
});

test('labels read as words', () => {
  assert.equal(labelForTool('notion', 'NOTION_CREATE_NOTION_PAGE'), 'Create notion page');
  assert.equal(labelForTool('outlook', 'OUTLOOK_SEND_EMAIL'), 'Send email');
});

test('items come out of any app’s answer (Outlook, Notion, Linear shapes)', () => {
  const outlook = {
    value: [
      {
        id: 'AAMk1',
        subject: 'Invoice 4471 overdue',
        bodyPreview: 'Please pay by Friday',
        receivedDateTime: '2026-11-27T09:00:00Z',
        webLink: 'https://outlook.office.com/mail/1',
        from: { emailAddress: { name: 'Acme Billing', address: 'Billing@Acme.com' } },
      },
    ],
  };
  const [o] = recordsIn(outlook).map(thingOf);
  assert.equal(o?.id, 'AAMk1');
  assert.equal(o?.title, 'Invoice 4471 overdue');
  assert.equal(o?.sender, 'Acme Billing');
  assert.equal(o?.senderAddress, 'billing@acme.com');
  assert.equal(o?.url, 'https://outlook.office.com/mail/1');
  assert.equal(o?.at, Date.parse('2026-11-27T09:00:00Z'));

  const notion = {
    response_data: {
      results: [
        {
          id: 'p1',
          url: 'https://notion.so/p1',
          last_edited_time: '2026-11-26T10:00:00Z',
          properties: { Name: { type: 'title', title: [{ plain_text: 'Launch plan' }] } },
          created_by: { id: 'u1' },
        },
      ],
    },
  };
  const [n] = recordsIn(notion).map(thingOf);
  assert.equal(n?.title, 'Launch plan');
  assert.equal(n?.url, 'https://notion.so/p1');

  // The largest list wins over a small one beside it.
  const linear = {
    teams: [{ id: 't' }],
    issues: {
      nodes: [
        { id: 'i1', title: 'A' },
        { id: 'i2', title: 'B' },
      ],
    },
  };
  assert.deepEqual(
    recordsIn(linear).map((r) => r.id),
    ['i1', 'i2'],
  );
  // Nothing with an id is not an item.
  assert.equal(thingOf({ title: 'no id' }), null);
});

test('an app action card says what it does, where, and every argument', () => {
  const a = {
    app: 'notion',
    appName: 'Notion',
    logo: null,
    tool: 'NOTION_CREATE_NOTION_PAGE',
    label: 'Create notion page',
    effect: 'write' as const,
    arguments: { parent_id: 'abc', title: 'Trip packing list' },
    why: 'You asked for a packing list page',
  };
  assert.equal(linkedActionKind.titleOf?.(a), 'create notion page in Notion');
  assert.equal(linkedActionKind.target(a), 'notion:NOTION_CREATE_NOTION_PAGE');
  const fields = linkedActionKind.fields(a).map((f) => `${f.label}=${f.value}`);
  assert.deepEqual(fields, [
    'App=Notion',
    'Action=Create notion page',
    'Parent id=abc',
    'Title=Trip packing list',
    'Why=You asked for a packing list page',
  ]);
  // The model can't widen what the card is for: effect is a closed set.
  assert.throws(() => linkedActionKind.schema.parse({ ...a, effect: 'read' }));
});

test('sign-in kinds read the same from the catalogue list and the single-app route', async () => {
  const { entryOf } = await import('../src/integrations/composio-apps.ts');
  // List route: auth_schemes.
  assert.equal(
    entryOf({ slug: 'hackernews', name: 'Hacker News', auth_schemes: ['NO_AUTH'], no_auth: true })
      ?.auth,
    'none',
  );
  // Detail route: auth_config_details (shapes read live on 27 Nov 2026).
  assert.equal(
    entryOf({
      slug: 'hackernews',
      name: 'Hacker News',
      composio_managed_auth_schemes: [],
      auth_config_details: [{ mode: 'NO_AUTH', name: 'HackerNews' }],
    })?.auth,
    'none',
  );
  assert.equal(
    entryOf({
      slug: 'notion',
      name: 'Notion',
      composio_managed_auth_schemes: ['OAUTH2'],
      auth_config_details: [{ mode: 'OAUTH2' }, { mode: 'API_KEY' }],
    })?.auth,
    'oauth',
  );
  assert.equal(
    entryOf({
      slug: 'perplexityai',
      name: 'Perplexity',
      composio_managed_auth_schemes: [],
      auth_config_details: [{ mode: 'API_KEY' }],
    })?.auth,
    'api_key',
  );
  assert.equal(
    entryOf({
      slug: 'twitter',
      name: 'Twitter',
      composio_managed_auth_schemes: [],
      auth_config_details: [{ mode: 'OAUTH2' }],
    })?.auth,
    'own_app',
  );
});
