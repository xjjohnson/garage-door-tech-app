import { bookPhotos, categoryLevel, fetchPriceBook, parsePriceBook, PriceBook, tilePhotos } from '../lib/priceBook';
import { PhotoLoader, photoMime, photoName, PhotoRef, PhotoStore } from '../lib/productPhotos';

const PNG = 'iVBORw0KGgoAAA';
const ref = (id: number, over: Partial<PhotoRef> = {}): PhotoRef => ({ of: 'product', id, stamp: '1', size: 128, ...over });

function memory(): PhotoStore & { kept: Map<string, string | null> } {
  const kept = new Map<string, string | null>();
  return { kept, find: (n) => kept.get(n), save: async (n, d) => { kept.set(n, d ? `file:${n}` : null); return kept.get(n)!; }, tidy: (keep) => [...kept.keys()].forEach((n) => { if (!keep(n)) kept.delete(n); }) };
}

function odoo(photos: Record<number, string | false>) {
  const calls: { model: string; ids: number[]; fields: string[] }[] = [];
  const o = { down: false, odd: false, calls, call: async (model: string, _m: string, args: unknown[], kw?: Record<string, unknown>) => {
    if (o.down) throw new Error('no signal');
    if (o.odd) return true;
    const ids = args[0] as number[];
    const [field] = kw!.fields as string[];
    calls.push({ model, ids, fields: [field!] });
    return ids.map((id) => ({ id, [field!]: photos[id] ?? false }));
  } };
  return o;
}
const run = async <T>(p: Promise<T>) => { for (let k = 0; k < 40; k++) await jest.advanceTimersByTimeAsync(40); return p; };

describe('photos kept as files', () => {
  it("gives a photo's address only once its file is written, and finds it after a restart", async () => {
    const disk = new Map<string, string>();
    class File {
      uri: string;
      constructor(dir: { path: string }, public name: string) { this.uri = `${dir.path}/${name}`; }
      get exists() { return disk.has(this.uri); }
      get size() { return disk.get(this.uri)?.length ?? null; }
      create() { disk.set(this.uri, ''); }
      delete() { disk.delete(this.uri); }
      async write(t: string) { await Promise.resolve(); await Promise.resolve(); disk.set(this.uri, t); }
    }
    class Directory {
      path: string;
      exists = true;
      constructor(...parts: string[]) { this.path = parts.join('/'); }
      create() {}
      list() { return [...disk.keys()].filter((k) => k.startsWith(`${this.path}/`)).map((k) => new File(this, k.slice(this.path.length + 1))); }
    }
    jest.doMock('expo-file-system', () => ({ File, Directory, Paths: { document: 'doc' } }));
    const { photoStore } = require('../lib/productPhotos') as typeof import('../lib/productPhotos');
    const store = photoStore('https://x|d');
    const uri = await store.save('p1-128-1', PNG, 'image/png');
    expect(disk.get(uri!)).toBe(PNG);
    await store.save('p2-128-1', null, '');
    const again = photoStore('https://x|d');
    expect(again.find('p1-128-1')).toBe(uri);
    expect(again.find('p2-128-1')).toBeNull();
    // Another database's photos are kept apart.
    expect(photoStore('https://x|other').find('p1-128-1')).toBeUndefined();
    again.tidy((n) => n === 'p2-128-1');
    expect([...disk.keys()].map((k) => k.split('/').pop())).toEqual(['p2-128-1']);
    jest.dontMock('expo-file-system');
  });
});

