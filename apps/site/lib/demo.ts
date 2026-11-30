/**
 * /demo's films. The page plays the first one from YouTube (the no-cookie player) with its
 * chapters beside it; while this list is empty it shows the app screen by screen instead, marked
 * "Demo video · coming soon".
 */

export interface Film {
  key: string;
  title: string;
  /** The YouTube video id ("XLl5Exzo3KI"). */
  videoId: string;
  /** "2:58". */
  length: string;
  blurb: string;
  /** Moments to jump to, in seconds from the start. */
  chapters: { at: number; title: string }[];
}

/** The published films, first one plays by default. Add the walkthrough here once it is on YouTube. */
export const PUBLISHED: Film[] = [];

/** "1:05" from seconds. */
export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Seconds from "2:58". */
export const seconds = (length: string) => {
  const [m = 0, s = 0] = length.split(':').map(Number);
  return m * 60 + s;
};
