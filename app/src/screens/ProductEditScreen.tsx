import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Action } from '../components/Buttons';
import { Message, Note, toCents, toNum, useRun } from '../components/Dept';
import { ExtraFields, hasAny } from '../components/ExtraFields';
import { Dock } from '../components/Page';
import { FormCard, InfoRow, LabeledNumber, LabeledText, Line, PickField, SaveBar, SegmentField, TabStrip, ToggleRow } from '../components/PartForm';
import { VendorEditor } from '../components/VendorEditor';
import { Choice, listAccounts, listCategories, listRoutes, listTaxes, listUoms, TaxChoice, ProductForm, productChanges, ProductOverview, ProductPage, readProductOverview, readProductPage, saveProductPage, setProductActive, setProductPhoto } from '../lib/odooProduct';
import { ChangeEntry, Extras, extraChanges, readChanges, readExtras, saveExtras, Val, Values } from '../lib/odooProductExtra';
import { useAttachments } from '../lib/useAttachments';
import { useDepartments } from '../lib/useDepartments';
import { colors } from '../theme';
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
  const [extras, setExtras] = useState<Extras | null>(null);
  const [xnow, setXnow] = useState<Values>({});
  const [log, setLog] = useState<ChangeEntry[] | null>(null);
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
        readExtras(client, productId).then((x) => {
          setExtras(x);
          setXnow(x.values);
        }, () => undefined);
        if (p.templateId) readChanges(client, p.templateId).then(setLog, () => setLog([]));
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
  const xChanges = extras ? extraChanges(extras.present, extras.values, xnow) : {};
  const changed = Object.keys(xChanges).length > 0 || Object.keys(productChanges(page.form, form, page.has)).length > 0 || (!!nextReorder && (nextReorder.min !== page.reorder!.min || nextReorder.max !== page.reorder!.max));
  const set = (patch: Partial<ProductForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const save = () =>
    run('save', async () => {
      const nx = await saveExtras(client, productId, xChanges);
      const n = nx + (await saveProductPage(client, page, form, nextReorder));
      load();
      return `Saved ${n} change${n === 1 ? '' : 's'} in Odoo.`;
    });
  const discard = () => {
    setForm(page.form);
    if (extras) setXnow(extras.values);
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

  const ro = !canEdit;
  const setX = (name: string, v: Val) => setXnow((x) => ({ ...x, [name]: v }));
  const xf = (t: 'general' | 'sales' | 'buy' | 'stock' | 'online' | 'notes') => (extras ? <ExtraFields tab={t} extras={extras} values={xnow} onChange={setX} editable={canEdit} /> : null);
  const tabs = TABS.filter((t) => (t.value === 'online' ? hasAny('online', extras) : true));
  const named = (list: { id: number; name: string }[]) => list.map((x) => ({ id: x.id, name: x.name }));
  return (
    <View style={{ gap: 14 }} testID="product-edit">
      <View style={{ gap: 2 }}>
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text }} testID="product-name-title">{form.name || 'Part'}</Text>
        {form.code ? <Text style={{ fontSize: 14, fontWeight: '600', color: colors.muted }}>{form.code}</Text> : null}
      </View>
      {!page.active ? <Note>This part is archived in Odoo. Old quotes and invoices keep it.</Note> : null}
      <Message msg={msg} testID="product-message" />
      {ro ? <Note>You can look at this part. Changing it needs the Warehouse or management role.</Note> : null}
      <TabStrip tabs={tabs} value={tab} onChange={setTab} testID="product-tabs" />
      {tab === 'overview' ? <Overview page={page} form={form} ov={ov} /> : null}
      {tab === 'general' ? (
        <View style={{ gap: 14 }} testID="product-tab-general">
          <FormCard title="The part">
            {media && canEdit ? <Action label={busy === 'photo' ? 'Saving the photo…' : page.hasPhoto ? 'Take a new photo' : 'Take a photo'} disabled={busy !== null} onPress={photo} testID="product-photo" /> : null}
            <LabeledText label="Name" value={form.name} onChange={(v) => set({ name: v })} testID="product-name" editable={!ro} />
            <LabeledText label="Internal reference" value={form.code} onChange={(v) => set({ code: v })} testID="product-code" editable={!ro} />
            <LabeledText label="Barcode" value={form.barcode} onChange={(v) => set({ barcode: v })} testID="product-barcode" editable={!ro} />
          </FormCard>
          <FormCard title="What kind">
            {page.has.has('type') ? <SegmentField label="Type" options={TYPES} value={form.type} onChange={(v) => set({ type: v })} testID="product-type" editable={!ro} /> : null}
            {cats.length > 0 ? (
              <PickField label="Category" options={named(cats)} values={form.categoryId ? [form.categoryId] : []} onChange={(v) => set({ categoryId: v[0] ?? null })} editable={canEdit} testID="product-category" />
            ) : page.categoryName ? <InfoRow label="Category" value={page.categoryName} /> : null}
            {page.has.has('uom_id') ? (
              lists.uoms.length > 0 && canEdit ? (
                <PickField label="Unit of measure" options={named(lists.uoms)} values={form.uomId ? [form.uomId] : []} onChange={(v) => set({ uomId: v[0] ?? null })} testID="product-uom" />
              ) : page.uomName ? <InfoRow label="Unit of measure" value={page.uomName} /> : null
            ) : null}
          </FormCard>
          {page.has.has('sale_ok') || page.has.has('purchase_ok') ? (
            <FormCard title="Where it can be used">
              {page.has.has('sale_ok') ? <ToggleRow label="Can be sold" value={form.canSell} onChange={(v) => set({ canSell: v })} testID="product-can-sell" editable={!ro} /> : null}
              {page.has.has('purchase_ok') ? <ToggleRow label="Can be bought" value={form.canBuy} onChange={(v) => set({ canBuy: v })} testID="product-can-buy" editable={!ro} /> : null}
            </FormCard>
          ) : null}
          {xf('general')}
        </View>
      ) : null}
      {tab === 'sales' ? (
        <View style={{ gap: 14 }} testID="product-tab-sales">
          <FormCard title="Price">
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><LabeledNumber label="Sale price" prefix="$" value={String(form.priceCents / 100)} onChange={(v) => set({ priceCents: toCents(v) ?? form.priceCents })} testID="product-price" editable={!ro} /></View>
              <View style={{ flex: 1 }}><LabeledNumber label="Cost" prefix="$" value={String(form.costCents / 100)} onChange={(v) => set({ costCents: toCents(v) ?? form.costCents })} testID="product-cost" editable={!ro} /></View>
            </View>
            {canEdit && taxes.sale.length > 0 && page.has.has('taxes_id') ? (
              <TaxPicker label="Sales taxes" hint="Odoo applies them to the quote." choices={taxes.sale} values={form.salesTaxIds} onChange={(v) => set({ salesTaxIds: v })} testID="product-sales-taxes" />
            ) : page.salesTaxes.length ? (
              <InfoRow label="Sales taxes (from Odoo)" value={page.salesTaxes.join(', ')} />
            ) : null}
          </FormCard>
          <FormCard title="On the quote">
            {page.has.has('description_sale') ? <LabeledText label="Sales description" hint="Shows on quotes." value={form.description} onChange={(v) => set({ description: v })} testID="product-description" editable={!ro} /> : null}
            {page.has.has('sale_delay') ? <LabeledNumber label="Customer lead time" suffix="days" value={String(form.leadDays)} onChange={(v) => set({ leadDays: toNum(v) ?? form.leadDays })} testID="product-lead" editable={!ro} /> : null}
          </FormCard>
          {page.has.has('property_account_income_id') && lists.income.length > 0 && canEdit ? (
            <FormCard title="Books">
              <PickField label="Income account" hint="Choose Not set to use the category's." clearLabel="Not set (use the category's)" options={named(lists.income)} values={form.incomeAccountId ? [form.incomeAccountId] : []} onChange={(v) => set({ incomeAccountId: v[0] ?? null })} testID="product-income" />
            </FormCard>
          ) : null}
          {xf('sales')}
        </View>
      ) : null}
      {tab === 'buy' ? (
        <View style={{ gap: 14 }} testID="product-tab-buy">
          <FormCard title="Buying">
            {canEdit && taxes.purchase.length > 0 && page.has.has('supplier_taxes_id') ? (
              <TaxPicker label="Purchase taxes" choices={taxes.purchase} values={form.purchaseTaxIds} onChange={(v) => set({ purchaseTaxIds: v })} testID="product-purchase-taxes" />
            ) : page.purchaseTaxes.length ? (
              <InfoRow label="Purchase taxes (from Odoo)" value={page.purchaseTaxes.join(', ')} />
            ) : null}
            {page.has.has('description_purchase') ? <LabeledText label="Description on purchase orders" value={form.purchaseNote} onChange={(v) => set({ purchaseNote: v })} testID="product-purchase-note" editable={!ro} /> : null}
            {page.has.has('property_account_expense_id') && lists.expense.length > 0 && canEdit ? (
              <PickField label="Expense account" hint="Choose Not set to use the category's." clearLabel="Not set (use the category's)" options={named(lists.expense)} values={form.expenseAccountId ? [form.expenseAccountId] : []} onChange={(v) => set({ expenseAccountId: v[0] ?? null })} testID="product-expense" />
            ) : null}
          </FormCard>
          {page.templateId ? <VendorEditor templateId={page.templateId} rows={page.vendors} editable={canEdit} onChanged={load} /> : null}
          {xf('buy')}
        </View>
      ) : null}
      {tab === 'stock' ? (
        <View style={{ gap: 14 }} testID="product-tab-stock">
          <FormCard title="Inventory">
            {page.has.has('is_storable') ? <ToggleRow label="Track inventory" value={form.storable} onChange={(v) => set({ storable: v })} testID="product-storable" editable={!ro} /> : null}
            {page.has.has('tracking') && form.storable ? <SegmentField label="Tracking" options={TRACKING} value={form.tracking} onChange={(v) => set({ tracking: v })} testID="product-tracking" editable={!ro} /> : null}
            {page.onHand !== null ? <InfoRow label="On hand" value={qty(page.onHand)} testID="product-on-hand" /> : null}
            {page.onHand !== null ? <Line muted>Counts change by receiving, using or counting, not here.</Line> : null}
          </FormCard>
          <FormCard title="Reordering">
            {reorder ? (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><LabeledNumber label="Reorder min" value={reorder.min} onChange={(v) => setReorder({ ...reorder, min: v })} testID="product-min" editable={!ro} /></View>
                <View style={{ flex: 1 }}><LabeledNumber label="Reorder max" value={reorder.max} onChange={(v) => setReorder({ ...reorder, max: v })} testID="product-max" editable={!ro} /></View>
              </View>
            ) : <Line muted>No reordering rule yet. Odoo's Inventory app makes one.</Line>}
            {page.has.has('route_ids') && lists.routes.length > 0 && canEdit ? <PickField label="Routes" multi options={named(lists.routes)} values={form.routeIds} onChange={(v) => set({ routeIds: v })} testID="product-routes" /> : null}
          </FormCard>
          {page.has.has('weight') || page.has.has('volume') ? (
            <FormCard title="Size">
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {page.has.has('weight') ? <View style={{ flex: 1 }}><LabeledNumber label="Weight" suffix="kg" value={String(form.weight)} onChange={(v) => set({ weight: toNum(v) ?? form.weight })} testID="product-weight" editable={!ro} /></View> : null}
                {page.has.has('volume') ? <View style={{ flex: 1 }}><LabeledNumber label="Volume" suffix="m³" value={String(form.volume)} onChange={(v) => set({ volume: toNum(v) ?? form.volume })} testID="product-volume" editable={!ro} /></View> : null}
              </View>
            </FormCard>
          ) : null}
          {xf('stock')}
        </View>
      ) : null}
      {tab === 'online' ? <View style={{ gap: 14 }} testID="product-tab-online">{xf('online')}</View> : null}
      {tab === 'changes' ? <Changes log={log} /> : null}
      {tab === 'notes' ? (
        <View style={{ gap: 14 }} testID="product-tab-notes">
          {page.has.has('description_picking') ? (
            <FormCard title="For the warehouse">
              <LabeledText label="Note for the person picking it" value={form.pickingNote} onChange={(v) => set({ pickingNote: v })} testID="product-picking-note" editable={!ro} />
            </FormCard>
          ) : null}
          {xf('notes')}
          {canEdit ? (
            <FormCard title="Archive">
              <Line muted>{page.active ? 'Archiving hides the part from new quotes. Old quotes and invoices keep it.' : 'This part is archived.'}</Line>
              <Action label={page.active ? 'Archive this part' : 'Bring this part back'} disabled={busy !== null} onPress={() => run('archive', async () => { await setProductActive(client, productId, !page.active); load(); return page.active ? 'Archived in Odoo. Old quotes and invoices keep it.' : 'Brought back.'; })} testID="product-archive" />
            </FormCard>
          ) : null}
        </View>
      ) : null}
      {canEdit ? (
        <Dock>
          <SaveBar changed={changed} busy={busy !== null} onDiscard={discard} onSave={save} />
        </Dock>
      ) : null}
    </View>
  );
}

