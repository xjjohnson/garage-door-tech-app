/**
 * The Odoo setup check: what this version of the app needs in Odoo, each
 * marked found or missing with how to fix it. It only reads; nothing in Odoo
 * is changed. Kept free of React so it can be tested with a fake Odoo.
 */
import { addonInfo, addonLine, refreshAddon } from './addonStatus';
import { FSM_SWITCHES, readSwitch } from './setupFix';
import type { FixId } from './setupFix';
import type { OdooSession } from './odoo';
import { recurringSupport } from './odooRecurring';
import { warrantyFieldsIn } from './odooEquipment';
import { closeRules } from './odooCloseRules';
import { saleRecurringOn } from './odooPlanSales';

/** `info`: optional and not there; it is not counted as something to look at. */
export type CheckState = 'ok' | 'missing' | 'warn' | 'info';

export interface CheckResult {
  id: string;
  label: string;
  state: CheckState;
  /** What was found. */
  detail: string;
  /** How to fix it, when it isn't ok. */
  fix?: string;
  /** Set when an administrator can fix this row with one tap (see setupFix.ts). */
  fixId?: FixId;
}

/** Just enough of OdooClient for the checks, so tests can pass a fake. */
export interface CheckClient {
  session: Pick<OdooSession, 'kind' | 'me' | 'apps' | 'name'> & { uid?: number };
  call(model: string, method: string, args: unknown[], kwargs?: Record<string, unknown>): Promise<unknown>;
  /** The Odoo server's version text, when the client can ask for it. */
  serverVersion?: () => Promise<string | null>;
}

async function count(c: CheckClient, model: string, domain: unknown[] = []): Promise<number | null> {
  try {
    const n = await c.call(model, 'search_count', [domain]);
    return typeof n === 'number' ? n : null;
  } catch {
    // Missing app, or this user can't read it.
    return null;
  }
}

/** True when the model exists and this user can read it. */
async function hasModel(c: CheckClient, model: string): Promise<boolean> {
  try {
    const f = await c.call(model, 'fields_get', [], { attributes: ['type'] });
    return !!f && typeof f === 'object';
  } catch {
    return false;
  }
}

