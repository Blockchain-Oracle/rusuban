import * as Linking from 'expo-linking';
import { type Href, router } from 'expo-router';
import { Fragment, type ReactNode, useMemo } from 'react';
import { Platform, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';

/**
 * The agent's answers in chat, with the Markdown it writes (bold, lists, headings, code, links)
 * drawn as native text. It never produces HTML, so nothing in a model's answer or in quoted mail
 * can inject markup; links open only for http(s) and always show their site.
 */

type Inline =
  | { t: 'text' | 'b' | 'i' | 'code'; s: string }
  | { t: 'link' | 'url'; s: string; href: string };

// Every span is bounded, so text with thousands of unmatched `[` or `*` stays linear to scan.
const INLINE =
  /(\*\*[^*\n]{1,300}\*\*|__[^_\n]{1,300}__|`[^`\n]{1,300}`|\[[^\][\n]{1,200}\]\((https?:\/\/[^\s)]{1,500}|\/paper\/[\w-]{1,60}(?:\?page=\d{1,4})?)\)|(?<![\w/])https?:\/\/[^\s<>"'`]{2,500}|\*[^*\n]{1,300}\*|_[^_\n]{1,300}_)/g;

/**
 * A bare link without the sentence's punctuation after it. A closing bracket stays when the link
 * opened one itself (en.wikipedia.org/wiki/Rust_(programming_language)).
 */
function trimLink(tok: string): string {
  let href = tok;
  while (/[.,;:!?)\]'"]$/.test(href)) {
    const c = href.slice(-1);
    const opens = (href.match(c === ']' ? /\[/g : /\(/g) ?? []).length;
    const closes = (href.match(c === ']' ? /\]/g : /\)/g) ?? []).length;
    if ((c === ')' || c === ']') && closes <= opens) break;
    href = href.slice(0, -1);
  }
  return href;
}

/** The only in-app links an answer may hold: a paper at a page (a citation). */
const PAPER_LINK = /^\/paper\/[\w-]{1,60}(\?page=\d{1,4})?$/;

/** Past this many characters an answer renders as plain text (no answer is this long by design). */
const MAX_CHARS = 20_000;

function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of src.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ t: 'text', s: src.slice(last, at) });
    const tok = m[0];
    if (tok.startsWith('**') || tok.startsWith('__')) out.push({ t: 'b', s: tok.slice(2, -2) });
    else if (tok.startsWith('`')) out.push({ t: 'code', s: tok.slice(1, -1) });
    else if (tok.startsWith('['))
      out.push({ t: 'link', s: tok.slice(1, tok.indexOf('](')), href: m[2] ?? '' });
    else if (tok.startsWith('http')) {
      // A bare address in the answer: a link to itself, minus the sentence's punctuation.
      const href = trimLink(tok);
      out.push({ t: 'url', s: href, href });
      if (href.length < tok.length) out.push({ t: 'text', s: tok.slice(href.length) });
    } else out.push({ t: 'i', s: tok.slice(1, -1) });
    last = at + tok.length;
  }
  if (last < src.length) out.push({ t: 'text', s: src.slice(last) });
  return out;
}

function host(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function Spans({ src, className }: { src: string; className?: string }) {
  return (
    <Text selectable className={cn('text-[15px] leading-6 text-ink', className)}>
      {parseInline(src).map((p, i) => {
        const key = `${i}-${p.t}`;
        if (p.t === 'b')
          return (
            <Text key={key} className="font-sans-semibold">
              {p.s}
            </Text>
          );
        if (p.t === 'i')
          return (
            <Text key={key} className="italic">
              {p.s}
            </Text>
          );
        if (p.t === 'code') {
          return (
            <Text key={key} className="rounded bg-tab-card px-1 font-mono text-[13px]">
              {p.s}
            </Text>
          );
        }
        if (p.t === 'url')
          return (
            <Text
              key={key}
              className="text-primary underline"
              onPress={() => void Linking.openURL(p.href)}
            >
              {p.s}
            </Text>
          );
        if (p.t === 'link' && PAPER_LINK.test(p.href)) {
          // A citation: opens the paper in the reader at that page, inside the app.
          return (
            <Text
              key={key}
              className="text-primary underline"
              onPress={() => router.push(p.href as Href)}
            >
              {p.s}
            </Text>
          );
        }
        if (p.t === 'link') {
          // The real destination is always shown, whatever the label says.
          const site = host(p.href);
          return (
            <Text
              key={key}
              className="text-primary underline"
              onPress={() => void Linking.openURL(p.href)}
            >
              {p.s}
              {site ? ` (${site})` : ''}
            </Text>
          );
        }
        return <Fragment key={key}>{p.s}</Fragment>;
      })}
    </Text>
  );
}

type Block =
  | { t: 'p'; s: string }
  | { t: 'h'; s: string }
  | { t: 'ul' | 'ol'; items: string[] }
  | { t: 'code'; s: string };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', s: para.join(' ').trim() });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.trim().startsWith('```')) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !(lines[i] ?? '').trim().startsWith('```'); i++)
        body.push(lines[i] ?? '');
      blocks.push({ t: 'code', s: body.join('\n') });
      continue;
    }
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ t: 'h', s: h[1] ?? '' });
    } else if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      const text = (ul ?? ol)?.[1] ?? '';
      const prev = blocks[blocks.length - 1];
      if (prev && prev.t === kind) prev.items.push(text);
      else blocks.push({ t: kind, items: [text] });
    } else if (/^\s{2,}\S/.test(line) && blocks[blocks.length - 1]?.t.match(/ul|ol/)) {
      // A wrapped list line belongs to the item above it.
      const prev = blocks[blocks.length - 1] as { items: string[] };
      prev.items[prev.items.length - 1] += `\n${line.trim()}`;
    } else if (!line.trim()) {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return blocks.filter((b) => b.t !== 'p' || b.s);
}

export function Markdown({ children }: { children: string }): ReactNode {
  // Parsed once per text: streaming re-renders the same answer many times.
  const blocks = useMemo((): Block[] => {
    const parsed = parseBlocks(children.slice(0, MAX_CHARS));
    const rest = children.slice(MAX_CHARS);
    return rest ? [...parsed, { t: 'code', s: rest }] : parsed;
  }, [children]);
  return (
    <View className="gap-2.5">
      {blocks.map((b, i) => {
        const key = `${i}-${b.t}`;
        if (b.t === 'h')
          return <Spans key={key} src={b.s} className="font-sans-semibold text-[16px]" />;
        if (b.t === 'code') {
          return (
            <View key={key} className="rounded-tile bg-tab-card px-3 py-2.5">
              <Text selectable className="font-mono text-[13px] leading-5 text-ink">
                {b.s}
              </Text>
            </View>
          );
        }
        if ('items' in b) {
          return (
            <View key={key} className="gap-1.5">
              {b.items.map((item, n) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: list lines have no id, and a sent answer never reorders.
                <View key={`${key}-${n}`} className="flex-row gap-2">
                  <Text
                    className={cn(
                      'text-[15px] leading-6 text-muted',
                      Platform.OS === 'web' && 'select-none',
                    )}
                  >
                    {b.t === 'ol' ? `${n + 1}.` : '•'}
                  </Text>
                  <View className="flex-1">
                    <Spans src={item} />
                  </View>
                </View>
              ))}
            </View>
          );
        }
        return <Spans key={key} src={b.s} />;
      })}
    </View>
  );
}
