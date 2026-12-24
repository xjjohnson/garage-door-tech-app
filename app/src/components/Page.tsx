import { router } from 'expo-router';
import { ComponentRef, createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { BackHandler, Image, Pressable, ScrollView, View } from 'react-native';
import { runBackStep } from '../lib/backStep';
import { Text } from './AppText';
import { Icon } from './Icon';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, touch, type, fs, sp } from '../theme';
import { makeStyles } from '../lib/makeStyles';

const DockContext = createContext<((node: ReactNode) => void) | null>(null);

const ScrollContext = createContext<(y: number) => void>(() => undefined);

/** Scrolls the page so that what sits at `y` in its content comes near the top. Does nothing outside a Page. */
export const usePageScroll = () => useContext(ScrollContext);

export interface Heading {
  title?: string;
  /** A small word at the right, such as Draft. */
  tag?: string;
  /** A picture that takes the place of the title bar and scrolls away; the round buttons stay. */
  photo?: string;
  /** Opens the ⋮ choices. */
  onMenu?: () => void;
}
const HeadingContext = createContext<((h: Heading | null) => void) | null>(null);

/** Changes the heading of the Page it is in: its title, a tag, a photo in its place, a ⋮ button. */
export function PageHeading({ title, tag, photo, onMenu }: Heading) {
  const set = useContext(HeadingContext);
  const menu = useRef(onMenu);
  menu.current = onMenu;
  const hasMenu = !!onMenu;
  useEffect(() => {
    set?.({ title, tag, photo, ...(hasMenu ? { onMenu: () => menu.current?.() } : {}) });
  }, [set, title, tag, photo, hasMenu]);
  useEffect(() => () => set?.(null), [set]);
  return null;
}

/** Puts its children in a bar pinned to the bottom of the page, under the scrolling content. Used inside a Page. */
export function Dock({ children }: { children: ReactNode }) {
  const set = useContext(DockContext);
  useEffect(() => {
    set?.(children);
  });
  useEffect(() => () => set?.(null), [set]);
  // Outside a Page there is nowhere to pin it, so it sits in the flow.
  return set ? null : <>{children}</>;
}

/** A full page over the sections, such as a quote: its title and a big Close button that goes back. */
export function Page({ title, children, testID }: { title: string; children: ReactNode; testID?: string }) {
  const styles = useStyles();
  const [dock, setDock] = useState<ReactNode>(null);
  const [heading, setHeading] = useState<Heading | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollTo = useCallback((y: number) => scroller.current?.scrollTo({ y: Math.max(0, y), animated: true }), []);
  // The phone's back button steps back one level (an opened row, an edit screen) before it leaves the page.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => runBackStep());
    return () => sub.remove();
  }, []);
  const photo = heading?.photo;
  const round = [styles.close, photo ? styles.onPhoto : null];
  const buttonColor = photo ? '#222222' : colors.onHead;
  return (
    <HeadingContext.Provider value={setHeading}>
    <DockContext.Provider value={setDock}>
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']} testID={testID}>
      {/* Inside the safe area, so buttons laid over a photo start below the phone's status bar. */}
      <View style={styles.inside}>
      <View style={[styles.head, photo ? styles.headOver : null]} pointerEvents="box-none">
        <Pressable
          onPress={() => { if (!runBackStep()) router.canGoBack() ? router.back() : router.replace('/jobs'); }}
          accessibilityRole="button"
          accessibilityLabel="Back"
          testID={testID ? `${testID}-close` : undefined}
          style={({ pressed }) => [...round, pressed && styles.pressed]}
        >
          <Icon name="back" size={24} color={buttonColor} />
        </Pressable>
        {photo ? (
          <View style={styles.titleGap} pointerEvents="none" />
        ) : (
          <View style={styles.titleBox}>
            <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
              {heading?.title ?? title}
            </Text>
            {heading?.tag ? <Text style={styles.tag} testID={testID ? `${testID}-tag` : undefined}>{heading.tag}</Text> : null}
          </View>
        )}
        {heading?.onMenu ? (
          <Pressable onPress={heading.onMenu} accessibilityRole="button" accessibilityLabel="More choices" testID={testID ? `${testID}-menu` : undefined} style={({ pressed }) => [...round, pressed && styles.pressed]}>
            <Text style={[styles.dots, { color: buttonColor }]}>⋮</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView ref={scroller} style={styles.root} contentContainerStyle={photo ? undefined : styles.content} keyboardShouldPersistTaps="handled">
        {photo ? <Image source={{ uri: photo }} style={styles.photo} resizeMode="cover" accessibilityLabel="Photo of the house" testID={testID ? `${testID}-photo` : undefined} /> : null}
        <View style={photo ? [styles.content, styles.lifted] : styles.plain}>
          <ScrollContext.Provider value={scrollTo}>{children}</ScrollContext.Provider>
        </View>
      </ScrollView>
      {dock ? (
        <View style={styles.dock} testID={testID ? `${testID}-dock` : undefined}>
          {dock}
        </View>
      ) : null}
      </View>
    </SafeAreaView>
    </DockContext.Provider>
    </HeadingContext.Provider>
  );
}

const useStyles = makeStyles(() => ({
  root: { flex: 1, backgroundColor: colors.bg },
  inside: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: sp(12), paddingHorizontal: sp(16), paddingVertical: sp(10), backgroundColor: colors.head },
  titleBox: { flex: 1, gap: sp(4) },
  title: { fontSize: type.big, fontWeight: '800', color: colors.onHead },
  close: { width: touch.min - 4, height: touch.min - 4, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  headOver: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, backgroundColor: 'transparent' },
  onPhoto: { backgroundColor: '#FFFFFF' },
  titleGap: { flex: 1 },
  tag: { alignSelf: 'flex-start', fontSize: fs(14), fontWeight: '800', color: colors.onHead, backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: sp(12), paddingVertical: sp(5), borderRadius: radius.pill, overflow: 'hidden' },
  dots: { fontSize: fs(24), fontWeight: '800' },
  photo: { width: '100%', height: 180 },
  lifted: { marginTop: -22, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: colors.bg },
  plain: { gap: sp(14) },
  pressed: { backgroundColor: 'rgba(255,255,255,0.35)' },
  dock: { padding: sp(12), gap: sp(8), backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line },
  content: { padding: sp(16), paddingBottom: sp(48), gap: sp(14) },
}));
