import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../components/AppText';
import { Action } from '../components/Buttons';
import { ProductPhoto, usePhoto } from '../components/ProductPhoto';
import { SignatureSheet } from '../components/SignaturePad';
import { discountText } from '../lib/discounts';
import { allEstimates, estimateName, openEstimates, signEstimate } from '../lib/estimates';
import { invoiceStatus } from '../lib/invoices';
import { formatJobDate, Job, jobName } from '../lib/jobs';
import { itemPhoto, PriceBook } from '../lib/priceBook';
import { formatMoney } from '../lib/prices';
import { currentTotals, estimateTotals, hasPriced, isText, lineTotal, signedNow, Ticket } from '../lib/ticket';
import { orderLines } from '../lib/ticketSections';
import { useAttachments } from '../lib/useAttachments';
import { useInvoices } from '../lib/useInvoices';
import { useJobs } from '../lib/useJobs';
import { usePriceBook } from '../lib/usePriceBook';
import { usePriceSheet } from '../lib/usePriceSheet';
import { makeStyles } from '../lib/makeStyles';
import { colors, type, bw, fs, rad, sp } from '../theme';

/** What the customer is choosing between: every open estimate with something priced on it, cheapest first (or in number order while they only have the names Estimate 1, Estimate 2). */
export function customerOptions(job: Pick<Job, 'ticket' | 'estimates' | 'what'>, taxPercent: string): { id: string | undefined; name: string; ticket: Ticket; total: number; exact: boolean }[] {
  if (!job.ticket) return [];
  const all = allEstimates({ ticket: job.ticket, others: job.estimates ?? [] });
  const open = new Set([job.ticket, ...openEstimates(job.estimates ?? [])]);
  const plain = all.every((t) => !t.title || /^Estimate \d+$/.test(t.title));
  return all
    .map((t, i) => {
      const odoo = currentTotals(t);
      return { id: t.id, name: all.length > 1 ? estimateName(t, i) : t.title?.trim() || job.what || 'Your estimate', ticket: t, total: (odoo ?? estimateTotals(t, taxPercent)).total, exact: !!odoo };
    })
    .filter((o) => open.has(o.ticket) && hasPriced(o.ticket))
    .sort((a, b) => (plain ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.total - b.total));
}

/** "New springs, Rollers and Labor", or the first three and how many more. */
export function inShort(t: Pick<Ticket, 'lines'>): string {
  const names = t.lines.filter((l) => !isText(l)).map((l) => (l.qty > 1 ? `${l.qty} × ${l.name}` : l.name));
  if (names.length > 3) return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
}

/** The photo of an option's biggest part, when Odoo has one. */
function OptionPhoto({ ticket, book, id }: { ticket: Ticket; book: PriceBook; id: string }) {
  const styles = useStyles();
  const parts = ticket.lines.filter((l) => l.kind === 'material' && l.productId).sort((a, b) => lineTotal(b) - lineTotal(a));
  const refs = parts.slice(0, 3).flatMap((l) => {
    const item = book.items.find((i) => i.id === l.productId);
    return item ? [itemPhoto(item, 512)] : [];
  });
  const uri = usePhoto(book.source, refs);
  return uri ? <ProductPhoto uri={uri} style={styles.photo} testID={`customer-photo-${id}`} /> : null;
}

/**
 * The page to hand to the customer: their options with prices, what's in each,
 * and a button that opens the signature box. Nothing here edits the ticket, and
 * nothing the office uses (stock, Odoo numbers) shows.
 */
