import { useEffect, useMemo, useState } from 'react';
import { Text } from '@/components/ui/text';

/**
 * Text that writes itself in, a word at a time, the first time a new note is seen: it reads as
 * the agent talking rather than a wall arriving at once. The rest of the text is already laid out
 * (invisible), so the bubble never grows or jumps while it types.
 */
export function useTypewriter(text: string, active: boolean, paused = false) {
  // Words with the spaces after them, so joining a prefix keeps the original spacing.
  const parts = useMemo(() => text.match(/\S+\s*/g) ?? [text], [text]);
  const [n, setN] = useState(active ? 0 : parts.length);
  useEffect(() => {
    if (!active || paused || n >= parts.length) return;
    // About a second and a half whatever the length, never slower than a brisk reader.
    const step = Math.max(14, Math.min(55, 1500 / parts.length));
    const t = setTimeout(() => setN((x) => Math.min(parts.length, x + 1)), step);
    return () => clearTimeout(t);
  }, [active, paused, n, parts.length]);
  const done = n >= parts.length;
  return {
    shown: done ? text : parts.slice(0, n).join(''),
    rest: done ? '' : parts.slice(n).join(''),
    done,
  };
}

export function TypedText({
  text,
  active,
  paused,
  className,
}: {
  text: string;
  active: boolean;
  paused?: boolean;
  className?: string;
}) {
  const t = useTypewriter(text, active, paused);
  return (
    <Text selectable className={className} accessibilityLabel={text}>
      {t.shown}
      {t.rest ? <Text style={{ opacity: 0 }}>{t.rest}</Text> : null}
    </Text>
  );
}
