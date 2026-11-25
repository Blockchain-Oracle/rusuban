/** One clock for the whole agent, so tests can move time instead of sleeping. */
export const clock = {
  now: (): number => Date.now(),
};
