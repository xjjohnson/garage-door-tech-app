import { addressParts } from '../lib/geocode';
import { descriptionHtml } from '../lib/odooJobs';
import { filterGroups } from '../screens/ManagementScreen';
import { runSetupCheck } from '../lib/setupCheck';
import { poGroup } from '../lib/odooPurchasing';

describe('browser test fixes', () => {
  it('keeps the comma before the state in a city', () => {
    expect(addressParts('123 Main St, Springfield, IL 62701')).toEqual({ street: '123 Main St', city: 'Springfield, IL', zip: '62701' });
  });

  it('writes job notes to Odoo as paragraphs, escaped', () => {
    expect(descriptionHtml('Broken spring\nGate <code> 1234 & more\n\nApp job j1')).toBe('<p>Broken spring</p><p>Gate &lt;code&gt; 1234 &amp; more</p><p>App job j1</p>');
  });

  it('says which Odoo version it found and warns on another', async () => {
    const mk = (v: string | null) => ({ session: { kind: 'oca', me: 1, apps: {}, name: 'Pat' }, call: async () => { throw new Error('no'); }, serverVersion: async () => v }) as never;
    const ok = (await runSetupCheck(mk('19.0'))).find((r) => r.id === 'version');
    expect(ok).toMatchObject({ state: 'ok', detail: 'Odoo 19.0.' });
    const old = (await runSetupCheck(mk('17.0'))).find((r) => r.id === 'version');
    expect(old?.state).toBe('warn');
    expect((await runSetupCheck(mk(null))).find((r) => r.id === 'version')).toBeUndefined();
  });

  it('the Management search keeps only matching settings', () => {
    const groups = [{ title: 'Money', items: [{ id: 'a', label: 'Payment terms', detail: '' }, { id: 'b', label: 'Roles', detail: 'Who sees what' }] }];
    expect(filterGroups(groups as never, 'terms')[0]!.items.map((i) => i.id)).toEqual(['a']);
    expect(filterGroups(groups as never, 'zzz')).toEqual([]);
    expect(filterGroups(groups as never, '  ')).toBe(groups);
  });

  it('a confirmed order Odoo says is fully received is Done, not To receive', () => {
    expect(poGroup('purchase', 'full')).toBe('done');
    expect(poGroup('purchase', 'partial')).toBe('receive');
    expect(poGroup('purchase')).toBe('receive');
  });
});
