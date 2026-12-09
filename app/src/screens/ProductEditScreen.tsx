import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { Text } from '../components/AppText';
import { Action } from '../components/Buttons';
import { ChipRow, MultiChipRow } from '../components/controls';
import { Card, Message, Meta, Note, NumBox, Row, TextBox, Title, toCents, toNum, useRun } from '../components/Dept';
import { Dock } from '../components/Page';
import { VendorEditor } from '../components/VendorEditor';
import { Choice, listAccounts, listCategories, listRoutes, listTaxes, listUoms, TaxChoice, ProductForm, productChanges, ProductOverview, ProductPage, readProductOverview, readProductPage, saveProductPage, setProductActive, setProductPhoto } from '../lib/odooProduct';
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
  const [tab, setTab] = useState<Tab>('overview');
  const [ov, setOv] = useState<ProductOverview | null>(null);
  const [lists, setLists] = useState<{ uoms: Choice[]; routes: Choice[]; income: Choice[]; expense: Choice[] }>({ uoms: [], routes: [], income: [], expense: [] });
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
    Promise.all([listUoms(client), listRoutes(client), listAccounts(client, 'income'), listAccounts(client, 'expense')]).then(([uoms, routes, income, expense]) => setLists({ uoms, routes, income, expense }));
  }, [client, canEdit]);
  useEffect(() => {
    if (client) readProductOverview(client, productId).then(setOv, () => undefined);
  }, [client, productId, page]);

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
      {!page.active ? <Note>This part is archived in Odoo. Old quotes and invoices keep it.</Note> : null}
      <Message msg={msg} testID="product-message" />
      {!canEdit ? <Note>You can look at this part. Changing it needs the Warehouse or management role.</Note> : null}
      <ChipRow options={TABS} value={tab} onChange={setTab} fit testID="product-tabs" />
      {tab === 'overview' ? <Overview page={page} form={form} ov={ov} /> : null}
      {tab === 'general' ? (
        <View style={{ gap: 10 }} testID="product-tab-general">
          {media && canEdit ? <Action label={busy === 'photo' ? 'Saving the photo…' : page.hasPhoto ? 'Take a new photo' : 'Take a photo'} disabled={busy !== null} onPress={photo} testID="product-photo" /> : null}
          <TextBox label="Name" value={form.name} onChange={(v) => set({ name: v })} testID="product-name" />
          <TextBox label="Internal reference" value={form.code} onChange={(v) => set({ code: v })} testID="product-code" />
          <TextBox label="Barcode" value={form.barcode} onChange={(v) => set({ barcode: v })} testID="product-barcode" />
          {page.has.has('type') ? <><Meta>Type</Meta><ChipRow options={TYPES} value={form.type} onChange={(v) => set({ type: v })} fit testID="product-type" /></> : null}
          {cats.length > 0 ? <><Meta>Category</Meta><ChipRow options={cats.map((c) => ({ label: c.name, value: String(c.id) }))} value={String(form.categoryId ?? '')} onChange={(v) => set({ categoryId: Number(v) })} scroll testID="product-category" /></> : page.categoryName ? <Meta>{`Category: ${page.categoryName}`}</Meta> : null}
          {page.has.has('uom_id') ? (lists.uoms.length > 0 && canEdit ? <><Meta>Unit of measure</Meta><ChipRow options={lists.uoms.map((u) => ({ label: u.name, value: String(u.id) }))} value={String(form.uomId ?? '')} onChange={(v) => set({ uomId: Number(v) })} scroll testID="product-uom" /></> : page.uomName ? <Meta>{`Unit of measure: ${page.uomName}`}</Meta> : null) : null}
          {page.has.has('sale_ok') ? <Toggle label="Can be sold" value={form.canSell} onChange={(v) => set({ canSell: v })} testID="product-can-sell" /> : null}
          {page.has.has('purchase_ok') ? <Toggle label="Can be bought" value={form.canBuy} onChange={(v) => set({ canBuy: v })} testID="product-can-buy" /> : null}
        </View>
      ) : null}
      {tab === 'sales' ? (
        <View style={{ gap: 10 }} testID="product-tab-sales">
          <Row>
            <NumBox label="Sale price $" value={String(form.priceCents / 100)} onChange={(v) => set({ priceCents: toCents(v) ?? form.priceCents })} testID="product-price" />
            <NumBox label="Cost $" value={String(form.costCents / 100)} onChange={(v) => set({ costCents: toCents(v) ?? form.costCents })} testID="product-cost" />
          </Row>
          {canEdit && taxes.sale.length > 0 && page.has.has('taxes_id') ? (
            <TaxPicker title="Sales taxes (Odoo applies them)" choices={taxes.sale} values={form.salesTaxIds} onChange={(v) => set({ salesTaxIds: v })} testID="product-sales-taxes" />
          ) : page.salesTaxes.length ? (
            <Meta>{`Sales taxes as Odoo has them: ${page.salesTaxes.join(', ')}.`}</Meta>
          ) : null}
          {page.has.has('description_sale') ? <TextBox label="Sales description (shows on quotes)" value={form.description} onChange={(v) => set({ description: v })} testID="product-description" /> : null}
          {page.has.has('sale_delay') ? <NumBox label="Customer lead time (days)" value={String(form.leadDays)} onChange={(v) => set({ leadDays: toNum(v) ?? form.leadDays })} testID="product-lead" width={140} /> : null}
          {page.has.has('property_account_income_id') && lists.income.length > 0 && canEdit ? <><Meta>Income account (blank uses the category's)</Meta><ChipRow options={lists.income.map((a) => ({ label: a.name, value: String(a.id) }))} value={String(form.incomeAccountId ?? '')} onChange={(v) => set({ incomeAccountId: Number(v) })} scroll testID="product-income" /></> : null}
        </View>
      ) : null}
      {tab === 'buy' ? (
        <View style={{ gap: 10 }} testID="product-tab-buy">
          {canEdit && taxes.purchase.length > 0 && page.has.has('supplier_taxes_id') ? (
            <TaxPicker title="Purchase taxes" choices={taxes.purchase} values={form.purchaseTaxIds} onChange={(v) => set({ purchaseTaxIds: v })} testID="product-purchase-taxes" />
          ) : page.purchaseTaxes.length ? (
            <Meta>{`Purchase taxes as Odoo has them: ${page.purchaseTaxes.join(', ')}.`}</Meta>
          ) : null}
          {page.has.has('description_purchase') ? <TextBox label="Description on purchase orders" value={form.purchaseNote} onChange={(v) => set({ purchaseNote: v })} testID="product-purchase-note" /> : null}
          {page.has.has('property_account_expense_id') && lists.expense.length > 0 && canEdit ? <><Meta>Expense account (blank uses the category's)</Meta><ChipRow options={lists.expense.map((a) => ({ label: a.name, value: String(a.id) }))} value={String(form.expenseAccountId ?? '')} onChange={(v) => set({ expenseAccountId: Number(v) })} scroll testID="product-expense" /></> : null}
          {page.templateId ? <VendorEditor templateId={page.templateId} rows={page.vendors} editable={canEdit} onChanged={load} /> : null}
        </View>
      ) : null}
      {tab === 'stock' ? (
        <View style={{ gap: 10 }} testID="product-tab-stock">
          {page.has.has('is_storable') ? <Toggle label="Track inventory" value={form.storable} onChange={(v) => set({ storable: v })} testID="product-storable" /> : null}
          {page.has.has('tracking') && form.storable ? <><Meta>Tracking</Meta><ChipRow options={TRACKING} value={form.tracking} onChange={(v) => set({ tracking: v })} fit testID="product-tracking" /></> : null}
          {page.onHand !== null ? <Meta>{`On hand: ${page.onHand} (read only; counts change by receiving, using or counting)`}</Meta> : null}
          {reorder ? (
            <Row>
              <NumBox label="Reorder min" value={reorder.min} onChange={(v) => setReorder({ ...reorder, min: v })} testID="product-min" />
              <NumBox label="Reorder max" value={reorder.max} onChange={(v) => setReorder({ ...reorder, max: v })} testID="product-max" />
            </Row>
          ) : <Meta>No reordering rule yet. Odoo's Inventory app makes one.</Meta>}
          {page.has.has('route_ids') && lists.routes.length > 0 && canEdit ? <><Meta>Routes</Meta><MultiChipRow options={lists.routes.map((r) => ({ label: r.name, value: r.id }))} values={form.routeIds} onChange={(v) => set({ routeIds: v })} testID="product-routes" /></> : null}
          <Meta>Weight (kg) and volume (m³)</Meta>
          <Row>
            {page.has.has('weight') ? <NumBox label="Weight (kg)" value={String(form.weight)} onChange={(v) => set({ weight: toNum(v) ?? form.weight })} testID="product-weight" /> : null}
            {page.has.has('volume') ? <NumBox label="Volume (m³)" value={String(form.volume)} onChange={(v) => set({ volume: toNum(v) ?? form.volume })} testID="product-volume" /> : null}
          </Row>
        </View>
      ) : null}
      {tab === 'notes' ? (
        <View style={{ gap: 10 }} testID="product-tab-notes">
          {page.has.has('description_picking') ? <TextBox label="Note for the person picking it" value={form.pickingNote} onChange={(v) => set({ pickingNote: v })} testID="product-picking-note" /> : null}
          {canEdit ? <Action label={page.active ? 'Archive this part' : 'Bring this part back'} disabled={busy !== null} onPress={() => run('archive', async () => { await setProductActive(client, productId, !page.active); load(); return page.active ? 'Archived in Odoo. Old quotes and invoices keep it.' : 'Brought back.'; })} testID="product-archive" /> : null}
        </View>
      ) : null}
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

type Tab = 'overview' | 'general' | 'sales' | 'buy' | 'stock' | 'notes';
const TABS: { label: string; value: Tab }[] = [
  { label: 'Overview', value: 'overview' },
  { label: 'General', value: 'general' },
  { label: 'Sales', value: 'sales' },
  { label: 'Buy', value: 'buy' },
  { label: 'Stock', value: 'stock' },
  { label: 'Notes', value: 'notes' },
];
const TYPES = [{ label: 'Goods', value: 'consu' }, { label: 'Service', value: 'service' }, { label: 'Combo', value: 'combo' }];
const TRACKING = [{ label: 'Quantity', value: 'none' }, { label: 'Lots', value: 'lot' }, { label: 'Serials', value: 'serial' }];

function Toggle({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID: string }) {
  return (
    <Row>
      <Text style={{ flex: 1 }}>{label}</Text>
      <Switch value={value} onValueChange={onChange} testID={testID} />
    </Row>
  );
}

const qty = (n: number | null) => (n === null ? '–' : String(Math.round(n * 100) / 100));

/** Everything Odoo tells us about the part, read only. Anything Odoo can't give is left out. */
function Overview({ page, form, ov }: { page: ProductPage; form: ProductForm; ov: ProductOverview | null }) {
  return (
    <View style={{ gap: 10 }} testID="product-tab-overview">
      <Card>
        <Meta>{`${form.type === 'service' ? 'Service' : form.type === 'combo' ? 'Combo' : 'Goods'}${page.categoryName ? ` · ${page.categoryName}` : ''}${form.code ? ` · ${form.code}` : ''}${form.barcode ? ` · barcode ${form.barcode}` : ''}`}</Meta>
        <Text>{`Sells for $${(form.priceCents / 100).toFixed(2)}, costs $${(form.costCents / 100).toFixed(2)}${form.priceCents > 0 ? ` (margin ${Math.round(((form.priceCents - form.costCents) / form.priceCents) * 100)}%)` : ''}`}</Text>
      </Card>
      {ov && (ov.onHand !== null || ov.sold !== null) ? (
        <Card testID="product-ov-numbers">
          <Meta>Stock and sales</Meta>
          <Text>{`On hand ${qty(ov.onHand)} · free ${qty(ov.free)} · incoming ${qty(ov.incoming)} · outgoing ${qty(ov.outgoing)} · forecast ${qty(ov.forecast)}`}</Text>
          <Text>{`Sold ${qty(ov.sold)} · bought ${qty(ov.bought)}`}</Text>
          {form.storable && page.reorder ? <Text>{`Reorder at ${page.reorder.min}, up to ${page.reorder.max}`}</Text> : null}
        </Card>
      ) : null}
      {ov && ov.locations.length > 0 ? (
        <Card>
          <Meta>Where it sits</Meta>
          {ov.locations.map((l) => <Text key={l.name}>{`${l.name}: ${qty(l.qty)}`}</Text>)}
        </Card>
      ) : null}
      {page.vendors.length > 0 ? (
        <Card>
          <Meta>Vendors</Meta>
          {page.vendors.map((v) => <Text key={v.id}>{`${v.vendor}: $${(v.priceCents / 100).toFixed(2)}`}</Text>)}
        </Card>
      ) : null}
      {ov && ov.moves.length > 0 ? (
        <Card testID="product-ov-moves">
          <Meta>Recent stock moves</Meta>
          {ov.moves.map((m, i) => <Text key={i}>{`${m.date} · ${qty(m.qty)} · ${m.from} → ${m.to}`}</Text>)}
        </Card>
      ) : null}
      {ov && ov.templates.length > 0 ? (
        <Card>
          <Meta>Used on quote templates</Meta>
          <Text>{ov.templates.join(', ')}</Text>
        </Card>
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