describe('price book photos', () => {
  beforeEach(() => jest.useFakeTimers());

  it('asks for photos drawn together in one request, and never twice', async () => {
    const o = odoo({ 1: PNG, 2: false });
    const l = new PhotoLoader(memory(), o);
    expect(await run(Promise.all([l.load(ref(1)), l.load(ref(2)), l.load(ref(1))]))).toEqual([`file:${photoName(ref(1))}`, null, `file:${photoName(ref(1))}`]);
    expect(o.calls).toEqual([{ model: 'product.product', ids: [1, 2], fields: ['image_128'] }]);
    // Having no photo is remembered too.
    await run(l.load(ref(2)));
    expect(o.calls).toHaveLength(1);
  });

  it('shows kept photos with no signal, and asks again for ones it could not get', async () => {
    const o = odoo({ 1: PNG, 3: PNG });
    const l = new PhotoLoader(memory(), o);
    await run(l.load(ref(1)));
    o.down = true;
    expect(await run(l.load(ref(1)))).toBe(`file:${photoName(ref(1))}`);
    expect(await run(l.load(ref(3)))).toBeNull();
    expect(l.known(ref(3))).toBeUndefined();
    o.down = false;
    o.odd = true;
    expect(await run(l.load(ref(3)))).toBeNull();
    o.odd = false;
    expect(await run(l.load(ref(3)))).toBe(`file:${photoName(ref(3))}`);
  });

  it('reads a photo again when the product changed in Odoo, and clears the old one', async () => {
    const o = odoo({ 1: PNG, 2: PNG });
    const store = memory();
    const l = new PhotoLoader(store, o);
    await run(l.keep([ref(1), ref(2)]));
    await run(l.load(ref(1, { size: 1024 })));
    await run(l.keep([ref(1), ref(2, { stamp: '2' })]));
    expect([...store.kept.keys()].sort()).toEqual([photoName(ref(1, { size: 1024 })), photoName(ref(1)), photoName(ref(2, { stamp: '2' }))].sort());
    // No signal: nothing already kept is thrown away.
    o.down = true;
    await run(l.keep([ref(5)]));
    expect(store.kept.size).toBe(3);
  });

  it('only takes pictures the phone can draw', () => {
    expect(photoMime(PNG)).toBe('image/png');
    expect(photoMime('/9j/4AAQ')).toBe('image/jpeg');
    expect(photoMime('PHN2ZyB4')).toBeUndefined();
  });
});

describe('eCommerce categories in the price book', () => {
  const session = { url: 'https://x', db: 'd', productFields: ['categ_id', 'type', 'write_date', 'public_categ_ids', 'description_ecommerce'], apps: { products: true, sales: false } };
  const products = [
    { id: 1, name: 'Belt opener', lst_price: 550, categ_id: [1, 'All / Goods'], type: 'consu', write_date: '2026-12-06 04:29:00', public_categ_ids: [12], description_ecommerce: '<p>Quiet.</p><ul><li>Wi-Fi</li></ul>' },
    { id: 2, name: 'Remote', lst_price: 40, categ_id: [1, 'All / Goods'], type: 'consu', public_categ_ids: [12, 13] },
    { id: 3, name: 'Labor hour', lst_price: 95, categ_id: [2, 'All / Services'], type: 'service', public_categ_ids: [] },
  ];
  const cats = [
    { id: 13, name: 'Remotes', parent_id: false, write_date: '2026-12-01 00:00:00' },
    { id: 11, name: 'Openers', parent_id: false, write_date: '2026-12-01 00:00:00' },
    { id: 12, name: 'Belt drive', parent_id: [11, 'Openers'], write_date: false },
  ];
  const call = async (model: string) => {
    if (model === 'product.product') return products;
    if (model === 'product.public.category') return cats;
    return [];
  };

  it('puts products under them in the store order, and leaves the rest where they were', async () => {
    const book = parsePriceBook(JSON.stringify(await fetchPriceBook({ session, call }, 5)));
    expect(book.source).toBe('https://x|d');
    expect(book.items[0]).toMatchObject({ category: ['Openers', 'Belt drive'], details: 'Quiet.\nWi-Fi', stamp: '20261206042900' });
    expect(book.items[1]).toMatchObject({ category: ['Remotes'], also: [['Openers', 'Belt drive']] });
    const top = categoryLevel(book.items, [], book.shelves);
    expect(top.folders).toEqual([{ name: 'Remotes', count: 1 }, { name: 'Openers', count: 2 }, { name: 'Services', count: 1 }]);
    expect(categoryLevel(book.items, ['Openers', 'Belt drive'], book.shelves).items.map((i) => i.id)).toEqual([1, 2]);
    // A tile tries its own picture, then photos of what's in it; a plain product category has only the second.
    expect(tilePhotos(book, ['Openers']).map(photoName)).toEqual(['c11-512-20261201000000', 'p1-128-20261206042900', 'p2-128-0']);
    expect(tilePhotos(book, ['Services']).map(photoName)).toEqual(['p3-128-0']);
    expect(bookPhotos(book)).toHaveLength(6);
  });

  it('still loads when Odoo has no online store or refuses it', async () => {
    const refuse = async (model: string) => {
      if (model === 'product.public.category') throw new Error('not allowed');
      return call(model);
    };
    const book: PriceBook = await fetchPriceBook({ session, call: refuse }, 5);
    expect(book.items.map((i) => i.category)).toEqual([['Goods'], ['Goods'], ['Services']]);
    expect(book.shelves).toBeUndefined();
  });
});
