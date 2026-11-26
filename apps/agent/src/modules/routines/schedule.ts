import { MS, ROUTINES } from '@rusuban/shared';
import { z } from 'zod';
import { clock } from '../../core/clock.ts';
import { localWeekday, nextLocalTime } from '../../core/localtime.ts';
import type { RoutineDefinition, RoutineSchedule } from '../../db/schema.ts';

/** When routines run, in the owner's timezone (PLAN C13). */

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time like 08:00');

export const scheduleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('daily'), time: HHMM }),
  z.object({
    type: z.literal('weekly'),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    time: HHMM,
  }),
  z.object({
    type: z.literal('every'),
    minutes: z.number().int().min(ROUTINES.minEveryMinutes).max(ROUTINES.maxEveryMinutes),
  }),
]);

export const definitionSchema = z.object({
  title: z.string().trim().min(1).max(ROUTINES.maxTitle),
  prompt: z.string().trim().min(3).max(ROUTINES.maxPrompt),
  schedule: scheduleSchema,
  does: z.enum(['tell', 'act']),
  until: z.number().int().positive().nullable(),
});

export { HHMM };

/** The next instant after `now` the schedule fires. */
export function nextRun(schedule: RoutineSchedule, tz: string, now = clock.now()): number {
  if (schedule.type === 'every') return now + schedule.minutes * MS.minute;
  let at = nextLocalTime(schedule.time, tz, now);
  if (schedule.type === 'daily') return at;
  const days = new Set(schedule.days);
  // Eight tries cover a full week from any starting day.
  for (let i = 0; i < 8; i++) {
    if (days.has(localWeekday(at, tz))) return at;
    at = nextLocalTime(schedule.time, tz, at + MS.minute);
  }
  return at;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function everyText(minutes: number): string {
  if (minutes % (24 * 60) === 0)
    return minutes === 1440 ? 'every day' : `every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? 'every hour' : `every ${minutes / 60} hours`;
  return `every ${minutes} min`;
}

/** "08:00 every day", "Mon, Fri at 17:00", "every 15 min". */
export function scheduleText(schedule: RoutineSchedule): string {
  if (schedule.type === 'every') return everyText(schedule.minutes);
  if (schedule.type === 'daily') return `${schedule.time} every day`;
  const days = [...schedule.days].sort((a, b) => a - b);
  const label =
    days.length === 7
      ? 'Every day'
      : days.join() === '1,2,3,4,5'
        ? 'Weekdays'
        : days.join() === '0,6'
          ? 'Weekends'
          : days.map((d) => DAY_NAMES[d]).join(', ');
  return `${label} at ${schedule.time}`;
}

export type { RoutineDefinition };
