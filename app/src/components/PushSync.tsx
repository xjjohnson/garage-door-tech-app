/**
 * Push alerts (Johnsons build). Signs this phone up with Odoo after sign-in
 * and again when the app comes back to the front, and opens the right screen
 * when an alert is tapped. Renders nothing. See lib/push.ts.
 */
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useAddon } from '../lib/addonStatus';
import { useJobsList } from '../lib/useJobs';
import { useOdoo } from '../lib/useOdoo';
import { useAppForeground } from '../lib/useAppForeground';
import { deviceNotifications, PushDevice, routeForPush, syncPush } from '../lib/push';
import { setPushState } from '../lib/pushState';

export function PushSync({ device }: { device?: PushDevice | null }) {
  const { status, client } = useOdoo();
  const addon = useAddon();
  const jobs = useJobsList();
  const dev = useRef<PushDevice | null | undefined>(device);
  if (dev.current === undefined) dev.current = deviceNotifications();
  const online = status === 'signedIn' && !!client;
  const pushOn = addon.has('push');

  const run = () => {
    if (client) syncPush(client, dev.current ?? null).then(setPushState).catch(() => undefined);
  };
  const latest = useRef(run);
  latest.current = run;

  useEffect(() => {
    if (online && pushOn) latest.current();
  }, [online, pushOn, client]);

  useAppForeground(() => {
    if (online && pushOn) latest.current();
  });

  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  useEffect(() => {
    const d = dev.current;
    if (!d) return;
    return d.onTap((data) => {
      const to = routeForPush(data, jobsRef.current);
      if (to) router.push(to as never);
    });
  }, []);

  return null;
}