/** Whether the user is in an Odoo group (true or false), or null when it can't be checked. */
async function hasGroup(c: CheckClient, uid: number | undefined, group: string): Promise<boolean | null> {
  if (!uid) return null;
  try {
    const r = await c.call('res.users', 'has_group', [[uid], group]);
    return typeof r === 'boolean' ? r : null;
  } catch {
    return null;
  }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export async function runSetupCheck(c: CheckClient | null): Promise<CheckResult[]> {
  if (!c) {
    return [{ id: 'signin', label: 'Signed in to Odoo', state: 'missing', detail: 'Not signed in.', fix: 'Tools > Team (Odoo), and sign in with your email and an API key.' }];
  }
  const s = c.session;
  const out: CheckResult[] = [{ id: 'signin', label: 'Signed in to Odoo', state: 'ok', detail: `As ${s.name || 'you'}.` }];

  // The app is built for Odoo 19: say which one this is, and warn when it is another.
  const version = c.serverVersion ? await c.serverVersion().catch(() => null) : null;
  if (version) {
    const major = parseInt(version, 10);
    out.push(major === 19 ? { id: 'version', label: 'Odoo version', state: 'ok', detail: `Odoo ${version}.` } : { id: 'version', label: 'Odoo version', state: 'warn', detail: `Odoo ${version}.`, fix: 'The app is built and tested on Odoo 19. Other versions may show missing or wrong data.' });
  }

  // The optional FS Crew add-on: informational when it isn't there; a warning when it and the app don't fit.
  // Ask again now, so a stale answer from before the add-on was turned on (or another database) can't show here.
  await refreshAddon(c).catch(() => undefined);
  const addon = addonInfo();
  const line = addonLine(addon);
  out.push({
    id: 'addon',
    label: 'FS Crew add-on',
    state: line.state === 'warn' ? 'warn' : line.state === 'info' ? 'info' : 'ok',
    detail: line.text,
    ...(addon.state === 'absent' ? { fix: 'Only if you want it: in Odoo, open Apps (in the same database this phone is signed in to, shown on the Developer screen), search FS Crew and press Activate. Settings > FS Crew showing a version only means the files are on the server.' } : addon.state === 'old' ? { fix: 'In Odoo, Settings > FS Crew > Update now, then sign in again on the phone.' } : addon.state === 'newer' ? { fix: 'Update the phone app so it understands this add-on.' } : {}),
  });

  out.push(
    s.kind === 'oca'
      ? { id: 'fsm', label: 'Field Service', state: 'ok', detail: 'Field Service orders found.' }
      : s.kind === 'task'
        ? { id: 'fsm', label: 'Field Service', state: 'warn', detail: 'Using Project tasks for jobs.', fix: 'Install the community Field Service app (fieldservice) so jobs become Field Service orders.' }
        : { id: 'fsm', label: 'Field Service', state: 'missing', detail: 'No Field Service or Project app.', fix: 'In Odoo, Apps > install Field Service (the OCA fieldservice module).' },
  );

  if (s.kind === 'oca') {
    out.push(
      s.me > 0
        ? { id: 'worker', label: 'You are a Field Service worker', state: 'ok', detail: 'Jobs can be given to you.' }
        : { id: 'worker', label: 'You are a Field Service worker', state: 'missing', detail: 'Your user has no worker record.', fix: 'Open your own contact (Settings > Users > you > Contact), tick "Is a FS Worker" on its Field Service tab, then sign in again.', fixId: 'worker' },
    );
  }

  out.push(
    s.apps.sales
      ? { id: 'sales', label: 'Sales', state: 'ok', detail: 'Quotes can go to Odoo.' }
      : { id: 'sales', label: 'Sales', state: 'missing', detail: 'Sales app not found.', fix: 'In Odoo, Apps > install Sales.' },
  );

  if (s.apps.sales) {
    // Quick discounts put a percent on Odoo's line discount; Odoo hides that column until the setting is on.
    const discounts = await hasGroup(c, s.uid, 'sale.group_discount_per_so_line');
    out.push(
      discounts === true
        ? { id: 'discounts', label: 'Discounts on quotations', state: 'ok', detail: 'Line discounts are turned on.' }
        : discounts === false
          ? { id: 'discounts', label: 'Discounts on quotations', state: 'warn', detail: 'Discounts are turned off in Odoo Sales.', fix: 'Sales > Configuration > Settings > Pricing > turn on Discounts. Quick discounts still save, but Odoo will not show the Disc.% column until it is on.', fixId: 'discounts' }
          : { id: 'discounts', label: 'Discounts on quotations', state: 'warn', detail: "Can't check the Discounts setting.", fix: 'In Odoo, Sales > Configuration > Settings > Pricing, make sure Discounts is on.' },
    );
    const n = await count(c, 'sale.order.template', [['active', '=', true]]);
    out.push(
      n === null
        ? { id: 'templates', label: 'Quotation templates', state: 'missing', detail: 'Templates are turned off.', fix: 'Sales > Configuration > Settings > turn on Quotation Templates.' }
        : n > 0
          ? { id: 'templates', label: 'Quotation templates', state: 'ok', detail: `${plural(n, 'template')}.` }
          : { id: 'templates', label: 'Quotation templates', state: 'warn', detail: 'None yet.', fix: 'Sales > Configuration > Quotation Templates. The good/better/best quotes are built from these.', fixId: 'templates' },
    );
  }

  out.push(
    s.apps.invoicing
      ? { id: 'invoicing', label: 'Invoicing', state: 'ok', detail: 'Invoices and payments can go to Odoo.' }
      : { id: 'invoicing', label: 'Invoicing', state: 'missing', detail: 'Invoicing app not found.', fix: 'In Odoo, Apps > install Invoicing.' },
  );

  if (s.kind === 'oca') {
    const r = await recurringSupport(c as never).catch(() => ({ repeats: false, agreements: false }));
    out.push(
      r.repeats
        ? { id: 'recurring', label: 'Repeating visits', state: 'ok', detail: 'Field Service Recurring found.' }
        : { id: 'recurring', label: 'Repeating visits', state: 'warn', detail: 'Field Service Recurring not found.', fix: 'In Odoo, Apps > install Field Service Recurring (fieldservice_recurring) for yearly tune-ups and repeating visits.' },
      r.agreements
        ? { id: 'agreements', label: 'Service agreements', state: 'ok', detail: 'Agreements found.' }
        : { id: 'agreements', label: 'Service agreements', state: 'warn', detail: 'Agreement app not found.', fix: 'In Odoo, Apps > install Agreement (agreement, from OCA/agreement 19.0, not OCA/contract) for service agreements.' },
    );
    out.push(...(await fsmSwitchRows(c)));
    out.push(...(await ocaExtras(c)));
    out.push(...(await ocaCore(c)));
  }

  const [survey, attendance, equipmentFields] = await Promise.all([
    hasModel(c, 'survey.survey'),
    hasModel(c, 'hr.attendance'),
    s.kind === 'oca' ? (c.call('fsm.equipment', 'fields_get', [], { attributes: ['type', 'readonly'] }).catch(() => null) as Promise<Record<string, { type?: string; readonly?: boolean }> | null>) : Promise.resolve(null),
  ]);
  const equipment = s.kind !== 'oca' || (!!equipmentFields && typeof equipmentFields === 'object');
  out.push(
    survey
      ? { id: 'surveys', label: 'Surveys (inspections)', state: 'ok', detail: 'Survey app found.' }
      : { id: 'surveys', label: 'Surveys (inspections)', state: 'warn', detail: 'Survey app not found.', fix: 'In Odoo, Apps > install Surveys so inspections can be saved there.' },
  );
  if (s.kind === 'oca') {
    out.push(
      equipment
        ? { id: 'equipment', label: 'Equipment (doors and openers)', state: 'ok', detail: 'Field Service Equipment found.' }
        : { id: 'equipment', label: 'Equipment (doors and openers)', state: 'warn', detail: 'Field Service Equipment not found.', fix: 'In Odoo, Apps > install Field Service Equipment Stock (fieldservice_equipment_stock) so doors and openers are tracked.' },
      equipment && equipmentFields && 'lot_id' in equipmentFields && 'product_id' in equipmentFields
        ? { id: 'equipmentstock', label: 'Equipment product and serial', state: 'ok', detail: 'Field Service Equipment Stock found.' }
        : { id: 'equipmentstock', label: 'Equipment product and serial', state: 'warn', detail: 'Equipment has no product or serial number field.', fix: 'In Odoo, Apps > install Field Service Equipment Stock (fieldservice_equipment_stock) so a part sold becomes equipment with its serial.' },
    );
  }
  if (s.kind === 'oca' && equipment && equipmentFields) {
    const addonOn = addon.state === 'ok';
    const w = warrantyFieldsIn(equipmentFields);
    out.push(
      w.partsEnd
        ? { id: 'warranty', label: 'Warranty on equipment', state: 'ok', detail: 'Parts warranty end date found (Field Service Equipment Warranty).' }
        : { id: 'warranty', label: 'Warranty on equipment', state: 'warn', detail: 'Parts warranty end date not found. Warranty is saved in the equipment notes only.', fix: 'In Odoo, copy OCA product_warranty (from OCA/rma, 19.0) and then install Field Service Equipment Warranty (fieldservice_equipment_warranty). The app does not install anything.' },
      w.laborEnd
        ? { id: 'laborend', label: 'Labor warranty end date', state: 'ok', detail: 'FS Crew add-on labor end date found.' }
        : addonOn
          ? { id: 'laborend', label: 'Labor warranty end date', state: 'warn', detail: 'Labor end date not found. The labor end is kept in the equipment notes only.', fix: 'The add-on is on, but its Field Service part is not. In Odoo, Apps > FS Crew - Field Service link (fs_crew_fsm) > Activate. It needs Field Service Vehicle and Inventory installed first.' }
          : { id: 'laborend', label: 'Labor warranty end date', state: 'info', detail: 'Needs the optional FS Crew add-on. The labor end is kept in the equipment notes only.' },
    );
  }
  if (s.kind === 'oca') {
    const vf = (await c.call('fsm.vehicle', 'fields_get', [], { attributes: ['type', 'relation'] }).catch(() => null)) as Record<string, unknown> | null;
    const linked = !!vf && 'inventory_location_id' in vf;
    const addonOn = addon.state === 'ok';
    out.push(
      linked
        ? { id: 'vehiclelink', label: 'Truck stock link', state: 'ok', detail: 'Each vehicle can point to its stock location.' }
        : addonOn && vf
          ? { id: 'vehiclelink', label: 'Truck stock link', state: 'warn', detail: 'Vehicles have no stock location field. The app finds a truck by its name instead.', fix: 'In Odoo, Apps > FS Crew - Field Service link (fs_crew_fsm) > Activate. It needs Field Service Vehicle (fieldservice_vehicle) and Inventory installed first.' }
          : { id: 'vehiclelink', label: 'Truck stock link', state: 'info', detail: 'Optional. The app finds a truck by its name instead.' },
    );
  }
  out.push(
    attendance
      ? { id: 'attendance', label: 'Attendance (time clock)', state: 'ok', detail: 'Attendances app found.' }
      : { id: 'attendance', label: 'Attendance (time clock)', state: 'warn', detail: 'Attendances app not found.', fix: 'In Odoo, Apps > install Attendances so the time clock saves there.' },
  );

  // The Dispatch area: who is out (Time Off) and the Dispatcher group. Only reads; nothing is turned on for you.
  const [timeOff, dispatcher] = await Promise.all([hasModel(c, 'hr.leave'), hasGroup(c, s.uid, 'fieldservice.group_fsm_dispatcher')]);
  out.push(
    timeOff
      ? { id: 'timeoff', label: 'Time Off (who is out)', state: 'ok', detail: 'Time Off app found.' }
      : { id: 'timeoff', label: 'Time Off (who is out)', state: 'warn', detail: 'Time Off app not found.', fix: 'In Odoo, Apps > install Time Off so Dispatch can show who is out. Dispatch works without it.' },
    dispatcher === null
      ? { id: 'dispatcher', label: 'Dispatcher role', state: 'warn', detail: "Can't check the Dispatcher group.", fix: 'In Odoo, Settings > Users, give each dispatcher the Field Service Dispatcher access. The owner already has Dispatch.' }
      : { id: 'dispatcher', label: 'Dispatcher role', state: 'ok', detail: dispatcher ? 'You are in the Field Service Dispatcher group.' : 'Dispatcher group found. You are not in it; the owner still sees Dispatch.' },
  );

  // The Office and Sales areas: the two Administrator groups, activities (to-dos) and the job-to-order link. Only reads.
  const [billing, salesAdmin, activities, fsmFields, trackFields] = await Promise.all([
    hasGroup(c, s.uid, 'account.group_account_manager'),
    hasGroup(c, s.uid, 'sales_team.group_sale_manager'),
    hasModel(c, 'mail.activity'),
    c.call('fsm.order', 'fields_get', [], { attributes: ['type'] }).catch(() => null) as Promise<Record<string, unknown> | null>,
    c.call('mail.tracking.email', 'fields_get', [], { attributes: ['type'] }).catch(() => null) as Promise<Record<string, unknown> | null>,
  ]);
  const groupLine = (id: string, label: string, group: string, who: string, v: boolean | null): CheckResult =>
    v === null
      ? { id, label, state: 'warn', detail: `Can't check the ${group} group.`, fix: `In Odoo, Settings > Users, give each ${who} the ${group} access. The owner already has it.` }
      : { id, label, state: 'ok', detail: v ? `You are in the ${group} group.` : `${group} group found. You are not in it; the owner still sees this area.` };
  out.push(
    groupLine('officerole', 'Office role', 'Billing Administrator', 'office person', billing),
    groupLine('salesrole', 'Sales role', 'Sales Administrator', 'salesperson', salesAdmin),
    activities
      ? { id: 'activities', label: 'To-dos (activities)', state: 'ok', detail: 'Activities found.' }
      : { id: 'activities', label: 'To-dos (activities)', state: 'warn', detail: 'Activities not found.', fix: 'Follow-ups, complaints and repair reminders are Odoo to-dos. Install Discuss (mail) in Odoo.' },
    trackFields && 'mail_message_id' in trackFields
      ? { id: 'mailtracking', label: 'Email opened tracking', state: 'ok', detail: 'Mail Tracking found.' }
      : { id: 'mailtracking', label: 'Email opened tracking', state: 'warn', detail: 'Odoo does not record when emails are opened.', fix: 'Office > Invoices sent, not opened needs the Mail Tracking add-on in Odoo. Everything else works without it.' },
    fsmFields && ('sale_id' in fsmFields || 'sale_order_id' in fsmFields)
      ? { id: 'fsmsale', label: 'Jobs linked to orders', state: 'ok', detail: 'Field Service Sale link found.' }
      : { id: 'fsmsale', label: 'Jobs linked to orders', state: 'warn', detail: 'Field Service Sale link not found.', fix: 'In Odoo, Apps > install Field Service Sale so Office can list jobs not yet invoiced.' },
  );

  const trucks = await count(c, 'stock.location', [['usage', '=', 'internal'], ['name', 'ilike', 'truck']]);
  out.push(
    trucks === null
      ? { id: 'truck', label: 'Truck stock', state: 'warn', detail: 'Inventory not found.', fix: 'Install Inventory to track what is on each truck (needed in a later version).' }
      : trucks > 0
        ? { id: 'truck', label: 'Truck stock', state: 'ok', detail: `${plural(trucks, 'truck location')}.` }
        : { id: 'truck', label: 'Truck stock', state: 'warn', detail: 'No location named "Truck".', fix: 'Inventory > Configuration > Locations > New, named like "Truck 1" (turn on Storage Locations first).', fixId: 'truck' },
  );

  // Hand to truck makes an internal transfer. Odoo hides that operation type until Storage Locations is on.
  if (trucks !== null) {
    const shown = await count(c, 'stock.picking.type', [['code', '=', 'internal']]);
    const hidden = shown === 0 ? await c.call('stock.picking.type', 'search_count', [[['code', '=', 'internal'], ['active', '=', false]]]).catch(() => null) : null;
    out.push(
      shown === null || shown > 0
        ? { id: 'internaltransfer', label: 'Internal transfers', state: 'ok', detail: 'Odoo has an internal transfer operation type.' }
        : { id: 'internaltransfer', label: 'Internal transfers', state: 'warn', detail: typeof hidden === 'number' && hidden > 0 ? 'Odoo has the type but it is hidden (archived). Hand to truck still works, but Odoo lists look cleaner with it shown.' : 'Odoo has no internal transfer operation type, so Warehouse > Hand to truck cannot move parts.', fix: 'Inventory > Configuration > Settings > Storage Locations (turn on), then Save.', fixId: 'internal' },
    );
  }

  // The warehouse and purchasing areas: the Odoo pieces they use. Only reads; nothing is turned on for you.
  const [purchase, barcode, pricelists, pricelistGroup] = await Promise.all([hasModel(c, 'purchase.order'), hasModel(c, 'stock.move.line'), hasModel(c, 'product.pricelist.item'), hasGroup(c, s.uid, 'product.group_product_pricelist')]);
  out.push(
    purchase
      ? { id: 'purchase', label: 'Purchasing (purchase orders)', state: 'ok', detail: 'Purchase app found.' }
      : { id: 'purchase', label: 'Purchasing (purchase orders)', state: 'warn', detail: 'Purchase app not found.', fix: 'In Odoo, Apps > install Purchase for the Purchasing area.' },
    barcode
      ? { id: 'warehouse', label: 'Warehouse (counts and transfers)', state: 'ok', detail: 'Inventory stock history found.' }
      : { id: 'warehouse', label: 'Warehouse (counts and transfers)', state: 'warn', detail: 'Inventory not readable.', fix: 'In Odoo, Apps > install Inventory, and give the warehouse manager the Inventory Administrator access (Settings > Users).' },
    pricelists && pricelistGroup !== false
      ? { id: 'pricelists', label: 'Pricelists', state: 'ok', detail: 'Pricelists are on.' }
      : { id: 'pricelists', label: 'Pricelists', state: 'warn', detail: 'Pricelists are off in Odoo Sales.', fix: 'Sales > Configuration > Settings > Pricing > turn on Pricelists. The app does not change this. Management > Pricelists needs it.', fixId: 'pricelists' },
  );

  const mail = await count(c, 'ir.mail_server');
  out.push(
    mail === null
      ? { id: 'email', label: 'Outgoing email', state: 'warn', detail: "Can't check (needs an admin).", fix: 'Sign in as the Odoo admin to check this.' }
      : mail > 0
        ? { id: 'email', label: 'Outgoing email', state: 'ok', detail: `${plural(mail, 'mail server')}.` }
        : { id: 'email', label: 'Outgoing email', state: 'warn', detail: 'No mail server set.', fix: "Odoo Online sends email for you. Self-hosted: Settings > Technical > Outgoing Mail Servers." },
  );
  return out;
}

/**
 * The core Field Service pieces the phone relies on that had no row of their own:
 * jobs to invoices (fieldservice_account), truck part moves (fieldservice_stock) and
 * vehicles (fieldservice_vehicle, optional). Only reads.
 */
async function ocaCore(c: CheckClient): Promise<CheckResult[]> {
  const [orderFields, pickingFields, vehicle] = await Promise.all([
    c.call('fsm.order', 'fields_get', [], { attributes: ['type'] }).catch(() => null) as Promise<Record<string, unknown> | null>,
    c.call('stock.picking', 'fields_get', [], { attributes: ['type'] }).catch(() => null) as Promise<Record<string, unknown> | null>,
    hasModel(c, 'fsm.vehicle'),
  ]);
  return [
    orderFields && 'invoice_ids' in orderFields
      ? { id: 'fsmaccount', label: 'Jobs to invoices', state: 'ok', detail: 'Field Service Accounting found.' }
      : { id: 'fsmaccount', label: 'Jobs to invoices', state: 'warn', detail: 'Field Service Accounting not found.', fix: 'In Odoo, Apps > install Field Service Accounting (fieldservice_account) so a job and its invoice are linked.' },
    pickingFields && 'fsm_order_id' in pickingFields
      ? { id: 'fsmstock', label: 'Parts used on jobs (stock)', state: 'ok', detail: 'Field Service Stock found.' }
      : { id: 'fsmstock', label: 'Parts used on jobs (stock)', state: 'warn', detail: 'Field Service Stock not found.', fix: 'In Odoo, Apps > install Field Service Stock (fieldservice_stock) so parts used on a job move out of the truck.' },
    vehicle
      ? { id: 'vehicle', label: 'Vehicles (trucks)', state: 'ok', detail: 'Field Service Vehicle found.' }
      : { id: 'vehicle', label: 'Vehicles (trucks)', state: 'info', detail: 'Optional. Field Service Vehicle (fieldservice_vehicle) not found, so the app finds a truck by its stock location name. The FS Crew Field Service link also needs it.', fix: 'In Odoo, Apps > install Field Service Vehicle (fieldservice_vehicle).' },
  ];
}

/**
 * Field Service's "Manage ..." access switches the phone depends on: Equipments (warranty, doors and openers)
 * and Tags (job tags). Off hides the menu and fields in Odoo, so the phone's data would be invisible there.
 * Other Field Service switches (Teams, Categories, Skills, Sub-Statuses, Sizes, Territories, CRM, Projects,
 * Fleet, Timeline, Check inventory, and so on) are not used by the phone and are left alone.
 * Silent when this user can't read Odoo's settings (not an admin); nothing is turned on here.
 */
async function fsmSwitchRows(c: CheckClient): Promise<CheckResult[]> {
  const rows: CheckResult[] = [];
  for (const id of ['fsmequipment', 'fsmtags'] as const) {
    const sw = FSM_SWITCHES[id];
    const on = await readSwitch(c, sw.field);
    if (on === null) continue;
    const why = id === 'fsmequipment' ? 'Doors, openers and warranty are saved as Field Service equipment, which Odoo hides until this is on.' : 'Job tags the phone shows and saves are Field Service tags, which Odoo hides until this is on.';
    rows.push(
      on
        ? { id: id, label: sw.label, state: 'ok', detail: `${sw.label} is on in Odoo.` }
        : { id: id, label: sw.label, state: 'warn', detail: `${sw.label} is off in Odoo Field Service settings. ${why}`, fix: `${sw.menu} > ${sw.label}. An administrator can press Fix here; nothing is installed.`, fixId: id },
    );
  }
  return rows;
}

/**
 * The three optional OCA apps the phone uses when they are there (Stage Validation, Sale Recurring, Route).
 * Each shows as `info` when missing, since the phone works without them as it always did.
 */
async function ocaExtras(c: CheckClient): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const rules = await closeRules(c as never);
  out.push(
    rules === null
      ? { id: 'closerules', label: 'Required fields to close a job', state: 'info', detail: 'Optional. Field Service Stage Validation (fieldservice_stage_validation) not found, so Close job has no required fields.', fix: 'In Odoo, install it, then Field Service > Configuration > Stages > the Completed stage > Fields to Validate.' }
      : rules.fields.length === 0
        ? { id: 'closerules', label: 'Required fields to close a job', state: 'info', detail: 'Stage Validation is installed, but the Completed stage requires nothing yet.', fix: 'Field Service > Configuration > Stages > the Completed stage > Fields to Validate. Pick only fields the phone fills (worker, location, actual start and end).', fixId: 'closerules' }
        : { id: 'closerules', label: 'Required fields to close a job', state: 'ok', detail: `Odoo requires: ${rules.fields.map((f) => f.label).join(', ')}.` },
  );
  const sells = await saleRecurringOn(c as never);
  if (!sells) {
    out.push({ id: 'planproducts', label: 'Plans sold as Odoo products', state: 'info', detail: 'Optional. Field Service Sale Recurring (fieldservice_sale_recurring) not found, so the phone makes the repeating visit itself.', fix: 'In Odoo, install Field Service Sale Recurring by name (fieldservice_sale_recurring). Installing fieldservice_sale does not bring it; it needs fieldservice_recurring, fieldservice_sale and fieldservice_account.' });
  } else {
    const [plans, perJob] = await Promise.all([count(c, 'product.template', [['field_service_tracking', '=', 'recurring']]), count(c, 'product.template', [['field_service_tracking', 'in', ['sale', 'line']]])]);
    out.push(
      plans
        ? { id: 'planproducts', label: 'Plans sold as Odoo products', state: 'ok', detail: `${plural(plans, 'product')} that create a repeating order. A plan uses one when its recurring template has the plan's name.` }
        : { id: 'planproducts', label: 'Plans sold as Odoo products', state: 'info', detail: 'Sale Recurring is installed, but no product creates a repeating order yet, so plans work as before.', fix: 'Sales > Products > a service product with the plan price, Create a recurring order, and a Recurring template named exactly like the plan.' },
    );
    if (perJob) out.push({ id: 'salejobs', label: 'Products that create jobs when sold', state: 'warn', detail: `${plural(perJob, 'product')} create a Field Service job when a quotation is confirmed.`, fix: 'Fine if you meant it. A ticket confirmed from the phone will then also create those jobs. Otherwise set them to Do not create.' });
  }
  const routes = await hasModel(c, 'fsm.route.dayroute');
  out.push(
    routes
      ? { id: 'routes', label: 'Day routes', state: 'ok', detail: 'Field Service Route found. Today follows the order set in Odoo.' }
      : { id: 'routes', label: 'Day routes', state: 'info', detail: 'Optional. Field Service Route (fieldservice_route) not found, so Today is in time order.', fix: 'In Odoo, Apps > install Field Service Route.' },
  );
  return out;
}

export function setupSummary(results: CheckResult[]): string {
  const missing = results.filter((r) => r.state === 'missing').length;
  const warn = results.filter((r) => r.state === 'warn').length;
  if (!missing && !warn) return 'Odoo is ready for this version.';
  const parts = [missing ? `${missing} missing` : '', warn ? `${warn} to look at` : ''].filter(Boolean);
  return parts.join(', ') + '.';
}
