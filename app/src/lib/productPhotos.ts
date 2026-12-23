/**
 * Photos for the price book: each product's own photo and each eCommerce
 * category's picture, read from Odoo and kept as files on the phone so they
 * show with no signal. A photo is kept under the record's last change in Odoo,
 * so a new photo there replaces the old one here. Kept free of React.
 */
import { Platform } from 'react-native';
import { log } from './log';

/** Reads a record's fields; the Odoo client, or a fake in tests. */
export interface PhotoSource {
  call: (model: string, method: string, args: unknown[], kwargs?: Record<string, unknown>) => Promise<unknown>;
}

export type PhotoSize = 128 | 512 | 1024;

export interface PhotoRef {
  of: 'product' | 'category';
  id: number;
  /** The record's last change in Odoo, as digits. */
  stamp: string;
  size: PhotoSize;
}

/** Small photos asked for in one request to Odoo. */
export const PHOTO_BATCH = 20;

const MODEL = { product: 'product.product', category: 'product.public.category' } as const;
export const photoName = (r: PhotoRef) => `${r.of[0]}${r.id}-${r.size}-${r.stamp || '0'}`;

/** What kind of picture it is, from its first bytes. SVG can't be drawn here, so it counts as none. */
export function photoMime(data: string): string | undefined {
  if (data.startsWith('iVBOR')) return 'image/png';
  if (data.startsWith('/9j/')) return 'image/jpeg';
  if (data.startsWith('UklGR')) return 'image/webp';
  if (data.startsWith('R0lGOD')) return 'image/gif';
  return undefined;
}

/** Where photos are kept between runs. */
export interface PhotoStore {
  /** The photo's address; null when it is known to have none; undefined when it hasn't been read. */
  find: (name: string) => string | null | undefined;
  /** Keeps a photo (null: this record has none) and gives its address once it is on the phone. */
  save: (name: string, data: string | null, mime: string) => Promise<string | null>;
  /** Removes everything not in `keep`. */
  tidy: (keep: (name: string) => boolean) => void;
}

/** A folder for one database's photos, so two databases' products never mix. In memory only where there are no files (web, tests). */
export function photoStore(source: string): PhotoStore {
  const memory = new Map<string, string | null>();
  const inMemory: PhotoStore = {
    find: (n) => memory.get(n),
    save: async (n, data, mime) => {
      const uri = data ? `data:${mime};base64,${data}` : null;
      memory.set(n, uri);
      return uri;
    },
    tidy: (keep) => [...memory.keys()].filter((n) => !keep(n)).forEach((n) => memory.delete(n)),
  };
  if (Platform.OS === 'web') return inMemory;
  try {
    const fs = require('expo-file-system') as typeof import('expo-file-system');
    const dir = new fs.Directory(fs.Paths.document, 'price-book-photos', source.replace(/[^a-z0-9]+/gi, '_') || 'odoo');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    // One look at the folder, so a long list doesn't ask about each file. An empty file means "has no photo".
    for (const f of dir.list()) if (f instanceof fs.File) memory.set(f.name, (f.size ?? 0) > 0 ? f.uri : null);
    return {
      find: (n) => memory.get(n),
      save: async (n, data, mime) => {
        try {
          const file = new fs.File(dir, n);
          if (!file.exists) file.create();
          await file.write(data ?? '', data ? { encoding: 'base64' } : undefined);
          memory.set(n, data ? file.uri : null);
          return memory.get(n) ?? null;
        } catch {
          // No room to keep it: still show it now.
          return inMemory.save(n, data, mime);
        }
      },
      tidy: (keep) => {
        for (const n of [...memory.keys()]) {
          if (keep(n)) continue;
          try {
            new fs.File(dir, n).delete();
          } catch {
            // Already gone.
          }
          memory.delete(n);
        }
      },
    };
  } catch {
    return inMemory;
  }
}

/**
 * Loads photos: from the phone when it has them, else from Odoo, several in one
 * request. Asking twice for the same photo reads it once.
 */
