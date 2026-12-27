// The mod's questions about time (zero imports).

/** @typedef {(ms: number) => Promise<unknown>} HostSleep  the host's wait: over after `ms` */

/**
 * True while `at` is no older than `maxAgeMs`. A time in the future means the clock moved back or
 * the record was edited, so its age cannot be known: that counts as expired, never as fresh.
 * @param {unknown} at when the thing was made, in milliseconds; anything but a finite number is
 *   never fresh
 * @param {number} now
 * @param {number} maxAgeMs
 * @returns {boolean}
 */
export function isFresh(at, now, maxAgeMs) {
  if (typeof at !== "number" || !Number.isFinite(at)) return false;
  const age = now - at;
  return age >= 0 && age < maxAgeMs;
}

/**
 * Waits for `work`, but no longer than `ms` of the caller's own host wait, and never throws. For
 * work a window wants finished before it moves on, yet must not hang on.
 * @param {unknown} work a promise, or a value that is there already
 * @param {number} ms
 * @param {HostSleep} sleep
 * @returns {Promise<unknown>} the work's answer, null when it failed, or what the wait gave when
 *   that was over first
 */
export function settledWithin(work, ms, sleep) {
  return Promise.race([Promise.resolve(work).catch(/** @returns {null} */ () => null), sleep(ms)]);
}
