import { useQuery } from '@tanstack/react-query';
import { queryClient } from './query';
import { secure } from './storage';

/**
 * Home's Customize (surfaces §2): which cards show and in what order, kept on this device only.
 * "Half" cards sit side by side on wide screens when they are next to each other.
 */
export type CardKey = 'needs' | 'money' | 'did' | 'calendar' | 'activity';

export const HOME_CARDS: Record<CardKey, { label: string; half?: boolean }> = {
  needs: { label: 'Needs you' },
  money: { label: 'Money found' },
  did: { label: 'What your agent did', half: true },
  calendar: { label: 'Next on your calendar', half: true },
  activity: { label: 'Recent activity' },
};

export interface HomeLayout {
  order: CardKey[];
  hidden: CardKey[];
}

const KEY = 'rusuban.homeLayout';
const DEFAULT: HomeLayout = {
  order: ['needs', 'money', 'did', 'calendar', 'activity'],
  hidden: [],
};
const isCard = (k: unknown): k is CardKey => typeof k === 'string' && k in HOME_CARDS;

/** A stored layout, with cards added in later versions appended so nothing goes missing. */
function parse(raw: string | null): HomeLayout {
  try {
    const v = JSON.parse(raw ?? '') as Partial<HomeLayout>;
    const order = (v.order ?? []).filter(isCard);
    // A card added in a later version lands after the card it follows by default.
    DEFAULT.order.forEach((k, i) => {
      if (order.includes(k)) return;
      const before = DEFAULT.order[i - 1];
      const at = before ? order.indexOf(before) + 1 : 0;
      order.splice(at, 0, k);
    });
    return { order, hidden: (v.hidden ?? []).filter(isCard) };
  } catch {
    return DEFAULT;
  }
}

export function useHomeLayout() {
  const q = useQuery({
    queryKey: ['homeLayout'],
    queryFn: async () => parse(await secure.get(KEY)),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const layout = q.data ?? DEFAULT;
  const save = (next: HomeLayout) => {
    queryClient.setQueryData(['homeLayout'], next);
    void secure.set(KEY, JSON.stringify(next));
  };
  return {
    layout,
    toggle: (k: CardKey) =>
      save({
        ...layout,
        hidden: layout.hidden.includes(k)
          ? layout.hidden.filter((h) => h !== k)
          : [...layout.hidden, k],
      }),
    move: (k: CardKey, by: -1 | 1) => {
      const order = [...layout.order];
      const i = order.indexOf(k);
      const j = i + by;
      if (i < 0 || j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j] as CardKey, order[i] as CardKey];
      save({ ...layout, order });
    },
    reset: () => save(DEFAULT),
  };
}

/** Visible cards in order, paired into rows: two adjacent half cards share a row. */
export function homeRows(layout: HomeLayout): CardKey[][] {
  const visible = layout.order.filter((k) => !layout.hidden.includes(k));
  const rows: CardKey[][] = [];
  for (let i = 0; i < visible.length; i++) {
    const k = visible[i] as CardKey;
    const next = visible[i + 1];
    if (HOME_CARDS[k].half && next && HOME_CARDS[next].half) {
      rows.push([k, next]);
      i++;
    } else rows.push([k]);
  }
  return rows;
}
