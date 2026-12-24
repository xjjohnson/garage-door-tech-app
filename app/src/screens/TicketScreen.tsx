import { CustomerRef, Deposits, TERMS_OPTIONS, TextForm, TicketList, TruckNote, TypedLine } from './TicketParts';
import { DocTermLine } from '../components/DocTermLine';
import { ShareLinks } from '../components/ShareLinks';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { LayoutChangeEvent, View, Pressable } from 'react-native';
import { Text } from '../components/AppText';
import { Action, NavRow, Pill } from '../components/Buttons';
import { Dock, PageHeading, usePageScroll } from '../components/Page';
import { EstimatesPanel } from '../components/EstimatesPanel';
import { ChipRow } from '../components/controls';
import { useInvoiceOdoo, usePartner, useSalesOdoo } from '../components/OdooSales';
import { invoiceLabel, invoiceNo, invoiceStatus, newId } from '../lib/invoices';
import { awaitingPick, cancelDeclined, EstimateSet, addEstimate, estimateName, markSignatureSent, openEstimates, pickEstimate } from '../lib/estimates';
import { sendOrderSignature } from '../lib/odooSales';
import { signaturePng } from '../lib/signaturePng';
import { useAttachments } from '../lib/useAttachments';
import { acceptedLabel, Job, jobName } from '../lib/jobs';
import { log } from '../lib/log';
import { OdooError } from '../lib/odoo';
import { formatMoney } from '../lib/prices';
import { addText, addTyped, depositTotal, hasPriced, isText, newLineId, TicketLine, confirmTicket, currentTotals, EMPTY_TICKET, estimateTotals, linesKey, syncTicket, Ticket, ticketOption, ticketParts, ticketRef, Deposit, depositsKey, unaccountedParts, setDiscount, setTerms, signaturePending, signedNow, setPlan, planKey, planDone } from '../lib/ticket';
import { activePlanFor, PlanProgress, PlanSetupError, setUpPlan } from '../lib/planSetup';
import { useMaintenancePlans } from '../lib/useMaintenancePlans';
import { NO_VENDOR_MESSAGE, orderPartForJob } from '../lib/odooPurchasing';
import { useCustomerType } from '../lib/useCustomerType';
import { plansForType } from '../lib/maintenancePlans';
import { PlanRow } from '../components/PlanRow';
import { useJobCustomer } from './JobAddressScreen';
import { groupIntoLaborAndParts, hasSections } from '../lib/ticketSections';
import { discountKey, discountText, presetsFor } from '../lib/discounts';
import type { ActivePlan } from '../lib/planSetup';
import { DiscountPanel } from '../components/DiscountPanel';
import { useInvoices } from '../lib/useInvoices';
import { useJobs } from '../lib/useJobs';
import { useStock } from '../lib/useStock';
import { EmailResult, emailedText, emailRecord, partnerEmail } from '../lib/odooReports';
import { usePriceSheet } from '../lib/usePriceSheet';
import { Icon } from '../components/Icon';
import { colors, touch, type, fs, rad, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const message = (e: unknown) => (e instanceof OdooError || e instanceof Error ? e.message : "Couldn't reach Odoo. Try again.");

/** The extras under the lines; one is open at a time. */
type Panel = 'discount' | 'plan' | 'deposit' | 'note' | 'section' | 'typed' | 'send' | 'more';

/** Wait this long after the last change before asking Odoo for totals. */
const SYNC_DELAY_MS = 1500;

/**
 * A job's ticket: the services and materials for the job, added from the
 * price book or typed, changed any time. Odoo works out tax and the total
 * from a draft quotation; offline the phone shows its own estimate. Finish
 * job marks the work done, makes the invoice from the ticket, posts it in
 * Odoo and opens it for the customer to sign.
 */
export function TicketScreen({ job, startSend, now = Date.now }: { job: Job; /** Open the Send choices first. */ startSend?: boolean; now?: () => number }) {
  const styles = useStyles();
  const { setTicket, setEstimates, setOdooOrder, setStep } = useJobs();
  const invoiceOdoo = useInvoiceOdoo(now);
  const { invoices, create, business } = useInvoices();
  const autoHeadings = { plan: business.planHeading, payments: business.paymentsHeading };
  const { sheet } = usePriceSheet();
  const client = useSalesOdoo();
  const partner = usePartner();
  const ticket = job.ticket ?? EMPTY_TICKET;
  const others = job.estimates ?? [];
  const estimateSet: EstimateSet = { ticket, others };
  const odooTotals = currentTotals(ticket);
  const shown = odooTotals ?? estimateTotals(ticket, sheet.taxPercent);
  const invoice = invoices.find((i) => i.jobId === job.id && invoiceStatus(i) !== 'void');
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  // A linked order that has been approved (confirmed) in Odoo: items can't be added, changed or removed
  // until it is put back to draft. Unknown (offline) counts as open, since nothing says it is approved.
  const [orderState, setOrderState] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const stock = useStock();
  // Every ticket part has to be accounted for in Parts used before the invoice (Justin, 0.5.33).
  const missingParts = unaccountedParts(ticket, stock.items, job.id, stock.purchases);
  const [estimateNote, setEstimateNote] = useState<string | null>(null);
  const [emailTo, setEmailTo] = useState<{ pid: number; email: string } | null>(null);
  const [emailed, setEmailed] = useState<EmailResult | null>(null);
  const [emailing, setEmailing] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(startSend ? 'send' : null);
  const scrollTo = usePageScroll();
  const shownPanel = useRef<Panel | null>(null);
  const run = useRef(0);
  const attachments = useAttachments();
  const [noSignField, setNoSignField] = useState(false);

  // The customer's signature goes on the estimate's quotation in Odoo, once per signature and quotation.
  // Every estimate is checked (not just the one open), so a signature made on one that has since been
  // switched away from, or whose quotation was only just created, still lands on its own quotation.
  const [signError, setSignError] = useState<string | null>(null);
  const pendingSigs = client && !noSignField ? [ticket, ...others].filter((t) => !t.declinedAt && signaturePending(t) && attachments.signatures.some((x) => x.id === t.signed!.id)) : [];
  const signKey = pendingSigs.map((t) => `${t.id ?? ''}:${t.signed!.id}:${t.order!.id}`).join('#');
  const [signRetry, setSignRetry] = useState(0);
  useEffect(() => {
    if (!client || pendingSigs.length === 0) return;
    let live = true;
    (async () => {
      for (const t of pendingSigs) {
        const sig = attachments.signatures.find((x) => x.id === t.signed!.id)!;
        const orderId = t.order!.id;
        const estId = t.id;
        try {
          const ok = await sendOrderSignature(client, orderId, { name: sig.name, at: sig.at, png: signaturePng(sig) });
          if (!live) return;
          if (!ok) {
            setNoSignField(true);
            return;
          }
          setSignError(null);
          const done = (x: Ticket) => (x.id === estId && x.order?.id === orderId ? markSignatureSent(x, sig.id, orderId) : x);
          setEstimates(job.id, (set) => ({ ticket: done(set.ticket), others: set.others.map(done) }));
        } catch (e) {
          log.warn('ticket', `${job.id}: couldn't save the estimate signature in Odoo: ${message(e)}`);
          if (live) setSignError(message(e));
          return;
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signKey, client, attachments.signatures.length, signRetry]);

  // Maintenance plans: the list to choose from, and the plan this customer is already on.
  const allPlans = useMaintenancePlans();
  const jobCustomer = useJobCustomer(job);
  // Plans for this customer's type (Homeowner, Commercial...); every plan while the type isn't known.
  const { type: customerType } = useCustomerType(jobCustomer?.odooId);
  const plans = plansForType(allPlans, customerType);
  const [active, setActive] = useState<ActivePlan | undefined>();
  const planNames = allPlans.map((p) => p.name).join('|');
  useEffect(() => {
    if (!client || !jobCustomer?.odooId || !planNames) return setActive(undefined);
    let live = true;
    activePlanFor(client, jobCustomer.odooId, planNames.split('|'), new Date(now()).toISOString().slice(0, 10))
      .then((a) => live && setActive(a))
      .catch(() => live && setActive(undefined));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, jobCustomer?.odooId, planNames]);

  // An accepted plan is made in Odoo: when the customer signs the estimate, or the invoice is made from it.
  // Each estimate is checked, so a plan on one that was signed and switched away from still gets made.
  const acceptedPlans = client ? [ticket, ...others].filter((t) => !t.declinedAt && t.plan && !planDone(t) && !t.plan.setUpError && (signedNow(t) || (!!invoice && t === ticket))) : [];
  const planKeyNow = acceptedPlans.map((t) => `${t.id ?? ''}:${t.plan!.id}:${t.plan!.setUp?.repeatId ?? ''}:${invoice ? 'i' : ''}`).join('#');
  useEffect(() => {
    if (!client || acceptedPlans.length === 0) return;
    let live = true;
    (async () => {
      for (const t of acceptedPlans) {
        const plan = t.plan!;
        const estId = t.id;
        const mark = (x: Ticket, patch: Partial<NonNullable<Ticket['plan']>>) => (x.id === estId && x.plan && x.plan.id === plan.id ? { ...x, plan: { ...x.plan, ...patch } } : x);
        try {
          const pid = await partner(client, job.customerId, { name: job.customer, phone: job.phone, address: job.address });
          const made = await setUpPlan(client, pid, { customer: job.customer, address: t.shipTo?.address || job.address }, plan, now(), { orderId: t.order?.id, prior: plan.setUp, invoiced: !!invoice });
          // Sold as an Odoo product, not confirmed yet: nothing was made. This runs again once the invoice is made.
          if (made.waiting) continue;
          if (live) setEstimates(job.id, (set) => ({ ticket: mark(set.ticket, { setUp: { ...made, at: now() }, setUpError: undefined }), others: set.others.map((o) => mark(o, { setUp: { ...made, at: now() }, setUpError: undefined })) }));
        } catch (e) {
          log.warn('ticket', `${job.id}: couldn't set up plan ${plan.name}: ${message(e)}`);
          const progress: PlanProgress = e instanceof PlanSetupError ? e.progress : {};
          if (live) setEstimates(job.id, (set) => ({ ticket: mark(set.ticket, { setUpError: message(e), ...(progress.repeatId || progress.agreementId ? { setUp: { ...progress, at: 0 } } : {}) }), others: set.others.map((o) => mark(o, { setUpError: message(e), ...(progress.repeatId || progress.agreementId ? { setUp: { ...progress, at: 0 } } : {}) })) }));
          return;
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, planKeyNow]);

  const sync = async (): Promise<Ticket | undefined> => {
    if (!client || (ticket.lines.length === 0 && !ticket.deposits?.length && !ticket.order)) return;
    const n = ++run.current;
    // The estimate being synced: its result is dropped if another estimate was opened meanwhile.
    const estId = ticket.id;
    setSyncing(true);
    setError(null);
    try {
      const pid = await partner(client, job.customerId, { name: job.customer, phone: job.phone, address: job.address });
      const r = await syncTicket(client, pid, ticket, ticketRef(ticket), now(), `${job.id}:${ticket.id ?? ''}`, autoHeadings, { customer: job.customer, address: ticket.shipTo?.address || job.address });
      if (n === run.current) setTicket(job.id, (t) => (t.id === estId || (!estId && !t.order) ? { ...t, order: r.order, totals: r.totals, depositsSaved: r.depositsSaved, planSaved: r.planSaved } : t));
      return { ...ticket, order: r.order, totals: r.totals, depositsSaved: r.depositsSaved, planSaved: r.planSaved };
    } catch (e) {
      if (n === run.current) setError(message(e));
    } finally {
      if (n === run.current) setSyncing(false);
    }
  };
  // A part not on the truck can be ordered for this job: a draft purchase order in Odoo, linked to the job's order.
  const [ordering, setOrdering] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState('');
  const [needVendor, setNeedVendor] = useState<string | null>(null);
  const vendorChoices = stock.suppliers.filter((x) => x.odooId).sort((a, b) => a.name.localeCompare(b.name));
  const orderForJob = async (p: { lineId: string; qty: number; name: string }, vendorId?: number) => {
    const line = ticket.lines.find((l) => l.id === p.lineId);
    if (!client || !ticket.order || !line?.productId) return;
    setOrdering(p.lineId);
    setOrderMsg('');
    try {
      const po = await orderPartForJob(client, { productId: line.productId, name: line.name, qty: p.qty },
        // The link is to the job's Field Service order. The quotation's id is a different table and Odoo refuses it.
        { name: ticket.order.name, id: job.odooJob?.model === 'fsm.order' ? job.odooJob.id : undefined },
        vendorId,
      );
      setNeedVendor(null);
      setOrderMsg(`${po.reused ? 'Added to' : 'Made'} draft purchase order ${po.name} in Odoo. It isn't sent until you confirm it.`);
    } catch (e) {
      if (message(e) === NO_VENDOR_MESSAGE && vendorChoices.length > 0) {
        setNeedVendor(p.lineId);
        setOrderMsg('');
      } else setOrderMsg(message(e));
    } finally {
      setOrdering(null);
    }
  };
  const syncRef = useRef(sync);
  syncRef.current = sync;

  // The job's other open estimates are quotations in Odoo too: each is saved once it has lines.
  const staleOthers = client && !invoice ? openEstimates(others).filter((t) => t.id && t.lines.length > 0 && !currentTotals(t)) : [];
  const staleKey = staleOthers.map((t) => `${t.id}:${linesKey(t.lines, t.discount, t.terms)}`).join('#');
  useEffect(() => {
    if (!client || staleOthers.length === 0) return;
    let live = true;
    (async () => {
      for (const t of staleOthers) {
        try {
          const pid = await partner(client, job.customerId, { name: job.customer, phone: job.phone, address: job.address });
          const r = await syncTicket(client, pid, t, ticketRef(t), now(), `${job.id}:${t.id ?? ''}`, autoHeadings, { customer: job.customer, address: t.shipTo?.address || job.address });
          if (live) setEstimates(job.id, (s) => ({ ...s, others: s.others.map((o) => (o.id === t.id && linesKey(o.lines, o.discount, o.terms) === linesKey(t.lines, t.discount, t.terms) ? { ...o, order: r.order, totals: r.totals, depositsSaved: r.depositsSaved, planSaved: r.planSaved } : o)) }));
        } catch (e) {
          log.warn('ticket', `${job.id}: couldn't save estimate ${t.title ?? t.id}: ${message(e)}`);
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, staleKey]);

  // Declined estimates are cancelled in Odoo (now, or the next time Odoo can be reached).
  const cancelKey = others.filter((t) => t.cancelPending && t.order).map((t) => t.id).join('#');
  useEffect(() => {
    if (!client || !cancelKey) return;
    let live = true;
    cancelDeclined(client, others)
      .then((done) => {
        if (live) setEstimates(job.id, (s) => ({ ...s, others: s.others.map((o) => (o.cancelPending && done.find((d) => d.id === o.id && !d.cancelPending) ? { ...o, cancelPending: undefined } : o)) }));
      })
      .catch((e) => log.warn('ticket', `${job.id}: couldn't cancel declined estimates: ${message(e)}`));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, cancelKey]);

  // Ask Odoo for totals a moment after the lines stop changing (not after the invoice is made).
  // Deposits are written to the quotation too, so they're kept in Odoo and not only on the phone.
  const depositsUnsaved = (ticket.depositsSaved ?? '') !== depositsKey(ticket);
  // A plan chosen or changed is written to the quotation as a note, so it's saved again too.
  const planUnsaved = (ticket.planSaved ?? '') !== planKey(ticket) && (ticket.lines.length > 0 || !!ticket.order);
  const stale = !!client && !invoice && ((ticket.lines.length > 0 && !odooTotals) || depositsUnsaved || planUnsaved);
  const key = `${ticket.lines.map((l) => `${l.id}:${l.qty}:${l.unitCents}:${isText(l) ? l.name : ''}`).join('|')}#${depositsKey(ticket)}#${discountKey(ticket.discount)}#${planKey(ticket)}`;
  useEffect(() => {
    if (!stale) return;
    const t = setTimeout(() => syncRef.current(), SYNC_DELAY_MS);
    return () => clearTimeout(t);
  }, [stale, key]);

  const makeInvoice = async () => {
    setMaking(true);
    setError(null);
    try {
      // Making the invoice from the open estimate is the customer's pick: the others are declined.
      if (awaitingPick(estimateSet)) setEstimates(job.id, (s) => pickEstimate(s, undefined, now()));
      // Odoo's totals for the lines as they are now, if it can be reached.
      const synced = client && !odooTotals ? await sync() : undefined;
      const t = synced ?? ticket;
      // Only a quotation Odoo priced with exactly these lines is confirmed and tied to the invoice.
      // Otherwise (Odoo unreachable, or it refused a line) the invoice is made from the phone's lines alone.
      let tied = false;
      let order = job.odooOrder;
      if (client && t.order && currentTotals(t)) {
        try {
          await confirmTicket(client, t.order, ticketRef(t));
          if (!job.odooOrder) setOdooOrder(job.id, t.order);
          order = order ?? t.order;
          tied = true;
        } catch (e) {
          log.warn('ticket', `${job.id}: couldn't confirm ${t.order.name}: ${message(e)}`);
        }
      }
      if (t.order && !tied) setError(`Made the invoice from the phone's lines and estimate. Quotation ${t.order.name} in Odoo was left as it is.`);
      // Deposits taken on the ticket become the invoice's first payments.
      const inv = create(job, ticketOption(t, sheet.taxPercent, autoHeadings), 'ticket', ticketRef(t), t.shipTo, t.deposits);
      if (!job.steps?.workDoneAt) setStep(job.id, 'workDoneAt', now());
      // Parts used filter down from the ticket: what's on it from the truck comes off the truck now.
      for (const p of ticketParts(t, stock.items, stock.used ?? [], job.id, stock.purchases)) stock.takeParts(p.itemId, p.qty, job.id);
      // Post it in Odoo now, so the customer signs Odoo's invoice; if that fails, the invoice screen can send it later.
      if (invoiceOdoo.client) {
        try {
          await invoiceOdoo.send(inv, { order: tied ? order : undefined });
        } catch (e) {
          log.warn('ticket', `${job.id}: invoice ${invoiceNo(inv)} not sent to Odoo yet: ${message(e)}`);
        }
      }
      router.push({ pathname: '/invoice/[id]', params: { id: inv.id } });
    } catch (e) {
      setError(message(e));
    } finally {
      setMaking(false);
    }
  };

  /** Saves the ticket as the customer's estimate: its quotation in Odoo, ready to email. */
  const saveEstimate = async () => {
    setTicket(job.id, (t) => ({ ...t, estimateAt: now() }));
    setEmailed(null);
    if (!client) {
      setEstimateNote('Estimate saved on the phone. Sign in to Odoo to make it a quotation there.');
      return;
    }
    const t = odooTotals ? ticket : await sync();
    setEstimateNote(t?.order ? `Estimate saved in Odoo as quotation ${t.order.name}, ${formatMoney(currentTotals(t)?.total ?? 0)}. Create invoice makes it the invoice.` : 'Estimate saved on the phone. It goes to Odoo as a quotation when Odoo can be reached.');
  };

  const askEmail = async () => {
    if (!client) return;
    setEmailing(true);
    setError(null);
    try {
      const pid = await partner(client, job.customerId, { name: job.customer, phone: job.phone, address: job.address });
      setEmailTo({ pid, email: await partnerEmail(client, pid) });
    } catch (e) {
      setError(message(e));
    } finally {
      setEmailing(false);
    }
  };

  const sendEmail = async () => {
    if (!client || !emailTo || !ticket.order) return;
    const { pid } = emailTo;
    setEmailTo(null);
    setEmailing(true);
    try {
      // Lines edited since the last sync go to Odoo first, so the customer gets the current quotation.
      const t = odooTotals ? ticket : await sync();
      const order = t?.order ?? ticket.order;
      setEmailed(await emailRecord(client, 'sale.order', order.id, pid));
    } catch (e) {
      setError(message(e));
    } finally {
      setEmailing(false);
    }
  };

  const linkedId = ticket.linked ? ticket.order?.id : undefined;
  useEffect(() => {
    setOrderState(null);
    if (!client || !linkedId) return;
    let live = true;
    client
      .call('sale.order', 'read', [[linkedId]], { fields: ['state'] })
      .then((r) => live && setOrderState(((r as { state?: string }[])[0]?.state as string) ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, linkedId]);
  const approved = !invoice && !!linkedId && (orderState === 'sale' || orderState === 'done');
  /** Items can't change: the invoice is made, or the linked order is approved. */
  const frozen = !!invoice || approved;

  const backToDraft = async () => {
    if (!client || !linkedId) return;
    setReopening(true);
    setError(null);
    try {
      // Odoo: a confirmed order is cancelled, then set back to a quotation.
      await client.call('sale.order', 'action_cancel', [[linkedId]]);
      await client.call('sale.order', 'action_draft', [[linkedId]]);
      setOrderState('draft');
    } catch (e) {
      setError(message(e));
    } finally {
      setReopening(false);
    }
  };

  /** What the truck says about a part. Nothing once the invoice is made (its parts came off the truck then) or for a typed line. */
  const truck = (l: TicketLine): TruckNote | undefined => {
    if (invoice || l.kind !== 'material' || !l.productId) return undefined;
    if (ticket.bought?.includes(l.id)) return { text: 'bought for this job' };
    const missing = missingParts.find((p) => p.lineId === l.id);
    if (missing) return missing.why === 'ordered' ? { text: 'ordered, not in yet', bad: true } : { text: 'not on truck', bad: true };
    const have = stock.items.find((i) => i.odooId === l.productId)?.onHand ?? 0;
    return have >= l.qty ? { text: 'on truck' } : { text: have > 0 ? `only ${have} on truck` : 'none left on truck', bad: true };
  };
  // An opened extra can be below the fold: bring it up once, when it appears.
  const showPanel = (e: LayoutChangeEvent) => {
    if (panel && shownPanel.current !== panel) scrollTo(e.nativeEvent.layout.y - 100);
    shownPanel.current = panel;
  };
  // A photo for the job without leaving the ticket: Before until the work is done, After from then on.
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const shooting = useRef(false);
  const takePhoto = async () => {
    if (!attachments.media) return setPhotoNote('Photos need the phone app.');
    if (shooting.current) return;
    shooting.current = true;
    try {
      const uri = await attachments.media.takePhoto();
      if (!uri) return;
      const kind = job.steps?.workDoneAt ? 'after' : 'before';
      attachments.addPhotos(job.id, [uri], kind);
      setPhotoNote(`Photo saved on the job under ${kind === 'after' ? 'After' : 'Before'}.`);
    } catch {
      setPhotoNote("Couldn't take that photo. Check the app is allowed to use the camera.");
    } finally {
      shooting.current = false;
    }
  };
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));
  const close = () => setPanel(null);
  const priced = hasPriced(ticket);
  const taken = depositTotal(ticket);
  const planLabel = ticket.plan ? `${ticket.plan.name}${planDone(ticket) ? ' ✓' : ''}` : active ? `On ${active.name}` : '+ Plan';
  const address = ticket.shipTo?.address || job.address;

  return (
    <View style={styles.stack} testID="ticket">
      {openEstimates(others).length > 0 ? <PageHeading title={estimateName(ticket, 0)} /> : null}
      <View>
        <View style={styles.forRow}>
          <Text style={styles.for}>{jobName(job)}</Text>
          <Text style={styles.state} testID="ticket-state">{invoice ? 'Invoiced' : approved ? 'Approved' : signedNow(ticket) ? 'Signed' : ticket.estimateAt ? 'Estimate' : 'Draft'}</Text>
        </View>
        {job.customer && address ? <Text style={styles.meta}>{address}</Text> : null}
      </View>
      {invoice ? (
        <NavRow label={`${invoiceLabel(invoice)} made`} detail="Changes to the ticket now don't change the invoice" href={{ pathname: '/invoice/[id]', params: { id: invoice.id } }} testID="ticket-invoice" />
      ) : null}

      {signError ? <Action label="Signature not saved in Odoo yet. Tap to retry" onPress={() => setSignRetry((n) => n + 1)} testID="sign-retry" /> : null}
      <EstimatesPanel set={estimateSet} taxPercent={sheet.taxPercent} locked={!!invoice} onChange={(fn) => setEstimates(job.id, fn)} now={now} />

      {approved ? (
        <View style={styles.refBox} testID="ticket-approved">
          <Text style={styles.label}>Order {ticket.order?.name} is approved in Odoo, so its items are locked.</Text>
          <Text style={styles.meta}>To add or change items, put it back to a quotation. It is confirmed again when you create the invoice.</Text>
          <Action label={reopening ? 'Working...' : 'Put back to draft'} disabled={reopening} onPress={backToDraft} testID="ticket-back-to-draft" />
        </View>
      ) : null}
      <TicketList ticket={ticket} frozen={frozen} jobId={job.id} now={now} truck={truck} onChange={(fn) => setTicket(job.id, fn)} />

      {!invoice && missingParts.length > 0 ? (
        <View style={styles.card} testID="ticket-parts-missing">
          <Text style={styles.label}>Before the invoice, sort out {missingParts.length === 1 ? 'this part' : 'these parts'}:</Text>
          {missingParts.map((p) => (
            <View key={p.lineId} style={styles.refBox}>
              <Text style={styles.meta}>
                {p.qty} × {p.name}: {p.why === 'ordered' ? "ordered, not in yet. Tap Got it on the order when it's in." : 'not on the truck.'}
              </Text>
              {p.why === 'not-on-truck' ? (
                <View style={styles.pills}>
                  {client && ticket.order && ticket.lines.find((l) => l.id === p.lineId)?.productId ? <Pill label={ordering === p.lineId ? 'Ordering...' : 'Order it'} onPress={() => ordering === null && orderForJob(p)} testID={`ticket-part-order-${p.lineId}`} /> : null}
                  <Pill label="Bought it for this job" onPress={() => setTicket(job.id, (t) => ({ ...t, bought: [...(t.bought ?? []), p.lineId] }))} testID={`ticket-part-bought-${p.lineId}`} />
                </View>
              ) : null}
              {needVendor === p.lineId ? (
                <>
                  <Text style={styles.meta}>This part has no vendor in Odoo yet. Pick the vendor to order it from</Text>
                  <ChipRow
                    options={vendorChoices.map((v) => ({ label: v.name, value: String(v.odooId) }))}
                    value=""
                    onChange={(v: string) => orderForJob(p, Number(v))}
                    scroll
                    testID={`ticket-part-vendor-${p.lineId}`}
                  />
                </>
              ) : null}
            </View>
          ))}
          {orderMsg ? <Text style={styles.meta} testID="ticket-part-order-msg">{orderMsg}</Text> : null}
          <View style={styles.pills}>
            <Pill label="Open parts on the job" onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id, tab: 'work' } })} testID="ticket-parts-open-job" />
          </View>
        </View>
      ) : null}

      <View style={styles.pills} testID="ticket-extras">
        {!frozen && ticket.lines.length > 0 ? <Pill label={ticket.discount ? discountText(ticket.discount) : '+ Discount'} on={panel === 'discount' || !!ticket.discount} onPress={() => toggle('discount')} testID="ticket-extra-discount" /> : null}
        {ticket.plan || active || (!frozen && plans.length > 0) ? <Pill label={planLabel} on={panel === 'plan' || !!ticket.plan} onPress={() => toggle('plan')} testID="ticket-extra-plan" /> : null}
        {!invoice ? <Pill label={taken > 0 ? '+ Another deposit' : '+ Deposit'} on={panel === 'deposit'} onPress={() => toggle('deposit')} testID="ticket-deposit" /> : null}
        {!frozen ? <Pill label="+ Note" on={panel === 'note'} onPress={() => toggle('note')} testID="ticket-add-note" /> : null}
        {!invoice && ticket.lines.length > 0 ? <Pill label="+ Option" hint="Starts another estimate beside this one, for the customer to choose from" onPress={() => { close(); setEstimateNote(null); setEmailTo(null); setEmailed(null); setEstimates(job.id, (set) => addEstimate(set, { lines: [] }, () => newLineId(now()))); }} testID="estimate-add" /> : null}
        <Pill label="More" on={panel === 'more'} onPress={() => toggle('more')} testID="ticket-extra-more" />
      </View>

      <View style={styles.panels} onLayout={showPanel} testID="ticket-panels">
        {panel === 'discount' && !frozen ? <DiscountPanel startOpen onClose={close} discount={ticket.discount} presets={presetsFor(business.discounts)} onChange={(d) => setTicket(job.id, (t) => setDiscount(t, d))} /> : null}
        {panel === 'plan' || ticket.plan?.setUpError ? (
          <PlanRow
            startOpen={panel === 'plan'}
            onClose={close}
            plan={ticket.plan}
            plans={plans}
            locked={frozen}
            active={active}
            done={planDone(ticket)}
            error={ticket.plan?.setUpError}
            onChange={(p) => setTicket(job.id, (t) => setPlan(t, p))}
            onRetry={() => setTicket(job.id, (t) => (t.plan ? { ...t, plan: { ...t.plan, setUpError: undefined } } : t))}
          />
        ) : null}
        {!invoice && (panel === 'deposit' || !!ticket.deposits?.length) ? (
          <Deposits
            business={business}
            note={`Deposit, ${jobName(job)}`}
            saved={
              !depositsUnsaved && ticket.order
                ? `Saved on quotation ${ticket.order.name} in Odoo; it becomes a payment on the invoice.`
                : client
                  ? 'Saving it on the quotation in Odoo...'
                  : 'Kept on the phone until you sign in to Odoo; it becomes a payment on the invoice.'
            }
            deposits={ticket.deposits ?? []}
            total={shown.total}
            open={panel === 'deposit'}
            setOpen={(o) => setPanel(o ? 'deposit' : null)}
            onAdd={(d) => setTicket(job.id, (t) => ({ ...t, deposits: [...(t.deposits ?? []), { ...d, id: newId('d', now()), at: now() }] }))}
            onRemove={(id) => setTicket(job.id, (t) => ({ ...t, deposits: (t.deposits ?? []).filter((d) => d.id !== id) }))}
          />
        ) : null}

        {(panel === 'note' || panel === 'section') && !frozen ? <TextForm key={panel} kind={panel} onAdd={(text) => setTicket(job.id, (t) => addText(t, panel, text, newLineId(now())))} onClose={close} /> : null}
        {panel === 'typed' && !frozen ? <TypedLine startOpen onClose={close} onAdd={(l) => setTicket(job.id, (t) => addTyped(t, l, newLineId(now())))} /> : null}
        {panel === 'more' ? (
          <View style={styles.card} testID="ticket-more-panel">
            {!frozen ? (
              <>
                <Action label="Type a line by hand" onPress={() => setPanel('typed')} testID="ticket-typed-open" />
                <Action label="Add a section heading" onPress={() => setPanel('section')} testID="ticket-add-section" />
                {!hasSections(ticket.lines) && ticket.lines.some((l) => !isText(l) && !l.planFee) ? <Action label="Put Labor and Parts headings on the quote" onPress={() => { setTicket(job.id, (t) => groupIntoLaborAndParts(t, () => newLineId(now(), Math.random))); close(); }} testID="ticket-group" /> : null}
              </>
            ) : null}
            {!frozen && ticket.lines.length > 0 ? (
              <View style={styles.refBox} testID="ticket-terms">
                <Text style={styles.label}>Terms &amp; Conditions</Text>
                <Text style={styles.meta}>On adds your company terms to the quote and invoice.</Text>
                <ChipRow options={TERMS_OPTIONS} value={ticket.terms ? 'on' : 'off'} onChange={(v) => setTicket(job.id, (t) => setTerms(t, v === 'on'))} testID="ticket-terms-chips" />
              </View>
            ) : null}
            {!invoice ? <CustomerRef value={ticket.ref ?? ''} placeholder="Optional" onChange={(ref) => setTicket(job.id, (t) => ({ ...t, ref }))} /> : null}
            <NavRow
              label="Templates"
              detail={job.accepted ? `${acceptedLabel(job.accepted)} picked` : 'Options from your Odoo quotation templates, if you want them'}
              href={{ pathname: '/quote/[id]', params: { id: job.id } }}
              testID="ticket-estimate"
            />
          </View>
        ) : null}
        {!invoice && panel === 'send' ? (
          <View style={styles.refBox} testID="ticket-estimate-box">
            <Action label={ticket.estimateAt ? 'Save the estimate again' : 'Save as estimate'} disabled={making || syncing || !hasPriced(ticket)} onPress={saveEstimate} testID="ticket-save-estimate" />
            {estimateNote ? (
              <Text style={styles.meta} testID="ticket-estimate-note">
                {estimateNote}
              </Text>
            ) : ticket.estimateAt ? (
              <Text style={styles.meta} testID="ticket-estimate-note">
                Saved as an estimate{ticket.order ? ` (quotation ${ticket.order.name} in Odoo)` : ''}. Create invoice makes it the invoice.
              </Text>
            ) : null}
            {ticket.estimateAt && ticket.order && client ? (
              emailTo ? (
                <>
                  <Text style={styles.meta}>
                    Email {emailTo.email} Odoo's quotation {ticket.order.name}?
                  </Text>
                  <Action label={`Send to ${emailTo.email}`} primary onPress={sendEmail} testID="ticket-estimate-email-send" />
                  <Action label="Cancel" onPress={() => setEmailTo(null)} testID="ticket-estimate-email-cancel" />
                </>
              ) : (
                <Action label={emailing ? 'Working...' : 'Email the estimate'} disabled={emailing} onPress={askEmail} testID="ticket-estimate-email" />
              )
            ) : null}
            {ticket.estimateAt && ticket.order ? <ShareLinks model="sale.order" id={ticket.order.id} kind="quote" testID="ticket-quote" /> : null}
            {ticket.estimateAt && ticket.order ? <DocTermLine model="sale.order" id={ticket.order.id} kind="quote" testID="ticket-quote-term" /> : null}
            {emailed ? (
              <Text style={emailed.state === 'failed' ? styles.error : styles.meta} testID="ticket-estimate-emailed">
                {emailedText(emailed)}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>

      {!invoice ? (
        <View style={styles.pair}>
          <Action label="Present" grow disabled={!priced} onPress={() => { close(); router.push({ pathname: '/ticket-show/[id]', params: { id: job.id } }); }} testID="ticket-show" />
          <Action label="Send" grow disabled={!priced} onPress={() => toggle('send')} testID="ticket-send" />
        </View>
      ) : null}
      <View testID="ticket-totals">
        {ticket.lines.length > 0 ? (
          <Text style={styles.meta} testID="ticket-breakdown">
            Before tax {formatMoney(shown.untaxed)}
            {ticket.discount ? ` (${discountText(ticket.discount)})` : ''} · Tax {formatMoney(shown.tax)}
          </Text>
        ) : null}
        <Text style={styles.meta} testID="ticket-totals-source">
          {ticket.lines.length === 0
            ? 'Add what you did and used. Odoo works out the tax.'
            : odooTotals
              ? `Tax and total from Odoo, quotation ${ticket.order?.name ?? ''}.`
              : syncing
                ? 'Asking Odoo for the tax and total...'
                : client
                  ? 'Not checked with Odoo yet.'
                  : 'Estimate on the phone. Sign in to Odoo for its tax and total.'}
        </Text>
      </View>

      <Dock>
        {error ? (
          <>
            <Text style={styles.error} testID="ticket-error">
              {error}
            </Text>
            <Action label="Try Odoo again" onPress={() => sync()} testID="ticket-sync-retry" />
          </>
        ) : null}
        {!invoice && missingParts.length > 0 ? (
          <Text style={styles.error} testID="ticket-dock-parts">
            {missingParts.length === 1 ? '1 part' : `${missingParts.length} parts`} to sort out first
          </Text>
        ) : null}
        {photoNote ? <Text style={styles.meta} testID="ticket-photo-note">{photoNote}</Text> : null}
        <View style={styles.bar}>
          <Pressable onPress={takePhoto} accessibilityRole="button" accessibilityLabel="Take a photo for this job" testID="ticket-camera" style={({ pressed }) => [styles.camera, pressed && styles.cameraPressed]}>
            <Icon name="cam" size={26} color={colors.text} />
          </Pressable>
          <View style={styles.barTotal}>
            <Text style={styles.meta}>{odooTotals || ticket.lines.length === 0 ? 'Total with tax' : 'Total, estimated tax'}</Text>
            <Text style={styles.total} testID="ticket-total" numberOfLines={1} adjustsFontSizeToFit>
              {formatMoney(shown.total)}
            </Text>
          </View>
          {!invoice ? <Action label={making ? 'Creating...' : 'Create invoice'} primary disabled={making || !priced || syncing || missingParts.length > 0} onPress={makeInvoice} testID="ticket-make-invoice" /> : null}
        </View>
      </Dock>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  forRow: { flexDirection: 'row', alignItems: 'center', gap: sp(10) },
  state: { fontSize: fs(14), fontWeight: '800', color: colors.text, backgroundColor: colors.info, paddingHorizontal: sp(10), paddingVertical: sp(3), borderRadius: 999, overflow: 'hidden' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: sp(8) },
  panels: { gap: sp(12) },
  pair: { flexDirection: 'row', gap: sp(8) },
  bar: { flexDirection: 'row', alignItems: 'center', gap: sp(12) },
  barTotal: { flex: 1 },
  camera: { width: touch.min, height: touch.min, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.info },
  cameraPressed: { opacity: 0.7 },
  total: { fontSize: fs(28), fontWeight: '800', color: colors.text },
  for: { flex: 1, fontSize: fs(22), fontWeight: '800', color: colors.text },
  meta: { fontSize: fs(15), fontWeight: '600', color: colors.muted },
  refBox: { gap: sp(6) },
  label: { fontSize: type.body, fontWeight: '800', color: colors.text },
  error: { fontSize: type.body, fontWeight: '800', color: colors.stop },
  card: { backgroundColor: colors.card, borderRadius: rad(12), padding: sp(12), gap: sp(8) },
}));
