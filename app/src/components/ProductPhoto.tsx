import { ReactNode, useEffect, useState } from 'react';
import { Image, StyleProp, View, ViewStyle } from 'react-native';
import { PhotoRef, photoLoader, photoName } from '../lib/productPhotos';
import { useOdoo } from '../lib/useOdoo';

/** A photo from Odoo: undefined while it's being looked up, null when there is none. Tries each in turn and shows the first there is. */
export function usePhoto(source: string | undefined, refs: PhotoRef[]): string | null | undefined {
  const { client } = useOdoo();
  const key = `${source ?? ''}#${refs.map(photoName).join('#')}`;
  // Only a client signed in to the same database may fill that database's photos.
  const same = client && source === `${client.session.url}|${client.session.db}` ? client : null;
  const [got, setGot] = useState<{ key: string; uri: string | null } | null>(null);
  useEffect(() => {
    if (!source || refs.length === 0) return;
    let live = true;
    const loader = photoLoader(source, same);
    (async () => {
      let uri: string | null = null;
      for (const r of refs) {
        uri = await loader.load(r);
        if (uri || !live) break;
      }
      if (live) setGot({ key, uri });
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, same]);
  if (!source || refs.length === 0) return null;
  return got?.key === key ? got.uri : undefined;
}

/** Draws the photo, or `none` when there isn't one. `contain` shows all of it on white, for products; `cover` fills, for category tiles. */
export function ProductPhoto({ uri, fit = 'contain', style, none, testID, label }: { uri: string | null | undefined; fit?: 'contain' | 'cover'; style: StyleProp<ViewStyle>; none?: ReactNode; testID?: string; label?: string }) {
  const [bad, setBad] = useState<string | null>(null);
  const show = uri && bad !== uri ? uri : null;
  return (
    <View style={[style, { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, show && fit === 'contain' && { backgroundColor: '#FFFFFF' }]}>
      {show ? <Image source={{ uri: show }} style={{ width: '100%', height: '100%' }} resizeMode={fit} onError={() => setBad(show)} accessibilityLabel={label} testID={testID} /> : uri === undefined ? null : none}
    </View>
  );
}
