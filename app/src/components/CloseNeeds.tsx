import { useEffect, useState } from 'react';
import { Text } from './AppText';
import { closeRefusal, closeRules, missingOnOrder } from '../lib/odooCloseRules';
import type { Job } from '../lib/jobs';
import { useOdoo } from '../lib/useOdoo';
import { colors, fs } from '../theme';

/**
 * What Odoo needs before it will close this job: its required fields still
 * empty (read when the page opens), and Odoo's reason when it refused the close.
 * Shows nothing when this Odoo has no required fields, so Close job is as before.
 */
export function CloseNeeds({ job }: { job: Pick<Job, 'status' | 'odooJob' | 'odooSent' | 'odooGone'> }) {
  const { client } = useOdoo();
  const [missing, setMissing] = useState<string[]>([]);
  const ref = job.odooJob;
  useEffect(() => {
    let live = true;
    (async () => {
      if (!client || !ref || ref.model !== 'fsm.order' || job.status === 'done') return setMissing([]);
      try {
        const rules = await closeRules(client);
        const left = rules ? await missingOnOrder(client, ref.id, rules) : [];
        if (live) setMissing(left.map((f) => f.label));
      } catch {
        if (live) setMissing([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [client, ref?.id, ref?.model, job.status]);
  const refused = job.status === 'done' ? job.odooSent?.closeNeeds : undefined;
  if (!refused && missing.length === 0 && !job.odooGone) return null;
  return (
    <>
      {job.odooGone ? (
        <Text style={{ color: colors.stop, fontWeight: '800', fontSize: fs(16) }} testID="job-odoo-gone">
          This job was deleted in Odoo. Your changes on the phone were not sent. Check it in Odoo, then remove the job here if it should be gone.
        </Text>
      ) : null}
      {refused ? (
        <Text style={{ color: colors.stop, fontWeight: '800', fontSize: fs(16) }} testID="job-close-refused">
          {closeRefusal(refused)}
        </Text>
      ) : null}
      {!refused && missing.length ? (
        <Text style={{ color: colors.stop, fontWeight: '700', fontSize: fs(15) }} testID="job-close-needs">
          Odoo needs this before the job can close: {missing.join(', ')}.
        </Text>
      ) : null}
    </>
  );
}