export class PhotoLoader {
  private waiting = new Map<string, { ref: PhotoRef; done: ((uri: string | null) => void)[] }>();
  private asking = new Map<string, Promise<string | null>>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private store: PhotoStore,
    private client: PhotoSource | null,
  ) {}

  setClient(client: PhotoSource | null) {
    this.client = client;
  }

  /** What the phone already knows, without asking Odoo. */
  known(ref: PhotoRef): string | null | undefined {
    return this.store.find(photoName(ref));
  }

  /** The photo's address, or null when there is none or Odoo can't be reached (asked again next time). */
  load(ref: PhotoRef): Promise<string | null> {
    const name = photoName(ref);
    const have = this.store.find(name);
    if (have !== undefined) return Promise.resolve(have);
    const already = this.asking.get(name);
    if (already) return already;
    if (!this.client) return Promise.resolve(null);
    const p = new Promise<string | null>((resolve) => this.waiting.set(name, { ref, done: [resolve] })).finally(() => this.asking.delete(name));
    this.asking.set(name, p);
    // Rows drawn together ask together.
    this.timer ??= setTimeout(() => this.flush(), 30);
    return p;
  }

  private async flush() {
    this.timer = null;
    const jobs = [...this.waiting.values()];
    this.waiting.clear();
    const groups = new Map<string, typeof jobs>();
    for (const j of jobs) {
      const k = `${j.ref.of}:${j.ref.size}`;
      groups.set(k, [...(groups.get(k) ?? []), j]);
    }
    for (const group of groups.values()) {
      // Bigger pictures go a few at a time.
      const n = group[0]!.ref.size === 128 ? PHOTO_BATCH : 4;
      for (let i = 0; i < group.length; i += n) await this.read(group.slice(i, i + n));
    }
  }

  private async read(jobs: { ref: PhotoRef; done: ((uri: string | null) => void)[] }[]) {
    const { of, size } = jobs[0]!.ref;
    const field = `image_${size}`;
    let rows: Record<string, unknown>[] | null = null;
    try {
      const got = await this.client!.call(MODEL[of], 'read', [jobs.map((j) => j.ref.id)], { fields: [field] });
      if (Array.isArray(got)) rows = got as Record<string, unknown>[];
    } catch (e) {
      log.warn('price-book', `photos: ${e instanceof Error ? e.message : String(e)}`);
    }
    for (const j of jobs) {
      const row = rows?.find((r) => r.id === j.ref.id);
      let uri: string | null = null;
      if (rows) {
        const data = typeof row?.[field] === 'string' ? (row![field] as string).replace(/\s/g, '') : '';
        const mime = photoMime(data);
        uri = await this.store.save(photoName(j.ref), mime ? data : null, mime ?? '');
      }
      j.done.forEach((d) => d(uri));
    }
  }

  /**
   * Gets every photo in the list the phone doesn't have yet, then clears out old
   * ones. Stops at the first failure (no signal); the next update carries on.
   */
  async keep(refs: PhotoRef[]): Promise<void> {
    const missing = refs.filter((r) => this.known(r) === undefined);
    for (let i = 0; i < missing.length; i += PHOTO_BATCH) {
      const part = missing.slice(i, i + PHOTO_BATCH);
      await Promise.all(part.map((r) => this.load(r)));
      if (part.some((r) => this.known(r) === undefined)) return;
    }
    // Big photos opened on a product's page stay while the product is unchanged.
    const now = new Set(refs.map((r) => `${r.of[0]}${r.id}-${r.stamp || '0'}`));
    this.store.tidy((n) => now.has(n.replace(/-(128|512|1024)-/, '-')));
  }
}

const loaders = new Map<string, PhotoLoader>();

/** The one loader for a database ("url|db"). */
export function photoLoader(source: string, client: PhotoSource | null): PhotoLoader {
  let l = loaders.get(source);
  if (!l) loaders.set(source, (l = new PhotoLoader(photoStore(source), client)));
  else if (client) l.setClient(client);
  return l;
}

/** For tests: start with no photos. */
export const resetPhotoLoaders = () => loaders.clear();
