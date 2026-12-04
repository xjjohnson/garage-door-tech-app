/**
 * Keeps the inspection checklist in step with Odoo's Surveys: reads it after
 * sign-in, when the app comes back and every 15 minutes, keeps a copy on the
 * phone for offline use, and uses the built-in checklist until Odoo has one.
 * Renders nothing.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect } from 'react';
import { setChecklist } from '../lib/inspection';
import { log } from '../lib/log';
import { useAddon } from '../lib/addonStatus';
import { CHECKLIST_STORAGE_KEY, fetchChecklist, parseChecklist } from '../lib/odooChecklist';
import { onSyncNow } from '../lib/syncNow';
import { useAppForeground } from '../lib/useAppForeground';
import { setChecklistStatus } from '../lib/surveyStatus';
import { useOdoo } from '../lib/useOdoo';

const EVERY_MS = 15 * 60_000;

export function OdooChecklistSync() {
  const { status, client } = useOdoo();
  const online = status === 'signedIn' && !!client;

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(CHECKLIST_STORAGE_KEY)
      .catch(() => null)
      .then((raw) => {
        const c = parseChecklist(raw);
        if (live && c) setChecklist(c);
      });
    return () => {
      live = false;
    };
  }, []);

  // Read again when the add-on turns up, so its checklist is used without a restart.
  const fromAddon = useAddon().has('checklist');
  const pass = useCallback(async () => {
    if (!client) return;
    try {
      const c = await fetchChecklist(client);
      if (!c) {
        setChecklistStatus({ at: Date.now(), ok: false, text: "The Survey app or one of the three surveys isn't in Odoo, so the built-in checklist is used." });
        return;
      }
      setChecklist(c);
      setChecklistStatus({ at: Date.now(), ok: true, text: `Read from ${fromAddon ? 'the FS Crew add-on' : 'Odoo'}: ${c.door.length} door, ${c.motor.length} opener and ${c.ul.length + c.slide.length + c.swing.length + c.astm.length} gate items.` });
      await AsyncStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(c)).catch(() => undefined);
    } catch (e) {
      log.warn('odoo', `checklist: ${e instanceof Error ? e.message : String(e)}`);
      setChecklistStatus({ at: Date.now(), ok: false, text: `Odoo refused the checklist read: ${e instanceof Error ? e.message : String(e)}` });
    }
  }, [client, fromAddon]);

  useEffect(() => {
    if (!online) return;
    pass();
    const t = setInterval(pass, EVERY_MS);
    return () => clearInterval(t);
  }, [online, pass]);

  useAppForeground(useCallback(() => online && pass(), [online, pass]));
  useEffect(() => (online ? onSyncNow(pass) : undefined), [online, pass]);
  return null;
}
