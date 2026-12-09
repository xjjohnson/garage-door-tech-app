/**
 * Tracks whether Odoo still accepts the saved sign-in key, kept free of React.
 *
 * Only Odoo's "wrong key" answer counts (not a network failure or a server
 * error), and two in a row, so one odd reply doesn't interrupt a tech. Once
 * that happens the phone is "paused": calls stop going to Odoo, so the
 * background syncs wait and every queued item stays exactly as it is, until a
 * good sign-in resumes them.
 */
export const WRONG_KEY = 'Wrong email, password or API key.';
/** How many wrong-key answers in a row pause the syncs. */
export const REJECTIONS_TO_PAUSE = 2;
export const PAUSED_MESSAGE = 'Odoo no longer accepts your sign-in. Sign in again.';

let rejections = 0;
let paused = false;
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((w) => w());

export function keyPaused(): boolean {
  return paused;
}

export function onKeyHealth(fn: () => void): () => void {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
}

/** Odoo answered a call with "wrong key". */
export function noteKeyRejected() {
  if (paused) return;
  rejections += 1;
  if (rejections >= REJECTIONS_TO_PAUSE) {
    paused = true;
    tell();
  }
}

/** Any call that got a real answer from Odoo (even an error that isn't about the key) breaks the run. */
export function noteKeyAccepted() {
  if (!paused) rejections = 0;
}

/** A good sign-in: the syncs may run again. Returns true if they were paused. */
export function resumeKey(): boolean {
  const was = paused;
  rejections = 0;
  paused = false;
  if (was) tell();
  return was;
}

/** For tests. */
export const resetKeyHealth = resumeKey;