type Tab = 'overview' | 'general' | 'sales' | 'buy' | 'stock' | 'online' | 'notes' | 'changes';
const TABS: { label: string; value: Tab }[] = [
  { label: 'Overview', value: 'overview' },
  { label: 'General', value: 'general' },
  { label: 'Sales', value: 'sales' },
  { label: 'Buy', value: 'buy' },
  { label: 'Stock', value: 'stock' },
  { label: 'Online', value: 'online' },
  { label: 'Notes', value: 'notes' },
  { label: 'Changes', value: 'changes' },
];
const TYPES = [{ label: 'Goods', value: 'consu' }, { label: 'Service', value: 'service' }, { label: 'Combo', value: 'combo' }];
const TRACKING = [{ label: 'Quantity', value: 'none' }, { label: 'Lots', value: 'lot' }, { label: 'Serials', value: 'serial' }];

const qty = (n: number | null) => (n === null ? '–' : String(Math.round(n * 100) / 100));
const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/** Everything Odoo tells us about the part, read only. Anything Odoo can't give is left out. */
function Overview({ page, form, ov }: { page: ProductPage; form: ProductForm; ov: ProductOverview | null }) {
  const margin = form.priceCents > 0 ? `${Math.round(((form.priceCents - form.costCents) / form.priceCents) * 100)}%` : '–';
  return (
    <View style={{ gap: 14 }} testID="product-tab-overview">
      <FormCard title="Price">
        <InfoRow label="Type" value={`${form.type === 'service' ? 'Service' : form.type === 'combo' ? 'Combo' : 'Goods'}${page.categoryName ? ` · ${page.categoryName}` : ''}`} />
        <InfoRow label="Sells for" value={usd(form.priceCents)} />
        <InfoRow label="Costs" value={usd(form.costCents)} />
        <InfoRow label="Margin" value={margin} />
        {form.barcode ? <InfoRow label="Barcode" value={form.barcode} /> : null}
      </FormCard>
      {ov && (ov.onHand !== null || ov.sold !== null) ? (
        <FormCard title="Stock and sales" testID="product-ov-numbers">
          <InfoRow label="On hand" value={qty(ov.onHand)} />
          <InfoRow label="Free" value={qty(ov.free)} />
          <InfoRow label="Incoming" value={qty(ov.incoming)} />
          <InfoRow label="Outgoing" value={qty(ov.outgoing)} />
          <InfoRow label="Forecast" value={qty(ov.forecast)} />
          <InfoRow label="Sold" value={qty(ov.sold)} />
          <InfoRow label="Bought" value={qty(ov.bought)} />
          {form.storable && page.reorder ? <InfoRow label="Reorder" value={`at ${page.reorder.min}, up to ${page.reorder.max}`} /> : null}
        </FormCard>
      ) : null}
      {ov && ov.locations.length > 0 ? (
        <FormCard title="Where it sits">
          {ov.locations.map((l) => <InfoRow key={l.name} label={l.name} value={qty(l.qty)} />)}
        </FormCard>
      ) : null}
      {page.vendors.length > 0 ? (
        <FormCard title="Vendors">
          {page.vendors.map((v) => <InfoRow key={v.id} label={v.vendor} value={usd(v.priceCents)} />)}
        </FormCard>
      ) : null}
      {ov && ov.moves.length > 0 ? (
        <FormCard title="Recent stock moves" testID="product-ov-moves">
          {ov.moves.map((m, i) => <Line key={i}>{`${m.date} · ${qty(m.qty)} · ${m.from} → ${m.to}`}</Line>)}
        </FormCard>
      ) : null}
      {ov && ov.templates.length > 0 ? (
        <FormCard title="Used on quote templates">
          <Line>{ov.templates.join(', ')}</Line>
        </FormCard>
      ) : null}
    </View>
  );
}

