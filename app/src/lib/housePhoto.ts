/**
 * The picture at the top of a job: the house's own photo in Odoo when someone
 * set one, else the newest photo from any visit there. Read only. The address
 * of the last one is kept, so it still shows with no signal while the phone
 * has the file. The client is passed in.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { Caller } from './odooHouse';
import { kindOf, photoUri, THUMB_MAX_BYTES } from './odooFiles';

export const HOUSE_PHOTO_KEY = 'odoo-house-photo/v1';
/** Houses whose photo address is remembered. */
const KEEP = 60;

/** Pictures the app saves that aren't of the house. */
const NOT_A_PHOTO = /signature|signed|logo|qr/i;

/** The photo's place in Odoo, or null when nobody took one there. */
export async function findHousePhoto(c: Caller, orderId: number, locationId: number | undefined): Promise<{ data: string } | { id: number; name: string } | null> {
  let orders = [orderId];
  if (locationId) {
    try {
      const [l] = (await c.call('fsm.location', 'read', [[locationId]], { fields: ['image_1024', 'partner_id', 'owner_id'] })) as Record<string, unknown>[];
      const id = (v: unknown) => (Array.isArray(v) ? v[0] : undefined);
      // A house that shares the customer's own contact would show the customer's picture.
      if (typeof l?.image_1024 === 'string' && l.image_1024 && id(l.partner_id) !== id(l.owner_id)) return { data: l.image_1024 };
    } catch {
      // This Odoo has no picture on its houses.
    }
    const rows = (await c.call('fsm.order', 'search_read', [[['location_id', '=', locationId]]], { fields: ['id'], order: 'id desc', limit: 30 })) as { id?: unknown }[];
    orders = [...new Set([orderId, ...rows.flatMap((r) => (typeof r.id === 'number' ? [r.id] : []))])];
  }
  const files = (await c.call('ir.attachment', 'search_read', [[['res_model', '=', 'fsm.order'], ['res_id', 'in', orders], ['mimetype', 'like', 'image/']]], { fields: ['name', 'mimetype', 'file_size'], order: 'id desc', limit: 20 })) as Record<string, unknown>[];
  const f = files.find((x) => typeof x.id === 'number' && typeof x.name === 'string' && kindOf(x.mimetype, x.name) === 'image' && !NOT_A_PHOTO.test(x.name) && !(typeof x.file_size === 'number' && x.file_size > THUMB_MAX_BYTES));
  return f ? { id: f.id as number, name: f.name as string } : null;
}

type Saved = Record<string, { uri: string; photo: number }>;
const readAll = async (): Promise<Saved> => {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(HOUSE_PHOTO_KEY)) ?? '{}') as Saved;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

/** The photo kept from last time, when its file is still on the phone. */
export async function savedHousePhoto(key: string): Promise<{ uri: string; photo: number } | null> {
  const s = (await readAll())[key];
  if (!s?.uri || Platform.OS === 'web') return null;
  try {
    const fs = require('expo-file-system') as typeof import('expo-file-system');
    return new fs.File(s.uri).exists ? s : null;
  } catch {
    return null;
  }
}

/** Reads the photo from Odoo, keeping the one from last time when it is still the newest. */
export async function loadHousePhoto(c: Caller, key: string, orderId: number, locationId: number | undefined): Promise<string | null> {
  const found = await findHousePhoto(c, orderId, locationId);
  if (!found) return null;
  if ('data' in found) return `data:image/${found.data.startsWith('iVBOR') ? 'png' : 'jpeg'};base64,${found.data}`;
  const before = await savedHousePhoto(key);
  if (before?.photo === found.id) return before.uri;
  const uri = await photoUri(c, found);
  if (!uri.startsWith('data:')) {
    const rest = Object.entries(await readAll()).filter(([k]) => k !== key);
    await AsyncStorage.setItem(HOUSE_PHOTO_KEY, JSON.stringify(Object.fromEntries([...rest.slice(-(KEEP - 1)), [key, { uri, photo: found.id }]]))).catch(() => undefined);
  }
  return uri;
}
