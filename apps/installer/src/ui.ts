import { createInterface } from 'node:readline/promises';

const isTTY = process.stdout.isTTY;
const paint = (code: number) => (s: string) => (isTTY ? `\u001b[${code}m${s}\u001b[0m` : s);
export const bold = paint(1);
export const dim = paint(2);
export const green = paint(32);
export const yellow = paint(33);
export const red = paint(31);
export const blue = paint(34);

export function step(n: number, total: number, title: string): void {
  console.log(`\n${blue(`[${n}/${total}]`)} ${bold(title)}`);
}

export const ok = (msg: string) => console.log(`  ${green('✓')} ${msg}`);
export const info = (msg: string) => console.log(`  ${dim('·')} ${msg}`);
export const warn = (msg: string) => console.log(`  ${yellow('!')} ${msg}`);
let failures = 0;
export const fail = (msg: string) => {
  failures++;
  console.log(`  ${red('✗')} ${msg}`);
};
/** How many ✗ lines this run printed, so the closing line never says "Done" over a failure. */
export const failureCount = () => failures;

/**
 * Piped (non-terminal) input: one shared line reader for every prompt, so buffered lines are
 * never lost between prompts; end of input answers '' (skip) instead of hanging.
 */
let pipedLines: AsyncIterator<string> | undefined;
async function nextPipedLine(): Promise<string> {
  pipedLines ??= createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const next = await pipedLines.next();
  return next.done ? '' : next.value.trim();
}

export async function ask(question: string, fallback = ''): Promise<string> {
  const prompt = `  ${question}${fallback ? dim(` [${fallback}]`) : ''} `;
  if (!process.stdin.isTTY) {
    process.stdout.write(prompt);
    const line = await nextPipedLine();
    process.stdout.write('\n');
    return line || fallback;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(prompt)).trim();
    return answer || fallback;
  } finally {
    rl.close();
  }
}

export async function confirm(question: string, defaultYes = true): Promise<boolean> {
  const answer = (await ask(`${question} ${dim(defaultYes ? '(Y/n)' : '(y/N)')}`)).toLowerCase();
  if (!answer) return defaultYes;
  return answer.startsWith('y');
}

const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const ESC = '\u001b';
const BACKSPACE = new Set(['\u007f', '\b']);
const PRINTABLE_FROM = 0x20;

/**
 * Reads a secret without echoing it. Pasting works (a trailing newline ends the input);
 * arrow keys and other control characters are ignored; Ctrl+D submits; Ctrl+C exits.
 */
export function askHidden(question: string): Promise<string> {
  process.stdout.write(`  ${question} ${dim('(hidden, Enter to skip)')} `);
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    return nextPipedLine().then((line) => {
      process.stdout.write('\n');
      return line;
    });
  }
  return new Promise((resolve) => {
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write(value ? `${dim('•'.repeat(8))}\n` : '\n');
      resolve(value.trim());
    };
    const onData = (chunk: string) => {
      // Escape sequences (arrow keys, function keys) arrive as one chunk starting with ESC.
      if (chunk.startsWith(ESC)) return;
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === CTRL_D) return finish();
        if (ch === CTRL_C) {
          stdin.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (BACKSPACE.has(ch)) {
          value = value.slice(0, -1);
          continue;
        }
        if ((ch.codePointAt(0) ?? 0) < PRINTABLE_FROM) continue;
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