/** The chosen taxes in one readable line, with a Change button that opens the short list. */
function TaxPicker({ label, hint, choices, values, onChange, testID }: { label: string; hint?: string; choices: TaxChoice[]; values: number[]; onChange: (v: number[]) => void; testID: string }) {
  return <PickField label={label} hint={hint} multi noneLabel="No tax" options={choices.map((t) => ({ id: t.id, name: t.name }))} values={values} onChange={onChange} testID={testID} />;
}

/** Odoo's own history of the part: who changed what, newest first. */
function Changes({ log }: { log: ChangeEntry[] | null }) {
  if (log === null) return <Note>Reading the history…</Note>;
  if (log.length === 0) return <FormCard title="Changes" testID="product-tab-changes"><Line muted>Odoo has no history on this part yet.</Line></FormCard>;
  return (
    <View style={{ gap: 14 }} testID="product-tab-changes">
      {log.map((e) => (
        <FormCard key={e.id} title={`${e.date}${e.who ? ` · ${e.who}` : ''}`}>
          {e.text ? <Line>{e.text}</Line> : null}
          {e.lines.map((l, i) => <InfoRow key={i} label={l.field} value={`${l.from || 'empty'} → ${l.to || 'empty'}`} />)}
        </FormCard>
      ))}
    </View>
  );
}
