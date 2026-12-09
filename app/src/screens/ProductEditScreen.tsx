import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { Text } from '../components/AppText';
import { Action } from '../components/Buttons';
import { ChipRow, MultiChipRow } from '../components/controls';
import { Message, Meta, Note, NumBox, Row, TextBox, Title, toCents, toNum, useRun } from '../components/Dept';
import { Dock } from '../components/Page';
import { VendorEditor } from '../components/VendorEditor';
import { listCategories, listTaxes, TaxChoice, ProductForm, productChanges, ProductPage, readProductPage, saveProductPage, setProductPhoto } from '../lib/odooProduct';
import { useAttachments } from '../lib/useAttachments';
import { useDepartments } from '../lib/useDepartments';
import { useOdoo } from '../lib/useOdoo';

/**
 * One part on one page, like Odoo's product form: a Discard and Save bar that reads "Nothing changed" until
 * something is edited. Management and Warehouse change it; everyone else just reads. One part at a time.
 */
export function ProductEditScreen({ productId }: { productId: number }) {
  const { client } = useOdoo();
  const { access } = useDepartments();
  const { media } = useAttachments();
  const { busy, msg, run } = useRun();
  const [page, setPage] = useState<ProductPage | null>(null);
  const [form, setForm] = useState<ProductForm | null>(null);
  const [reorder, setReorder] = useState<{ min: string; max: string } | null>(null);
  const [cats, setCats] = useState<{ id: number; name: string }[]>([]);
  const [taxes, setTaxes] = useState<{ sale: TaxChoice[]; purchase: TaxChoice[] }>({ sale: [], purchase: [] });
  const [error, setError] = useState<string | null>(null);
  const canEdit = access.owner || access.warehouse || access.purchasing || access.pricing;

  const load = () => {
    if (!client) return;
    readProductPage(client, productId).then(
      (p) => {
        setPage(p);
        setForm(p.form);
        setReorder(p.reorder ? { min: String(p.reorder.min), max: String(p.reorder.max) } : null);
      },
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
  };
  useEffect(load, [client, productId]);
  useEffect(() => {
    if (!client || !canEdit) return;
    listCategories(client).then(setCats);
    Promise.all([listTaxes(client, 'sale'), listTaxes(client, 'purchase')]).then(([sale, purchase]) => setTaxes({ sale, purchase }));
  }, [client, canEdit]);

  if (!client) return <Note>Sign in to Odoo to edit parts.</Note>;
  if (error) return <Message msg={{ text: error, bad: true }} />;
  if (!page || !form) return <Note>Reading the part…</Note>;

  const nextReorder = reorder && page.reorder ? { min: toNum(reorder.min) ?? page.reorder.min, max: toNum(reorder.max) ?? page.reorder.max } : undefined;
  const changed = Object.keys(productChanges(page.form, form, page.has)).length > 0 || (!!nextReorder && (nextReorder.min !== page.reorder!.min || nextReorder.max !== page.reorder!.max));
  const set = (patch: Partial<ProductForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const save = () =>
    run('save', async () => {
      const n = await saveProductPage(client, page, form, nextReorder);
      load();
      return `Saved ${n} change${n === 1 ? '' : 's'} in Odoo.`;
    });
  const discard = () => {
    setForm(page.form);
    setReorder(page.reorder ? { min: String(page.reorder.min), max: String(page.reorder.max) } : null);
  };
  const photo = () =>
    run('photo', async () => {
      const uri = await media!.takePhoto();
      if (!uri) return 'No photo taken.';
      const data = media!.photoDataUrl ? await media!.photoDataUrl(uri) : null;
      if (!data) throw new Error("Couldn't read the photo.");
      await setProductPhoto(client, productId, data);
      load();
      return 'Photo saved on the part in Odoo.';
    });

  return (
    <View style={{ gap: 10 }} testID="product-edit">
      <Title>{form.name || 'Part'}</Title>
      <Message msg={msg} testID="product-message" />
      {!canEdit ? <Note>You can look at this part. Changing it needs the Warehouse or management role.</Note> : null}
      {media && canEdit ? <Action label={busy === 'photo' ? 'Saving the photo…' : page.hasPhoto ? 'Take a new photo' : 'Take a photo'} disabled={busy !== null} onPress={photo} testID="product-photo" /> : null}
      <TextBox label="Name" value={form.name} onChange={(v) => set({ name: v })} testID="product-name" />
      <Row>
        <NumBox label="Sale price $" value={String(form.priceCents / 100)} onChange={(v) => set({ priceCents: toCents(v) ?? form.priceCents })} testID="product-price" />
        <NumBox label="Cost $" value={String(form.costCents / 100)} onChange={(v) => set({ costCents: toCents(v) ?? form.costCents })} testID="product-cost" />
      </Row>
      {canEdit && (taxes.sale.length > 0 || taxes.purchase.length > 0) ? (
        <View style={{ gap: 6 }} testID="product-taxes">
          {taxes.sale.length > 0 && page.has.has('taxes_id') ? (
            <>
              <TaxPicker title="Sales taxes (Odoo applies them)" choices={taxes.sale} values={form.salesTaxIds} onChange={(v) => set({ salesTaxIds: v })} testID="product-sales-taxes" />
            </>
          ) : null}
          {taxes.purchase.length > 0 && page.has.has('supplier_taxes_id') ? (
            <>
              <TaxPicker title="Purchase taxes" choices={taxes.purchase} values={form.purchaseTaxIds} onChange={(v) => set({ purchaseTaxIds: v })} testID="product-purchase-taxes" />
            </>
          ) : null}
        </View>
      ) : page.salesTaxes.length || page.purchaseTaxes.length ? (
        <Meta>{`Taxes as Odoo has them: sales ${page.salesTaxes.join(', ') || 'none'} · purchase ${page.purchaseTaxes.join(', ') || 'none'}.`}</Meta>
      ) : null}
      {cats.length > 0 ? <ChipRow options={cats.map((c) => ({ label: c.name, value: String(c.id) }))} value={String(form.categoryId ?? '')} onChange={(v) => set({ categoryId: Number(v) })} scroll testID="product-category" /> : page.categoryName ? <Meta>{`Category: ${page.categoryName}`}</Meta> : null}
      {page.has.has('description_sale') ? <TextBox label="Sales description" value={form.description} onChange={(v) => set({ description: v })} testID="product-description" /> : null}
      <TextBox label="Barcode" value={form.barcode} onChange={(v) => set({ barcode: v })} testID="product-barcode" />
      {page.has.has('sale_ok') ? (
        <Row>
          <Text style={{ flex: 1 }}>Can be sold</Text>
          <Switch value={form.canSell} onValueChange={(v) => set({ canSell: v })} testID="product-can-sell" />
        </Row>
      ) : null}
      {page.has.has('purchase_ok') ? (
        <Row>
          <Text style={{ flex: 1 }}>Can be bought</Text>
          <Switch value={form.canBuy} onValueChange={(v) => set({ canBuy: v })} testID="product-can-buy" />
        </Row>
      ) : null}
      {page.onHand !== null ? <Meta>{`On hand: ${page.onHand} (read only; counts change by receiving, using or counting)`}</Meta> : null}
      {reorder ? (
        <Row>
          <NumBox label="Min" value={reorder.min} onChange={(v) => setReorder({ ...reorder, min: v })} testID="product-min" />
          <NumBox label="Max" value={reorder.max} onChange={(v) => setReorder({ ...reorder, max: v })} testID="product-max" />
        </Row>
      ) : null}
      {page.templateId ? <VendorEditor templateId={page.templateId} rows={page.vendors} editable={canEdit} onChanged={load} /> : null}
      {canEdit ? (
        <Dock>
          <View style={{ flexDirection: 'row', gap: 8, padding: 8 }} testID="product-bar">
            <Action label="Discard" disabled={!changed || busy !== null} onPress={discard} testID="product-discard" grow />
            <Action primary label={busy === 'save' ? 'Saving…' : changed ? 'Save' : 'Nothing changed'} disabled={!changed || busy !== null} onPress={save} testID="product-save" grow />
          </View>
        </Dock>
      ) : null}
    </View>
  );
}

/** The chosen taxes in one line, with a Change button that opens the short list; many taxes never push the page down. */
function TaxPicker({ title, choices, values, onChange, testID }: { title: string; choices: TaxChoice[]; values: number[]; onChange: (v: number[]) => void; testID: string }) {
  const [open, setOpen] = useState(false);
  const chosen = choices.filter((t) => values.includes(t.id)).map((t) => t.name);
  return (
    <View style={{ gap: 6 }}>
      <Meta>{title}</Meta>
      <Row>
        <Text style={{ flex: 1 }} testID={`${testID}-chosen`}>{chosen.length ? chosen.join(', ') : 'None'}</Text>
        <Action label={open ? 'Done' : 'Change'} onPress={() => setOpen((o) => !o)} testID={`${testID}-change`} />
      </Row>
      {open ? <MultiChipRow options={choices.map((t) => ({ label: t.name, value: t.id }))} values={values} onChange={onChange} testID={testID} /> : null}
    </View>
  );
}