export function CustomerViewScreen({ job, sign }: { job: Job; /** Open the signature box straight away, when there is only one estimate to approve. */ sign?: boolean }) {
  const styles = useStyles();
  const { setEstimates } = useJobs();
  const { sheet } = usePriceSheet();
  const { book } = usePriceBook();
  const { invoices } = useInvoices();
  const attachments = useAttachments();
  const [open, setOpen] = useState<string | null>(null);
  const options = customerOptions(job, sheet.taxPercent);
  const invoiced = invoices.some((i) => i.jobId === job.id && invoiceStatus(i) !== 'void');
  const [signing, setSigning] = useState<string | null>(() => (sign && options.length === 1 && !invoiced && !signedNow(options[0].ticket) ? options[0].id ?? '' : null));
  const target = signing === null ? undefined : options.find((o) => (o.id ?? '') === signing);
  const many = options.length > 1;
  return (
    <View style={styles.stack} testID="customer-view">
      <Text style={styles.meta}>For {jobName(job)}</Text>
      {options.length === 0 ? <Text style={styles.body}>Nothing to show yet.</Text> : null}
      {options.map((o) => {
        const key = o.id ?? '';
        const showing = !many || open === key;
        const signed = signedNow(o.ticket);
        return (
          <View key={key} style={[styles.card, signed && styles.cardOn]} testID={`customer-option-${key}`}>
            <Pressable disabled={!many} onPress={() => setOpen(showing ? null : key)} accessibilityRole="button" accessibilityState={{ expanded: showing }} testID={`customer-option-open-${key}`} style={styles.top}>
              <OptionPhoto ticket={o.ticket} book={book} id={key} />
              <View style={styles.topText}>
                <Text style={styles.name}>{o.name}</Text>
                {!showing ? <Text style={styles.meta}>{inShort(o.ticket)}</Text> : null}
              </View>
            </Pressable>
            {showing ? (
              <View testID={`customer-lines-${key}`}>
                {orderLines(o.ticket.lines).map((l) =>
                  l.kind === 'section' ? (
                    <Text key={l.id} style={styles.heading}>{l.name}</Text>
                  ) : l.kind === 'note' ? (
                    <Text key={l.id} style={styles.meta}>{l.name}</Text>
                  ) : (
                    <View key={l.id} style={styles.line}>
                      <Text style={[styles.body, styles.grow]}>{l.qty === 1 ? l.name : `${l.qty} × ${l.name}`}</Text>
                      <Text style={styles.body}>{formatMoney(lineTotal(l))}</Text>
                    </View>
                  ),
                )}
                {o.ticket.discount ? <Text style={styles.discount}>{discountText(o.ticket.discount)}</Text> : null}
              </View>
            ) : null}
            <Text style={styles.price} testID={`customer-total-${key}`}>{formatMoney(o.total)}</Text>
            {signed ? (
              <Text style={styles.signed} testID={`customer-signed-${key}`}>
                ✓ Approved by {signed.by || 'the customer'} on {formatJobDate(signed.at)}
              </Text>
            ) : !invoiced ? (
              <Action label={many ? 'Choose this one' : 'Approve and sign'} primary={!many} onPress={() => setSigning(key)} testID={`customer-choose-${key}`} />
            ) : null}
          </View>
        );
      })}
      {options.length > 0 ? (
        <Text style={styles.meta} testID="customer-foot">
          {options.every((o) => o.exact) ? 'Prices include tax.' : 'Prices include estimated tax. The final tax may be slightly different.'}
          {many ? ' Tap an option to see everything in it.' : ''}
        </Text>
      ) : null}
      <SignatureSheet
        visible={!!target}
        title={many ? 'Approve this option' : 'Approve the estimate'}
        agreement={target ? `I approve ${target.ticket.title?.trim() ? `"${target.name}"` : 'this estimate'} for ${formatMoney(target.total)}.` : ''}
        initialName={job.customer}
        onCancel={() => setSigning(null)}
        onSave={(sig) => {
          const id = target?.id;
          setSigning(null);
          const saved = attachments.sign({ for: 'quote', refId: `${job.id}#${id ?? 'estimate'}`, ...sig });
          setEstimates(job.id, (set) => signEstimate(set, id, { id: saved.id, by: saved.name, at: saved.at }));
        }}
      />
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  grow: { flex: 1 },
  meta: { fontSize: fs(16), fontWeight: '600', color: colors.muted, lineHeight: fs(22) },
  body: { fontSize: type.body, fontWeight: '600', color: colors.text },
  card: { gap: sp(10), padding: sp(16), borderRadius: rad(16), borderWidth: bw(1.5), borderColor: colors.line, backgroundColor: colors.card },
  cardOn: { borderColor: colors.selected },
  top: { flexDirection: 'row', alignItems: 'center', gap: sp(14) },
  topText: { flex: 1, gap: sp(4) },
  photo: { width: 88, height: 88, borderRadius: rad(10) },
  name: { fontSize: fs(22), fontWeight: '800', color: colors.text },
  heading: { fontSize: fs(15), fontWeight: '800', color: colors.muted, marginTop: sp(8) },
  line: { flexDirection: 'row', gap: sp(12), paddingVertical: sp(6) },
  discount: { fontSize: type.body, fontWeight: '800', color: colors.selected, paddingVertical: sp(6) },
  price: { fontSize: fs(30), fontWeight: '800', color: colors.text },
  signed: { fontSize: type.body, fontWeight: '800', color: colors.selected },
}));
