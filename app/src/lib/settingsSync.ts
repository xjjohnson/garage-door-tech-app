/**
 * Hand-off between the "Your business" screen and the background settings
 * sync: the owner's edits wait here until they are sent to Odoo. Kept free of React.
 */
import type { Business } from './invoices';

let pending: Business | null = null;
const listeners = new Set<() => void>();

/** The owner's latest edit, not yet in Odoo. */
export const pendingBusiness = () => pending;
export const clearPending = (b: Business) => {
  if (pending === b) pending = null;
};

/** Called by the screen on every edit by the owner. */
export function queueBusiness(b: Business) {
  pending = b;
  setSaveStatus({ state: 'saving' });
  listeners.forEach((l) => l());
}

export function onQueued(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** How the last save to Odoo went, so the screen can say so instead of leaving the owner guessing. */
export type SaveStatus = { state: 'idle' } | { state: 'saving' } | { state: 'saved' } | { state: 'error'; message: string };

let status: SaveStatus = { state: 'idle' };
const statusListeners = new Set<() => void>();

export const saveStatus = (): SaveStatus => status;

export function setSaveStatus(next: SaveStatus) {
  status = next;
  statusListeners.forEach((l) => l());
}

export function onSaveStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
