/**
 * Whether the optional FS Crew add-on is installed in this Odoo, and which of
 * its features the app may use. One read-only call after sign-in
 * (fs_crew.status.get_status); nothing is written. "No such model", an error
 * or a timeout means the add-on is not there right now, and every feature
 * keeps the app's own way. No signal keeps the last answer, so offline work
 * behaves the way it did online. Kept free of React except for the hook.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { OdooError } from './odoo';
import type { OdooClient } from './odoo';

type Caller = Pick<OdooClient, 'call'>;

/** The add-on's "compatible" number this app was built for. A higher number means the add-on needs a newer phone app; a lower one means the add-on is too old. */
export const APP_WANTS_COMPAT = 1;
export const ADDON_KEY = 'fs-crew-addon/v1';
const TIMEOUT_MS = 4000;

/** Feature names the add-on lists in its status. */
export type AddonFeature =
  | 'status'
  | 'updater'
  | 'request_ids'
  | 'roles'
  | 'access'
  | 'push'
  // Add-on 1.2.0. Informational only: the phone finds the labor end field with fields_get, so older add-ons and plain Odoo work the same.
  | 'equipment_labor_end';

/** `absent`: not installed (or can't be reached). `old`: installed but older than this app wants. `newer`: the add-on needs a newer phone app. */
export type AddonState = 'absent' | 'ok' | 'old' | 'newer';

export interface AddonInfo {
  state: AddonState;
  version?: string;
  compatible?: number;
  features: string[];
  modules: Record<string, string>;
  restartPending: boolean;
}

const ABSENT: AddonInfo = { state: 'absent', features: [], modules: {}, restartPending: false };

let info: AddonInfo = ABSENT;
/** Why the last status call said absent (Odoo's own words), so the setup check can show it. */
let probeNote = '';
export const addonProbeNote = (): string => probeNote;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const addonInfo = (): AddonInfo => info;

/** Whether the add-on is usable and offers this feature. */
export const addonHas = (f: AddonFeature): boolean => info.state === 'ok' && info.features.includes(f);

export function useAddon(): AddonInfo & { has: (f: AddonFeature) => boolean } {
  const cur = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    addonInfo,
    addonInfo,
  );
  return { ...cur, has: (f) => cur.state === 'ok' && cur.features.includes(f) };
}

/** Reads a status reply into what the app keeps; absent when it isn't the reply the add-on gives. */
export function parseStatus(raw: unknown): AddonInfo {
  if (!raw || typeof raw !== 'object') return ABSENT;
  const r = raw as Record<string, unknown>;
  if (r.addon !== 'fs_crew') return ABSENT;
  const compatible = typeof r.compatible === 'number' ? r.compatible : 0;
  const features = Array.isArray(r.features) ? r.features.filter((x): x is string => typeof x === 'string') : [];
  const modules: Record<string, string> = {};
  if (r.modules && typeof r.modules === 'object') for (const [k, v] of Object.entries(r.modules as Record<string, unknown>)) if (typeof v === 'string') modules[k] = v;
  const state: AddonState = compatible > APP_WANTS_COMPAT ? 'newer' : compatible < APP_WANTS_COMPAT ? 'old' : 'ok';
  return { state, version: typeof r.version === 'string' ? r.version : undefined, compatible, features, modules, restartPending: r.restart_pending === true };
}

/** Loads the answer kept on the phone. Call once at start. */
export async function loadAddon(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(ADDON_KEY);
    if (raw) info = parseStatus(JSON.parse(raw));
  } catch {
    // Keep what we have.
  }
  emit();
}

async function remember(next: AddonInfo, raw: unknown) {
  info = next;
  emit();
  try {
    if (next.state === 'absent') await AsyncStorage.removeItem(ADDON_KEY);
    else await AsyncStorage.setItem(ADDON_KEY, JSON.stringify(raw));
  } catch {
    // The phone copy is only for offline.
  }
}

/**
 * Asks Odoo about the add-on. Never throws and never blocks for long. A
 * reply of "no such model", an access error or anything unreadable means
 * absent; no signal or a timeout keeps the last answer.
 */
export async function refreshAddon(c: Caller): Promise<AddonInfo> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raw = await Promise.race([
      c.call('fs_crew.status', 'get_status', []),
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new OdooError('timeout', 'network')), TIMEOUT_MS);
      }),
    ]);
    const next = parseStatus(raw);
    probeNote = next.state === 'absent' ? 'Odoo answered, but not with the FS Crew status.' : '';
    await remember(next, raw);
  } catch (e) {
    if (!(e instanceof OdooError && e.kind === 'network')) {
      probeNote = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200);
      await remember(ABSENT, null);
    }
  } finally {
    clearTimeout(timer);
  }
  return info;
}

/** The line for the Developer screen and the setup check. */
export function addonLine(a: AddonInfo): { state: 'ok' | 'warn' | 'info'; text: string } {
  if (a.state === 'absent') return { state: 'info', text: `FS Crew add-on: not turned on in the Odoo database this phone uses (optional). Everything works with plain Odoo. The add-on only adds repeat-safe saves (no double records after a bad signal), push alerts and the labor warranty end date.${probeNote ? ` Odoo said: ${probeNote}` : ''}` };
  const v = a.version ? ` ${a.version}` : '';
  if (a.state === 'old') return { state: 'warn', text: `FS Crew add-on${v}: older than this app wants. Update it in Odoo (Settings, FS Crew).` };
  if (a.state === 'newer') return { state: 'warn', text: `FS Crew add-on${v}: newer than this app understands. Update the phone app. Until then the app works as it does with plain Odoo.` };
  const parts = Object.entries(a.modules).map(([k, ver]) => `${k} ${ver}`);
  return { state: 'ok', text: `FS Crew add-on${v}: installed${parts.length ? ` (${parts.join(', ')})` : ''}.${a.restartPending ? ' A restart is waiting in Odoo.' : ''}` };
}

/** A fresh id for one save, so the add-on can tell a resend from a new save. */
export const newRequestId = (prefix = 'r', now: number = Date.now(), random: () => number = Math.random): string => `${prefix}-${now.toString(36)}-${Math.floor(random() * 1e9).toString(36)}`;

/** For tests. */
export function setAddonForTests(next: Partial<AddonInfo> | null) {
  info = next ? { ...ABSENT, state: 'ok', compatible: APP_WANTS_COMPAT, ...next } : ABSENT;
  emit();
}
