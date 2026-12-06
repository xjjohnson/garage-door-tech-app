import { sendJobSignature } from '../lib/odooJobs';

const client = (hasField: boolean, fail = false) => {
  const calls: { model: string; method: string; args: unknown[] }[] = [];
  return {
    calls,
    call: async (model: string, method: string, args: unknown[]) => {
      calls.push({ model, method, args });
      if (method === 'fields_get') return hasField ? { signature: { type: 'binary' } } : {};
      if (fail) throw new Error('nope');
      return true;
    },
  };
};

describe('sendJobSignature', () => {
  it('writes the picture on the Field Service order', async () => {
    const c = client(true);
    expect(await sendJobSignature(c, { model: 'fsm.order', id: 9 }, 'PNG')).toBe(true);
    expect(c.calls.at(-1)).toEqual({ model: 'fsm.order', method: 'write', args: [[9], { signature: 'PNG' }] });
  });
  it('does nothing when the order has no signature field', async () => {
    const c = client(false);
    expect(await sendJobSignature(c, { model: 'fsm.order', id: 9 }, 'PNG')).toBe(false);
    expect(c.calls.some((x) => x.method === 'write')).toBe(false);
  });
  it('skips project tasks and jobs not in Odoo', async () => {
    const c = client(true);
    expect(await sendJobSignature(c, { model: 'project.task', id: 3 }, 'PNG')).toBe(false);
    expect(await sendJobSignature(c, undefined, 'PNG')).toBe(false);
    expect(c.calls).toHaveLength(0);
  });
  it('never throws when Odoo refuses', async () => {
    expect(await sendJobSignature(client(true, true), { model: 'fsm.order', id: 9 }, 'PNG')).toBe(false);
  });
});
