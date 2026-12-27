/**
 * When the watcher (watch.mjs) should look next. Pure, so it can be tested.
 *
 * 6 pm in Alberta is 00:00 UTC all year: Alberta stopped changing its clocks in
 * June 2026 and stays on UTC−6. By then it is 05:30 of the next day in India,
 * the day whose MukhWak we want.
 */
export const MIN = 60_000, HOUR = 60 * MIN;
export const EVERY = 15 * MIN;          // between two looks
export const AFTER_START = 30 * MIN;    // after starting a build: time for it to finish and Pages to serve it
export const EVENING = 5 * HOUR;        // after 6 pm: stay on for edited meanings
export const EARLY = 2 * HOUR;          // before India's midnight: worth staying for the evening

/** 6 pm Alberta on the evening that today's (India date) MukhWak comes out, in ms. */
export function sixPm(now) {
  const ist = new Date(now + 5.5 * HOUR);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
}

/** Before 6 pm: how long until then. Otherwise 0. */
export const untilSixPm = (now) => Math.max(0, sixPm(now) - now);

/**
 * After a look: ms to wait before the next one, or null when done.
 * state (check.mjs): 'new' / 'edited' (a build was started), 'waiting' (not on
 * SGPC yet), 'settling' (edited less than an hour ago), 'done' (nothing to do).
 */
export function nextLook(state, now) {
  if (state === 'new' || state === 'edited') return AFTER_START;
  if (state === 'waiting' || state === 'settling') return EVERY;
  const since = now - sixPm(now);
  const nextMidnight = 24 * HOUR - 5.5 * HOUR;   // India's midnight, counted from 6 pm
  return since < EVENING || since >= nextMidnight - EARLY ? EVERY : null;
}
