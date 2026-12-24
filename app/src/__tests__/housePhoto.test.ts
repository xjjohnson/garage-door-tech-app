import { estimateName } from '../lib/estimates';
import { findHousePhoto } from '../lib/housePhoto';
import type { Caller } from '../lib/odooHouse';

const caller = (answers: Record<string, unknown>) => {
  const calls: { model: string; args: unknown[] }[] = [];
  const c = {
    session: { kind: 'oca' },
    call: async (model: string, _m: string, args: unknown[]) => {
      calls.push({ model, args });
      const a = answers[model];
      if (a instanceof Error) throw a;
      return a;
    },
  } as unknown as Caller;
  return { c, calls };
};

describe('house photo', () => {
  it("uses the house's own picture in Odoo first", async () => {
    const { c } = caller({ 'fsm.location': [{ image_1024: 'AAAA', partner_id: [5, 'House'], owner_id: [7, 'Pat'] }] });
    expect(await findHousePhoto(c, 1, 3)).toEqual({ data: 'AAAA' });
  });

  it("never uses the customer's own picture as the house", async () => {
    const { c } = caller({ 'fsm.location': [{ image_1024: 'AAAA', partner_id: [7, 'Pat'], owner_id: [7, 'Pat'] }], 'fsm.order': [], 'ir.attachment': [] });
    expect(await findHousePhoto(c, 1, 3)).toBeNull();
  });

  it('else takes the newest photo from any visit there, skipping signatures and huge files', async () => {
    const { c, calls } = caller({
      'fsm.location': new Error('no such field'),
      'fsm.order': [{ id: 9 }, { id: 4 }],
      'ir.attachment': [
        { id: 30, name: 'signature.png', mimetype: 'image/png', file_size: 10 },
        { id: 29, name: 'big.jpg', mimetype: 'image/jpeg', file_size: 90_000_000 },
        { id: 28, name: 'door.jpg', mimetype: 'image/jpeg', file_size: 1000 },
        { id: 27, name: 'older.jpg', mimetype: 'image/jpeg', file_size: 1000 },
      ],
    });
    expect(await findHousePhoto(c, 12, 3)).toEqual({ id: 28, name: 'door.jpg' });
    expect(JSON.stringify(calls.find((x) => x.model === 'ir.attachment')!.args)).toContain('[12,9,4]');
  });

  it("looks only at this job when its house isn't known", async () => {
    const { c, calls } = caller({ 'ir.attachment': [] });
    expect(await findHousePhoto(c, 12, undefined)).toBeNull();
    expect(calls.map((x) => x.model)).toEqual(['ir.attachment']);
  });
});

it('shows the names the app gives estimates as options, and keeps typed names', () => {
  expect(estimateName({ lines: [], title: 'Estimate 2' }, 0)).toBe('Option 2');
  expect(estimateName({ lines: [], title: 'Estimate 2 doors' }, 0)).toBe('Estimate 2 doors');
  expect(estimateName({ lines: [] }, 2)).toBe('Option 3');
});
