import { fallbackProducts, lineValues, PARTS_PRODUCT_CODE, sendInvoice, sendPayments } from '../lib/odooSales';
import { confirmTicket, setDiscount, EMPTY_TICKET } from '../lib/ticket';

type Call = [string, string, unknown[]];
function fake(opts: { residual?: number; existingMove?: number; products?: Record<string, number> } = {}) {
  const calls: Call[] = [];
  let next = 100;
  const client = {
    session: { uid: 1 },
    call: async (model: string, method: string, args: unknown[]) => {
      calls.push([model, method, args]);
      if (model === 'product.product' && method === 'search') {
        const code = ((args[0] as unknown[][])[0] as string[])[2];
        return opts.products?.[code] ? [opts.products[code]] : [];
      }
      if (model === 'product.product' && method === 'read') return [{ id: 1, name: 'Service' }];
      if (model === 'account.move' && method === 'search') return opts.existingMove ? [opts.existingMove] : [];
      if (model === 'account.move' && method === 'read') return [{ amount_residual: opts.residual ?? 111, payment_state: 'not_paid', state: 'posted', name: 'INV/1' }];
      if (method === 'create') return ++next;
      if (model === 'account.payment') return [];
      if (method === 'search_read') return [{ id: 1, name: 'Cash', type: 'cash' }];
      if (method === 'search_count') return 0;
      return [];
    },
  };
  return { client: client as never as Parameters<typeof sendPayments>[0], calls };
}
const label = () => 'Cash';

describe('payments are checked before they go to Odoo', () => {
  it('holds a $0 payment', async () => {
    const f = fake();
    await expect(sendPayments(f.client, 5, [{ id: 'p1', method: 'cash', amount: 0, at: 1, reference: '' } as never], label)).rejects.toThrow(/\$0/);
    expect(f.calls.some((c) => c[0] === 'account.payment.register')).toBe(false);
  });
  it('holds a payment bigger than what is owed', async () => {
    const f = fake({ residual: 111 });
    await expect(sendPayments(f.client, 5, [{ id: 'p1', method: 'cash', amount: 99999999, at: 1, reference: '' } as never], label)).rejects.toThrow(/more than/);
    expect(f.calls.some((c) => c[0] === 'account.payment.register')).toBe(false);
  });
  it('sends a payment up to the balance', async () => {
    const f = fake({ residual: 111 });
    expect(await sendPayments(f.client, 5, [{ id: 'p1', method: 'cash', amount: 11100, at: 1, reference: '' } as never], label)).toEqual(['p1']);
    expect(f.calls.some((c) => c[0] === 'account.payment.register' && c[1] === 'action_create_payments')).toBe(true);
  });
});

describe('parts with no Odoo product', () => {
  it('go on the shared Parts product, labor on Service', async () => {
    const f = fake();
    const lines = [{ label: 'Remote', cents: 10000, taxable: true }, { label: 'Labor', cents: 5000, taxable: false }];
    const pick = await fallbackProducts(f.client as never, lines, {});
    const v = lineValues(lines, {}, pick, 'quantity');
    expect(v[0].product_id).not.toBe(v[1].product_id);
    const made = f.calls.filter((c) => c[1] === 'create').map((c) => (c[2][0] as { default_code: string; taxes_id?: unknown }));
    expect(made.map((m) => m.default_code)).toContain(PARTS_PRODUCT_CODE);
    expect(made.find((m) => m.default_code === PARTS_PRODUCT_CODE)?.taxes_id).toBeUndefined();
  });
});

describe('a resent invoice without the add-on', () => {
  it('reuses the first invoice carrying the same tag', async () => {
    const f = fake({ existingMove: 42 });
    await sendInvoice(f.client as never, 7, [{ label: 'Labor', cents: 5000, taxable: false, productId: 3 }], {}, 'ref', undefined, undefined, 'invoice-abc').catch(() => undefined);
    expect(f.calls.some((c) => c[0] === 'account.move' && c[1] === 'create')).toBe(false);
    expect(f.calls.some((c) => c[1] === 'action_post')).toBe(false);
  });
  it('makes it with the tag the first time', async () => {
    const f = fake();
    await sendInvoice(f.client as never, 7, [{ label: 'Labor', cents: 5000, taxable: false, productId: 3 }], {}, 'ref', undefined, undefined, 'invoice-abc').catch(() => undefined);
    const create = f.calls.find((c) => c[0] === 'account.move' && c[1] === 'create');
    expect((create?.[2][0] as { invoice_origin?: string }).invoice_origin).toContain('invoice-abc');
  });
});

describe('guards on quotes', () => {
  it('a discount above 100 percent is held at 100', () => {
    expect(setDiscount(EMPTY_TICKET, { label: 'x', pct: 150 }).discount?.pct).toBe(100);
  });
  it('a quotation with no lines is not confirmed', async () => {
    const f = fake();
    (f.client as unknown as { call: unknown }).call = async (m: string, method: string) => (method === 'read' ? [{ state: 'draft' }] : method === 'search_count' ? 0 : true);
    const calls: string[] = [];
    const c = f.client as unknown as { call: (m: string, method: string) => Promise<unknown> };
    const orig = c.call;
    c.call = async (m, method) => (calls.push(method), orig(m, method));
    await confirmTicket(f.client as never, { id: 1, name: 'S1' });
    expect(calls).not.toContain('action_confirm');
  });
});
