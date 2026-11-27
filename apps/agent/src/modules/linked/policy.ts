import type { AppTool } from '../../integrations/composio-apps.ts';

/**
 * What may be connected, and what a tool does. Rusuban keeps a few things to itself: no second
 * brain (memory, vector stores, AI-agent platforms), nothing that moves money or signs
 * (payments, wallets, chains, banking: money back runs through Rusuban's own cases and shopping
 * stops at checkout), nothing that is a general executor (shells, browsers, code runners, cloud
 * consoles, automation hubs), and no second web search (Rusuban searches and reads the web through
 * its own connectors). Everything else in the catalogue a person can connect.
 */

const DENIED_CATEGORIES = new Set([
  'ai agents',
  'ai',
  'llm',
  'model context protocol',
  'memory',
  'vector database',
  'vector databases',
  'payments',
  'payment processing',
  'crypto',
  'cryptocurrency',
  'blockchain',
  'web3',
  'trading',
  'banking',
  'cloud infrastructure',
  'devops',
  'automation platforms',
]);

const DENIED_SLUGS =
  /^(?:composio|composio_search|perplexity\w*|serpapi|tavily|firecrawl|exa|apify|browser_use|mem0|zep|pinecone|weaviate|qdrant|chroma|supermemory|langchain|crewai|autogen|openai|anthropic|gemini|perplexity|replicate|huggingface|stripe|paypal|plaid|coinbase|binance|kraken|metamask|wallet|solana|ethereum|alchemy|infura|shelltool|shell|sqltool|filetool|codeinterpreter|code_interpreter|e2b|daytona|browserbase|browser_tool|browserless|playwright|puppeteer|ssh|docker|kubernetes|aws|gcp|azure|zapier|make|n8n|ifttt|notion_mcp|.*_mcp)(?:_|$)/;

export function isPermitted(app: { slug: string; categories: readonly string[] }): boolean {
  if (DENIED_SLUGS.test(app.slug)) return false;
  return !app.categories.some((c) => DENIED_CATEGORIES.has(c.trim().toLowerCase()));
}

export type ToolEffect = 'read' | 'write' | 'destructive';

/** Verbs Composio puts first in a read tool's action. Anything else is a write. */
const READ_VERBS =
  /^(?:GET|LIST|FETCH|SEARCH|FIND|READ|QUERY|RETRIEVE|LOOKUP|LOOK_UP|DESCRIBE|CHECK|COUNT|DOWNLOAD|EXPORT|VIEW|SHOW|PREVIEW|BATCH_GET|GET_ALL|RESOLVE)(?:_|$)/;
const WRITE_HINTS = ['createHint', 'updateHint', 'destructiveHint'];

/** The action part of a slug: OUTLOOK_LIST_MESSAGES → LIST_MESSAGES. */
export function actionOf(toolkit: string, tool: string): string {
  const prefix = `${toolkit.toUpperCase()}_`;
  return tool.startsWith(prefix) ? tool.slice(prefix.length) : tool.replace(/^[A-Z0-9]+_/, '');
}

/**
 * Tools that run whatever they are handed (a GraphQL document, a raw API request, SQL, a script):
 * their name can't say what they do, so they always ask and never count as reads.
 */
const GENERIC =
  /(?:^|_)(?:GRAPHQL|MUTATION|MUTATIONS|RAW|PROXY|EXECUTE|EXEC|RUN|SQL|QUERY_DATABASE|API_CALL|HTTP|REQUEST|SCRIPT|CODE|COMMAND|BATCH)(?:_|$)/;

/**
 * A tool reads only when its name says so AND Composio's hints say read-only: both must agree,
 * and a tool without hints asks (one tap) rather than risk a write passing as a read. Deletes,
 * destructive hints and generic executors are their own class: they always ask.
 */
export function toolEffect(
  toolkit: string,
  tool: Pick<AppTool, 'slug' | 'tags' | 'scopes'>,
): ToolEffect {
  const action = actionOf(toolkit, tool.slug);
  if (
    tool.tags.includes('destructiveHint') ||
    GENERIC.test(action) ||
    /(?:^|_)(?:DELETE|REMOVE|TRASH|ARCHIVE|PURGE|DESTROY|CLEAR|EMPTY|REVOKE|CANCEL)(?:_|$)/.test(
      action,
    )
  )
    return 'destructive';
  const hintsRead =
    tool.tags.includes('readOnlyHint') && !tool.tags.some((t) => WRITE_HINTS.includes(t));
  return READ_VERBS.test(action) && hintsRead ? 'read' : 'write';
}

/** Arguments that turn an update into a delete: archived/deleted/trashed true, status "deleted"… */
const DESTROY_WORDS = /archiv|delet|trash|remov|purge|destroy|cancel/i;
export function destroysByArguments(args: Record<string, unknown>, depth = 0): boolean {
  if (depth > 4) return false;
  for (const [k, v] of Object.entries(args)) {
    if (
      DESTROY_WORDS.test(k) &&
      v !== false &&
      v !== null &&
      v !== undefined &&
      v !== 0 &&
      v !== ''
    )
      return true;
    if (
      typeof v === 'string' &&
      /^(?:archived|deleted|trashed|removed|cancel(?:l)?ed|in_trash)$/i.test(v.trim())
    )
      return true;
    if (v && typeof v === 'object' && destroysByArguments(v as Record<string, unknown>, depth + 1))
      return true;
  }
  return false;
}

/** Why an app action must always ask, whatever the owner's rules say (null = rules may decide). */
export function appFloor(toolkit: string, tool: string, effect: ToolEffect): string | null {
  const action = actionOf(toolkit, tool);
  if (effect === 'destructive') return 'It deletes or removes something in the app.';
  if (
    /(?:^|_)(?:PAY|CHARGE|REFUND|TRANSFER|PURCHASE|ORDER|BUY|CHECKOUT|INVOICE|PAYOUT)(?:_|$)/.test(
      action,
    )
  )
    return 'It involves money.';
  if (
    /(?:^|_)(?:SEND|REPLY|FORWARD|POST|MESSAGE|INVITE|SHARE|PUBLISH|TWEET|COMMENT|EMAIL|DM|NOTIFY|MENTION)(?:_|$)/.test(
      action,
    )
  )
    return 'It sends something to other people.';
  if (
    /(?:^|_)(?:PERMISSIONS?|ACCESS|ROLES?|MEMBERS?|COLLABORATORS?|ADMINS?|SETTINGS?|SHARING)(?:_|$)/.test(
      action,
    )
  )
    return 'It changes who can see or do things.';
  return null;
}

/** Human words for a slug: NOTION_CREATE_NOTION_PAGE → "Create notion page". */
export function labelForTool(toolkit: string, tool: string): string {
  const words = actionOf(toolkit, tool).toLowerCase().split('_').filter(Boolean);
  const first = words[0] ?? tool.toLowerCase();
  return [first.charAt(0).toUpperCase() + first.slice(1), ...words.slice(1)].join(' ');
}
