import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Action } from './Buttons';
import { ChipRow } from './controls';
import { Card, Message, Meta, money, NumBox, Row, TextBox, Title, toCents, toNum, useRun } from './Dept';
import { listVendors, removeVendorPrice, saveVendorPrice, Vendor, VendorPrice } from '../lib/odooPurchasing';
import { useOdoo } from '../lib/useOdoo';

interface Draft {
  id?: number;
  vendorId?: number;
  vendor: string;
  price: string;
  min: string;
  code: string;
  delay: string;
}

/** A part's vendor prices on its own page: change, remove or add one. Writes product.supplierinfo in Odoo, one row at a time. */
export function VendorEditor({ templateId, rows, editable, onChanged }: { templateId: number; rows: VendorPrice[]; editable: boolean; onChanged: () => void }) {
  const { client } = useOdoo();
  const { busy, msg, run } = useRun();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  useEffect(() => {
    if (client && editable && draft && !draft.id && vendors.length === 0) listVendors(client).then(setVendors, () => undefined);
  }, [client, editable, draft, vendors.length]);
  if (!client || (!rows.length && !editable)) return null;
  const save = () =>
    run('vendor', async () => {
      if (!draft) return '';
      if (!draft.id && !draft.vendorId) throw new Error('Pick a vendor.');
      await saveVendorPrice(client, templateId, { id: draft.id, vendorId: draft.vendorId ?? 0, priceCents: toCents(draft.price) ?? 0, minQty: toNum(draft.min) ?? 0, code: draft.code, delay: toNum(draft.delay) ?? 0 });
      setDraft(null);
      onChanged();
      return 'Vendor price saved in Odoo.';
    });
  const drop = (id: number) =>
    run('drop', async () => {
      await removeVendorPrice(client, id);
      onChanged();
      return 'Vendor price removed.';
    });
  return (
    <Card testID="product-vendors">
      <Title>Vendors</Title>
      <Message msg={msg} testID="product-vendor-message" />
      {rows.map((v) => (
        <Row key={v.id}>
          <View style={{ flex: 1 }}>
            <Meta>{`${v.vendor} · ${money(v.priceCents)}${v.minQty > 1 ? ` from ${v.minQty}` : ''}${v.code ? ` · ${v.code}` : ''}`}</Meta>
          </View>
          {editable ? (
            <>
              <Action label="Change" onPress={() => setDraft({ id: v.id, vendorId: v.vendorId, vendor: v.vendor, price: String(v.priceCents / 100), min: String(v.minQty), code: v.code, delay: String(v.delay) })} testID={`product-vendor-edit-${v.id}`} />
              <Action label="Remove" disabled={busy !== null} onPress={() => drop(v.id)} testID={`product-vendor-remove-${v.id}`} />
            </>
          ) : null}
        </Row>
      ))}
      {editable && !draft ? <Action label="Add a vendor price" onPress={() => setDraft({ vendor: '', price: '', min: '', code: '', delay: '' })} testID="product-vendor-add" /> : null}
      {draft ? (
        <View style={{ gap: 8 }} testID="product-vendor-draft">
          {!draft.id ? <ChipRow scroll compact options={vendors.map((v) => ({ label: v.name, value: v.id }))} value={draft.vendorId ?? 0} onChange={(id) => setDraft({ ...draft, vendorId: id, vendor: vendors.find((v) => v.id === id)?.name ?? '' })} testID="product-vendor-pick" /> : <Meta>{draft.vendor}</Meta>}
          <Row>
            <NumBox label="Price $" value={draft.price} onChange={(price) => setDraft({ ...draft, price })} testID="product-vendor-price" />
            <NumBox label="From qty" value={draft.min} onChange={(min) => setDraft({ ...draft, min })} testID="product-vendor-min" />
            <NumBox label="Days" value={draft.delay} onChange={(delay) => setDraft({ ...draft, delay })} testID="product-vendor-delay" width={80} />
          </Row>
          <TextBox label="Vendor's part code" value={draft.code} onChange={(code) => setDraft({ ...draft, code })} testID="product-vendor-code" />
          <Row>
            <Action primary label={busy === 'vendor' ? 'Saving…' : 'Save to Odoo'} disabled={busy !== null} onPress={save} testID="product-vendor-save" />
            <Action label="Cancel" onPress={() => setDraft(null)} testID="product-vendor-cancel" />
          </Row>
        </View>
      ) : null}
    </Card>
  );
}
