import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Action } from './Buttons';
import { Card, Message, Meta, money, TextBox, Title, useRun } from './Dept';
import { attachBillPhoto, BillInfo, billInfo, makeBill, payBill, payJournals, setBillRef } from '../lib/odooBills';
import type { OdooClient } from '../lib/odoo';
import { useAttachments } from '../lib/useAttachments';

const today = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/**
 * Vendor bills on a received purchase order: make Odoo's bill, type the supplier's invoice number, attach their
 * invoice photo, and mark it paid. Only shown once something is received and where this Odoo has Invoicing.
 */
export function PoBills({ client, poId, received }: { client: OdooClient; poId: number; received: boolean }) {
  const { media } = useAttachments();
  const { busy, msg, run } = useRun();
  const [info, setInfo] = useState<BillInfo | null>(null);
  const [refs, setRefs] = useState<Record<number, string>>({});
  const load = useCallback(() => {
    billInfo(client, poId).then(setInfo, () => setInfo(null));
  }, [client, poId]);
  useEffect(() => {
    if (client.session.apps.invoicing && received) load();
  }, [client, received, load]);
  if (!client.session.apps.invoicing || !received || !info || (!info.canMake && info.bills.length === 0)) return null;
  return (
    <View style={{ gap: 8 }} testID="po-bills">
      <Title>Vendor bills</Title>
      <Message msg={msg} testID="po-bills-message" />
      {info.canMake ? (
        <Action
          label={busy === 'make' ? 'Making the bill…' : 'Create vendor bill'}
          disabled={busy !== null}
          onPress={() =>
            run('make', async () => {
              const id = await makeBill(client, poId);
              load();
              return `Bill #${id} made in Odoo as a draft. Add the supplier's invoice number below.`;
            })
          }
          testID="po-bill-make"
        />
      ) : null}
      {info.bills.map((b) => (
        <Card key={b.id} testID={`po-bill-${b.id}`}>
          <Title>{`${b.name} · ${money(b.totalCents)}${b.paid ? ' · paid' : b.state === 'posted' ? ' · to pay' : ' · draft'}`}</Title>
          {b.ref ? <Meta>{`Supplier invoice ${b.ref}`}</Meta> : null}
          {!b.paid ? (
            <>
              <TextBox label="Supplier's invoice number" value={refs[b.id] ?? b.ref} onChange={(v) => setRefs((r) => ({ ...r, [b.id]: v }))} testID={`po-bill-ref-${b.id}`} />
              <Action
                label="Save number"
                disabled={busy !== null || (refs[b.id] ?? b.ref) === b.ref}
                onPress={() =>
                  run('ref', async () => {
                    await setBillRef(client, b.id, refs[b.id] ?? '', today());
                    load();
                    return 'Saved on the bill in Odoo.';
                  })
                }
                testID={`po-bill-ref-save-${b.id}`}
              />
              {media ? (
                <Action
                  label="Photo of their invoice"
                  disabled={busy !== null}
                  onPress={() =>
                    run('photo', async () => {
                      const uri = await media.takePhoto();
                      if (!uri) return 'No photo taken.';
                      const data = media.photoDataUrl ? await media.photoDataUrl(uri) : null;
                      if (!data) throw new Error("Couldn't read the photo.");
                      await attachBillPhoto(client, b.id, data);
                      return 'Photo attached to the bill in Odoo.';
                    })
                  }
                  testID={`po-bill-photo-${b.id}`}
                />
              ) : null}
              <Action
                label={busy === 'pay' ? 'Paying…' : 'Mark paid'}
                disabled={busy !== null}
                onPress={() =>
                  run('pay', async () => {
                    const journals = await payJournals(client);
                    if (!journals.length) throw new Error('Odoo has no bank or cash journal to pay from.');
                    await payBill(client, b.id, journals[0].id, today());
                    load();
                    return `Paid from ${journals[0].name} in Odoo.`;
                  })
                }
                testID={`po-bill-pay-${b.id}`}
              />
            </>
          ) : null}
        </Card>
      ))}
    </View>
  );
}
