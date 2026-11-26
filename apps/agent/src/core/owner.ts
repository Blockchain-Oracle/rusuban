import type { Db } from '../db/client.ts';
import { getSetting } from './settings.ts';

/**
 * The owner's first name as the outside world may see it: on the public live view and in replies
 * to visitors. Only when the owner switched it on in Settings ("Show my first name publicly"),
 * and only a plain name: anything else (an address, digits) stays "the owner".
 */
export function publicFirstName(db: Db): string | null {
  if (getSetting<boolean>(db, 'public.showName') !== true) return null;
  const first = getSetting<string>(db, 'owner.name')?.trim().split(/\s+/)[0];
  return first && /^\p{L}[\p{L}'’-]{0,29}$/u.test(first) ? first : null;
}
