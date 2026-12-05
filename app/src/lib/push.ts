/**
 * Push alerts from Odoo (Johnsons build only). After sign-in the phone asks
 * for permission, gets its own Firebase address and gives it to the optional
 * FS Crew add-on (fs_crew.push.device.fs_crew_register_device). Sign-out gives
 * it back. Odoo (the add-on) decides what to send and to whom; the phone only
 * shows the alert and opens the right screen when it is tapped.
 *
 * Nothing here ever throws into the app: no add-on, push switched off in
 * Odoo, no permission, no Firebase file in this build or no signal all mean
 * "no push", and everything else works as before. The native pieces
 * (expo-notifications, expo-device) are loaded only when needed, so tests and
 * older builds are not touched. Kept free of React.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { addonHas } from './addonStatus';
import { currentFlavor } from '../flavor';
import type { OdooClient } from './odoo';

type Caller = Pick<OdooClient, 'call'>;

export const PUSH_PREF_KEY = 'push-pref/v1';
export const PUSH_TOKEN_KEY = 'push-token/v1';

export type PushState =
  | 'on' // registered with Odoo
  | 'off' // this person turned it off on this phone
  | 'denied' // the phone's notification permission is off
  | 'no-addon' // Odoo has no push (add-on missing or old)
  | 'unsupported' // this build or phone can't do it (FS Crew build, emulator, no Firebase file)
  | 'error'; // asked, but Odoo or Google didn't answer; tries again later

/** What the phone's notification system gives us. Tests pass a fake. */
export interface PushDevice {
  /** False in builds and phones that can't do push. */
  supported(): boolean;
  permission(): Promise<'granted' | 'denied' | 'undetermined'>;
  askPermission(): Promise<'granted' | 'denied'>;
  /** The phone's own Firebase address; null if it can't be had (for example no Firebase file in this build). */
  token(): Promise<string | null>;
  /** Shows an alert on this phone right now, without Odoo. */
  showNow(title: string, body: string, data?: Record<string, string>): Promise<void>;
  /** Calls back with the data of an alert the person tapped (also one that opened the app). Returns a stop function. */
  onTap(cb: (data: Record<string, string>) => void): () => void;
}

const asStrings = (raw: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (v != null) out[k] = String(v);
  return out;
};

/** The real thing, on an Android phone in the Johnsons build. Null elsewhere. */
export function deviceNotifications(): PushDevice | null {
  if (Platform.OS !== 'android' || currentFlavor().id !== 'johnsons') return null;
  let N: typeof import('expo-notifications');
  let Dev: typeof import('expo-device');
  try {
    N = require('expo-notifications');
    Dev = require('expo-device');
    if (typeof N.getPermissionsAsync !== 'function') return null;
  } catch {
    return null;
  }
  if (!Dev.isDevice) return null;
  let ready = false;
  const setUp = async () => {
    if (ready) return;
    ready = true;
    N.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
    await N.setNotificationChannelAsync('default', { name: 'Job alerts', importance: N.AndroidImportance.HIGH });
  };
  return {
    supported: () => true,
    permission: async () => {
      await setUp().catch(() => undefined);
      const p = await N.getPermissionsAsync();
      return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
    },
    askPermission: async () => {
      await setUp().catch(() => undefined);
      return (await N.requestPermissionsAsync()).granted ? 'granted' : 'denied';
    },
    token: async () => {
      try {
        const t = await N.getDevicePushTokenAsync();
        return typeof t.data === 'string' && t.data ? t.data : null;
      } catch {
        return null;
      }
    },
    showNow: async (title, body, data) => {
      await setUp();
      await N.scheduleNotificationAsync({ content: { title, body, data: data ?? {} }, trigger: null });
    },
    onTap: (cb) => {
      setUp().catch(() => undefined);
      const seen = new Set<string>();
      const fire = (r: { notification: { request: { identifier: string; content: { data?: unknown } } } } | null | undefined) => {
        if (!r || seen.has(r.notification.request.identifier)) return;
        seen.add(r.notification.request.identifier);
        cb(asStrings(r.notification.request.content.data));
      };
      try {
        fire(N.getLastNotificationResponse());
      } catch {
        // No alert opened the app.
      }
      const sub = N.addNotificationResponseReceivedListener((r) => fire(r));
      return () => sub.remove();
    },
  };
}

/** Whether this person wants alerts on this phone. On unless they turned it off. */
export async function loadPushPref(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(PUSH_PREF_KEY)) !== 'off';
  } catch {
    return true;
  }
}

