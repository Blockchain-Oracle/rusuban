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
export const PUBLISHED: Film[] = [
  {
    key: 'walkthrough',
    title: 'Rusuban at work',
    videoId: '3AzeYfL6Tqc',
    length: '4:03',
    blurb:
      'It calls from its own number, drafts my email reply, runs an errand in a real browser, researches with checked quotes, saves a Google Sheet, builds an app from my data, finds money back and opens a pull request. Nothing leaves without my OK.',
    chapters: [
      { at: 0, title: 'My agent calls me' },
      { at: 39, title: 'Rusuban, my own agent on a Fly.io Sprite' },
      { at: 56, title: 'Email: the reply waits for my OK, then Undo' },
      { at: 82, title: 'The call it made: recording and transcript' },
      { at: 97, title: 'A real browser errand that asks before paying' },
      { at: 113, title: 'Research with every quote checked' },
      { at: 132, title: 'A table saved to Google Drive' },
      { at: 148, title: 'An app built from my own data' },
      { at: 169, title: 'Money back, and a pull request' },
      { at: 195, title: 'Sprites connectors: no API key on the Sprite' },
      { at: 212, title: 'Docs, code and how to try it' },
    ],
  },
];

/** "1:05" from seconds. */
export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Seconds from "2:58". */
export const seconds = (length: string) => {
  const [m = 0, s = 0] = length.split(':').map(Number);
  return m * 60 + s;
};
