import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Action } from './Buttons';
import { Message, money, toCents, toNum, useRun } from './Dept';
import { FormCard, LabeledNumber, LabeledText, Line, PickField } from './PartForm';
import { colors } from '../theme';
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
    <FormCard title="Vendors" testID="product-vendors">
      <Message msg={msg} testID="product-vendor-message" />
      {rows.length === 0 && !draft ? <Line muted>No vendor prices yet.</Line> : null}
      {rows.map((v) => (
        <View key={v.id} style={{ gap: 10, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '800', color: colors.text }}>{v.vendor}</Text>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{money(v.priceCents)}</Text>
          </View>
          {v.minQty > 1 || v.code ? <Line muted>{[v.minQty > 1 ? `From ${v.minQty}` : '', v.code ? `Their code ${v.code}` : ''].filter(Boolean).join(' · ')}</Line> : null}
          {editable ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><Action label="Change" onPress={() => setDraft({ id: v.id, vendorId: v.vendorId, vendor: v.vendor, price: String(v.priceCents / 100), min: String(v.minQty), code: v.code, delay: String(v.delay) })} testID={`product-vendor-edit-${v.id}`} grow /></View>
              <View style={{ flex: 1 }}><Action label="Remove" disabled={busy !== null} onPress={() => drop(v.id)} testID={`product-vendor-remove-${v.id}`} grow /></View>
            </View>
          ) : null}
        </View>
      ))}
      {editable && !draft ? <Action label="Add a vendor price" onPress={() => setDraft({ vendor: '', price: '', min: '', code: '', delay: '' })} testID="product-vendor-add" /> : null}
      {draft ? (
        <View style={{ gap: 14 }} testID="product-vendor-draft">
          {!draft.id ? (
            <PickField label="Vendor" options={vendors.map((v) => ({ id: v.id, name: v.name }))} values={draft.vendorId ? [draft.vendorId] : []} onChange={(v) => setDraft({ ...draft, vendorId: v[0], vendor: vendors.find((x) => x.id === v[0])?.name ?? '' })} noneLabel="Pick a vendor" testID="product-vendor-pick" />
          ) : <Text style={{ fontSize: 17, fontWeight: '800', color: colors.text }}>{draft.vendor}</Text>}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><LabeledNumber label="Price" prefix="$" value={draft.price} onChange={(price) => setDraft({ ...draft, price })} testID="product-vendor-price" /></View>
            <View style={{ flex: 1 }}><LabeledNumber label="From qty" value={draft.min} onChange={(min) => setDraft({ ...draft, min })} testID="product-vendor-min" /></View>
            <View style={{ flex: 1 }}><LabeledNumber label="Days" value={draft.delay} onChange={(delay) => setDraft({ ...draft, delay })} testID="product-vendor-delay" /></View>
          </View>
          <LabeledText label="Vendor's part code" value={draft.code} onChange={(code) => setDraft({ ...draft, code })} testID="product-vendor-code" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Action label="Cancel" onPress={() => setDraft(null)} testID="product-vendor-cancel" grow /></View>
            <View style={{ flex: 1.4 }}><Action primary label={busy === 'vendor' ? 'Saving…' : 'Save to Odoo'} disabled={busy !== null} onPress={save} testID="product-vendor-save" grow /></View>
          </View>
        </View>
      ) : null}
    </FormCard>
  );
}
