import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';
import { usePendingApprovals } from '@/lib/approvals';
import { isDesktop, notify, onDesktopEvent, setNeedsYou, takePendingHref } from '@/lib/desktop';
import { useNeedsYou } from '@/lib/items';
import { useAgent } from '@/lib/session';

const AGENT_THREAD = 'agent';
/** Events replayed when the feed reconnects aren't news: nothing is shown this soon after start. */
const QUIET_START_MS = 8_000;

interface NoteMessage {
  id: string;
  role: string;
  metadata?: { kind?: string } | null;
  parts: { type: string; text?: string; data?: { title?: string; href?: string } }[];
}

/**
 * Inside the Mac app: the needs-you count goes to the menu bar and the Dock, a new note or a card
 * waiting for your OK becomes a native notification while the window is in the background, and
 * clicking that notification (which brings the window forward) opens what it was about. Renders
 * nothing, and does nothing outside the Mac app.
 */
export function DesktopBridge() {
  const agent = useAgent();
  const needs = useNeedsYou().data?.items.length ?? 0;
  const cards = usePendingApprovals().data?.items.length ?? 0;
  const startedAt = useRef(Date.now());
  const shown = useRef(new Set<string>());

  useEffect(() => {
    if (isDesktop()) setNeedsYou(needs + cards);
  }, [needs, cards]);

  useEffect(() => {
    if (!isDesktop()) return;
    const away = () => typeof document !== 'undefined' && (document.hidden || !document.hasFocus());
    const fresh = (id: string) => {
      if (Date.now() - startedAt.current < QUIET_START_MS || shown.current.has(id)) return false;
      shown.current.add(id);
      return true;
    };
    const off = onDesktopEvent((event, payload) => {
      if (event === 'approval') {
        const a = payload as { id: string; status: string; preview?: { title?: string } };
        if (a.status === 'pending' && away() && fresh(`a:${a.id}`))
          notify(
            'Waiting for your OK',
            a.preview?.title ?? 'A card is waiting',
            `/approval/${a.id}`,
          );
        return;
      }
      if (event !== 'message') return;
      const p = payload as { conversationId?: string; id?: string };
      if (p.conversationId !== AGENT_THREAD || !p.id || !away() || !fresh(`m:${p.id}`)) return;
      void api<{ items: NoteMessage[] }>(
        agent,
        `/api/conversations/${AGENT_THREAD}/messages?last=1`,
      )
        .then(({ items }) => {
          const m = items.at(-1);
          if (!m || m.role !== 'assistant' || m.metadata?.kind !== 'note') return;
          const text = m.parts.find((x) => x.type === 'text')?.text ?? '';
          const note = m.parts.find((x) => x.type === 'data-note')?.data;
          notify(note?.title || 'Rusuban', text, note?.href || '/');
        })
        .catch(() => {});
    });
    const onFocus = () => {
      const href = takePendingHref();
      if (href) router.push(href as never);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
    };
  }, [agent]);

  return null;
}
