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
 * A tool reads only when its name says so AND Composio's hints agree (or it has none): both
 * must say "read", because asking about a read costs one tap and not asking about a write
 * costs an email sent or a page overwritten. Destructive hints and delete verbs are their own
 * class: they always ask.
 */
export function toolEffect(
  toolkit: string,
  tool: Pick<AppTool, 'slug' | 'tags' | 'scopes'>,
): ToolEffect {
  const action = actionOf(toolkit, tool.slug);
  if (
    tool.tags.includes('destructiveHint') ||
    /(?:^|_)(?:DELETE|REMOVE|TRASH|ARCHIVE|PURGE|DESTROY|CLEAR|EMPTY|REVOKE|CANCEL)(?:_|$)/.test(
      action,
    )
  )
    return 'destructive';
  const hinted = tool.tags.some((t) => t === 'readOnlyHint' || WRITE_HINTS.includes(t));
  const hintsRead =
    tool.tags.includes('readOnlyHint') && !tool.tags.some((t) => WRITE_HINTS.includes(t));
  const scopesRead =
    tool.scopes.length > 0 &&
    tool.scopes.every((s) => /readonly|\.read$|:read$|read_only/i.test(s));
  const nameRead = READ_VERBS.test(action);
  if (nameRead && (hintsRead || !hinted)) return 'read';
  if (!hinted && scopesRead) return 'read';
  return 'write';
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
