import { extraChanges, htmlToText, readExtras, saveExtras, textToHtml } from '../lib/odooProductExtra';

const present = new Map<string, { selection?: [string, string][] }>([
  ['hs_code', {}], ['description', {}], ['warranty', {}], ['warranty_type', { selection: [['day', 'Day(s)'], ['month', 'Month(s)']] }],
  ['product_tag_ids', {}], ['country_of_origin', {}], ['is_published', {}], ['compare_list_price', {}],
]);

test('html is shown as plain lines and written back as paragraphs', () => {
  expect(htmlToText('<p>Hello &amp; welcome</p><p>Second<br>line</p>')).toBe('Hello & welcome\nSecond\nline');
  expect(textToHtml('a < b\nsecond')).toBe('<p>a &lt; b</p><p>second</p>');
  expect(textToHtml('  ')).toBe(false);
});

test('only changed fields are written, in the shapes Odoo wants', () => {
  const was = { hs_code: '', description: 'old', warranty: '3', warranty_type: 'day', product_tag_ids: [2], country_of_origin: 5, is_published: false, compare_list_price: '' };
  const now = { ...was, hs_code: ' 8301 ', description: 'new note', warranty: '12', warranty_type: 'month', product_tag_ids: [3, 2], country_of_origin: null, is_published: true, compare_list_price: '9.5' };
  expect(extraChanges(present, was, now)).toEqual({
    hs_code: '8301',
    description: '<p>new note</p>',
    warranty: 12,
    warranty_type: 'month',
    product_tag_ids: [[6, 0, [3, 2]]],
    country_of_origin: false,
    is_published: true,
    compare_list_price: 9.5,
  });
  expect(extraChanges(present, was, was)).toEqual({});
});

test('a field this Odoo does not have is never written', () => {
  expect(extraChanges(new Map(), { hs_code: '' }, { hs_code: 'x' })).toEqual({});
});

test('reading skips missing fields and fills choices from Odoo', async () => {
  const calls: string[] = [];
  const client = {
    call: async (model: string, method: string, args: unknown[]) => {
      calls.push(`${model}.${method}`);
      if (method === 'fields_get') return { hs_code: { type: 'char' }, warranty_type: { type: 'selection', selection: [['day', 'Day(s)']] }, is_published: { type: 'boolean' } };
      return [{ id: 7, hs_code: '8301', warranty_type: 'day', is_published: true, description: false }];
    },
  };
  const x = await readExtras(client as never, 7);
  expect([...x.present.keys()].sort()).toEqual(['hs_code', 'is_published', 'warranty_type']);
  expect(x.values).toEqual({ hs_code: '8301', warranty_type: 'day', is_published: true });
  expect(x.present.get('warranty_type')?.selection).toEqual([['day', 'Day(s)']]);
});

test('saving writes once, and nothing when nothing changed', async () => {
  const writes: unknown[] = [];
  const client = { call: async (_m: string, _x: string, args: unknown[]) => { writes.push(args); return true; } };
  expect(await saveExtras(client as never, 7, {})).toBe(0);
  expect(writes).toHaveLength(0);
  expect(await saveExtras(client as never, 7, { hs_code: 'x' })).toBe(1);
  expect(writes).toEqual([[[7], { hs_code: 'x' }]]);
});
