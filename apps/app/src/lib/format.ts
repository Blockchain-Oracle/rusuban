/** "just now", "4 min ago", "3 h ago", "2 d ago". */
export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function today(now = new Date()): string {
  return now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Midnight of a date's day on this device, for counting whole days between two dates. */
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today", "Tomorrow", "Yesterday", "Wednesday" (this week), else "Wed 3 Dec" (+ year if not this year). */
export function dayLabel(d: Date, now = new Date()): string {
  const days = Math.round((dayStart(d) - dayStart(now)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return LONG_DAYS[d.getDay()] ?? '';
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${SHORT_DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
}

/** "2:00 pm", "9:30 am"; with `bare`, no am/pm (the end of a range carries it). */
function clock(d: Date, bare = false): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const time = `${h % 12 || 12}:${m}`;
  return bare ? time : `${time} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * A time or a range the way a calendar says it, in this device's timezone: "Today, 2:00 – 3:00 pm",
 * "Tomorrow, 9:00 am", "Wed 3 Dec, 6:00 – 7:30 pm", "Today, all day", "Fri 11:00 pm – Sat 1:00 am".
 */
export function humanWhen(start: string, end?: string | null, now = new Date()): string {
  if (ISO_DAY.test(start)) {
    const [y, mo, da] = start.split('-').map(Number);
    return `${dayLabel(new Date(y ?? 0, (mo ?? 1) - 1, da ?? 1), now)}, all day`;
  }
  const a = new Date(start);
  if (Number.isNaN(a.getTime())) return start;
  const b = end && ISO_TIME.test(end) ? new Date(end) : null;
  if (!b || Number.isNaN(b.getTime())) return `${dayLabel(a, now)}, ${clock(a)}`;
  if (dayStart(a) === dayStart(b)) {
    const sameHalf = a.getHours() < 12 === b.getHours() < 12;
    return `${dayLabel(a, now)}, ${clock(a, sameHalf)} – ${clock(b)}`;
  }
  return `${dayLabel(a, now)} ${clock(a)} – ${dayLabel(b, now)} ${clock(b)}`;
}

/** A card field shown in words when it is a stored time or a "start → end" range. */
export function readableValue(value: string, now = new Date()): string {
  const v = value.trim();
  const range = v.split(' → ');
  if (range.length === 2 && ISO_TIME.test(range[0] ?? '') && ISO_TIME.test(range[1] ?? ''))
    return humanWhen(range[0] as string, range[1], now);
  if (ISO_TIME.test(v) && !/\s/.test(v)) return humanWhen(v, null, now);
  return value;
}

/** "2:41 pm", in the device's time (the day is shown elsewhere: above messages, on the page). */
export function clockTime(at: number): string {
  const d = new Date(at);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * Page text as people read it: a quote taken from a page's markdown keeps its words, not its
 * markup (**bold**, _italic_, [text](link), table pipes, headings).
 */
export function plainText(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/(?:\s*·\s*)+/g, ' · ')
    .replace(/^\s*·\s*|\s*·\s*$/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}