export async function savePushPref(on: boolean): Promise<void> {
  await AsyncStorage.setItem(PUSH_PREF_KEY, on ? 'on' : 'off').catch(() => undefined);
}

/**
 * Signs this phone up for alerts, or takes it off, according to the person's
 * choice. Safe to repeat: the add-on keeps one row per phone address.
 * `ask` lets the permission box show; the automatic pass after sign-in asks
 * once, a person who said no is not asked again until they flip the switch.
 */
export async function syncPush(c: Caller, dev: PushDevice | null, opts: { ask?: boolean } = {}): Promise<PushState> {
  if (!dev || !dev.supported()) return 'unsupported';
  if (!addonHas('push')) return 'no-addon';
  try {
    if (!(await loadPushPref())) {
      await unregisterPush(c, dev);
      return 'off';
    }
    let perm = await dev.permission();
    if (perm === 'undetermined' && opts.ask !== false) perm = await dev.askPermission();
    if (perm !== 'granted') {
      await unregisterPush(c, dev);
      return 'denied';
    }
    const token = await dev.token();
    if (!token) return 'unsupported';
    await c.call('fs_crew.push.device', 'fs_crew_register_device', [token, 'android', currentFlavor().id]);
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, token).catch(() => undefined);
    return 'on';
  } catch {
    return 'error';
  }
}

/** Gives this phone's address back to Odoo (sign-out, or alerts turned off). Never throws. */
export async function unregisterPush(c: Caller, dev: PushDevice | null = deviceNotifications()): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(PUSH_TOKEN_KEY);
    if (!token) return;
    if (addonHas('push')) await c.call('fs_crew.push.device', 'fs_crew_unregister_device', [token]);
    await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
  } catch {
    // Odoo drops dead addresses by itself the next time it tries one.
  }
  void dev;
}

export interface TestResult {
  /** `odoo`: a real message went Odoo > Google > this phone. `local`: only this phone showed one. */
  via: 'odoo' | 'local' | 'none';
  text: string;
}

/**
 * The test button. First asks the add-on to send one (administrators only: that
 * proves the whole road). If the person isn't an administrator, or Odoo has no
 * push, shows one right on the phone, which proves only that this phone can
 * show alerts, and says so.
 */
export async function sendTestPush(c: Caller | null, dev: PushDevice | null): Promise<TestResult> {
  if (!dev || !dev.supported()) return { via: 'none', text: "This build or phone can't show push alerts (the FS Crew build, an emulator, or a build made without the Firebase file)." };
  if ((await dev.permission()) !== 'granted' && (await dev.askPermission()) !== 'granted') return { via: 'none', text: 'Notifications are off for this app. Turn them on in your phone settings, then try again.' };
  let reason = '';
  if (c && addonHas('push')) {
    try {
      const n = Number(await c.call('fs_crew.push', 'send_test', []));
      if (n > 0) return { via: 'odoo', text: `Odoo sent a test to ${n} phone${n === 1 ? '' : 's'} signed in as you. It should show up in a moment.` };
      reason = 'Odoo reached no phone.';
    } catch (e) {
      reason = e instanceof Error ? e.message.slice(0, 160) : 'Odoo would not send one.';
    }
  } else reason = 'This Odoo has no push (FS Crew add-on).';
  try {
    await dev.showNow('Johnsons test', 'If you see this, alerts work on this phone.', { screen: 'schedule' });
  } catch {
    return { via: 'none', text: "Couldn't show an alert on this phone." };
  }
  return { via: 'local', text: `Showed a test on this phone only. ${reason} Only an Odoo administrator can send the full test, from Odoo's Settings > FS Crew.` };
}

/** The screen a tapped alert opens. Odoo sends `fsm_order_id` for a job, or `screen`. Null: just open the app. */
export function routeForPush(data: Record<string, string>, jobs: { id: string; odooJob?: { model: string; id: number } }[]): { pathname: string; params?: Record<string, string> } | null {
  const orderId = Number(data.fsm_order_id || (data.model === 'fsm.order' ? data.id : ''));
  if (orderId > 0) {
    const job = jobs.find((j) => j.odooJob?.model === 'fsm.order' && j.odooJob.id === orderId);
    if (job) return { pathname: '/job/[id]', params: { id: job.id } };
    // The job hasn't reached this phone yet: the schedule shows it as soon as it syncs.
    return { pathname: '/schedule' };
  }
  const screens: Record<string, string> = { schedule: '/schedule', jobs: '/schedule', follow_ups: '/follow-ups', invoices: '/invoices' };
  const path = screens[data.screen ?? ''];
  return path ? { pathname: path } : null;
}
