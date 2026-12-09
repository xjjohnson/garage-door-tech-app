import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Linking } from 'react-native';
import WebView from 'react-native-webview';
import { addressKey, addressParts, cached, geocodeAddress, geoQueries, GEOCODE_STORAGE_KEY, GeoFetch, googleNavLink, googleSearchLink, googleRouteLink, lookUp, miles, MISS_RETRY_MS, nominatimUrl, parseCache, wazeNavLink } from '../lib/geocode';
import { DEFAULT_MATCH_FORM } from '../lib/forms';
import { INVOICES_STORAGE_KEY } from '../lib/invoices';
import { createJob, JOBS_STORAGE_KEY } from '../lib/jobs';
import { mapHtml, parseMapMessage, setDataScript } from '../lib/mapHtml';
import { Appointment, SCHEDULE_STORAGE_KEY } from '../lib/schedule';
import { setGeocodeDeps } from '../lib/useGeocode';
import { routeStops } from '../screens/TodayMapScreen';
import { visitAddress } from '../lib/useVisits';
import { renderApp } from '../testing/renderApp';

const injected = (WebView as unknown as { injected: string[] }).injected;

const PLACES: Record<string, { lat: string; lon: string } | undefined> = {
  '1 elm st': { lat: '40.00', lon: '-75.00' },
  '9 oak ave': { lat: '40.05', lon: '-75.02' },
  '5 far rd': { lat: '42.00', lon: '-70.00' },
  '7 pine ln': { lat: '40.02', lon: '-75.01' },
};

function fakeNominatim() {
  const asked: string[] = [];
  const fetchFn: GeoFetch = async (url) => {
    const q = decodeURIComponent(new URL(url).searchParams.get('q') ?? '');
    asked.push(q);
    const hit = PLACES[addressKey(q)];
    return { ok: true, json: async () => (hit ? [hit] : []) };
  };
  return { fetchFn, asked };
}

const at = (h: number) => {
  const d = new Date();
  d.setHours(h, 0, 0, 0);
  return d.getTime();
};

describe('geocoding and map links (plain logic)', () => {
  it('keys, caches and retries misses after a week', () => {
    expect(addressKey('  1 Elm St ,Springfield  ')).toBe('1 elm st, springfield');
    const c = parseCache(JSON.stringify({ '1 elm st': { p: { lat: 1, lon: 2 }, t: 5 }, 'nope': { p: null, t: 10 }, bad: { p: 'x' } }));
    expect(Object.keys(c)).toEqual(['1 elm st', 'nope']);
    expect(cached(c, '1 Elm St', 100)).toEqual({ lat: 1, lon: 2 });
    expect(cached(c, 'nope', 11)).toBeNull();
    expect(cached(c, 'nope', 11 + MISS_RETRY_MS)).toBeUndefined();
    expect(cached(c, 'new', 0)).toBeUndefined();
    expect(parseCache('garbage')).toEqual({});
  });

  it('asks Nominatim with the app name and reads the answer', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const point = await lookUp(async (url, init) => {
      seen.push({ url, headers: init.headers });
      return { ok: true, json: async () => [{ lat: '40.1', lon: '-75.2' }] };
    }, '1 Elm St');
    expect(point).toEqual({ lat: 40.1, lon: -75.2 });
    expect(seen[0].url).toBe(nominatimUrl('1 Elm St'));
    expect(seen[0].url).toMatch(/^https:\/\/nominatim\.openstreetmap\.org\/search\?format=jsonv2&limit=1&countrycodes=us&q=1%20Elm%20St$/);
    expect(seen[0].headers['User-Agent']).toMatch(/Johnsons/);
    expect(await lookUp(async () => ({ ok: true, json: async () => [] }), 'x')).toBeNull();
    await expect(lookUp(async () => ({ ok: false, json: async () => [] }), 'x')).rejects.toThrow();
  });

  it('measures miles and builds Google Maps and Waze links', () => {
    expect(miles({ lat: 40, lon: -75 }, { lat: 41, lon: -75 })).toBeCloseTo(69.1, 0);
    expect(googleNavLink('1 Elm St', { lat: 40, lon: -75 })).toBe('https://www.google.com/maps/dir/?api=1&destination=40%2C-75&travelmode=driving');
    expect(googleNavLink('1 Elm St')).toBe('https://www.google.com/maps/dir/?api=1&destination=1%20Elm%20St&travelmode=driving');
    expect(wazeNavLink('1 Elm St', { lat: 40, lon: -75 })).toBe('https://waze.com/ul?ll=40,-75&navigate=yes');
    expect(wazeNavLink('1 Elm St')).toBe('https://waze.com/ul?q=1%20Elm%20St&navigate=yes');
    expect(googleRouteLink(['1 Elm St', '', '9 Oak Ave', '7 Pine Ln'])).toBe('https://www.google.com/maps/dir/?api=1&destination=7%20Pine%20Ln&travelmode=driving&waypoints=1%20Elm%20St%7C9%20Oak%20Ave');
    expect(googleRouteLink([])).toBeUndefined();
  });

  it('numbers the day in order and marks the next stop', () => {
    const base = { minutes: 60, phone: '', what: '', createdAt: 1, updatedAt: 1 };
    const stops = routeStops(
      [
        { ...base, id: 'b', start: at(13), name: 'B', address: '9 Oak Ave', status: 'booked' },
        { ...base, id: 'a', start: at(9), name: 'A', address: '1 Elm St', status: 'done' },
        { ...base, id: 'x', start: at(10), name: 'X', address: '', status: 'cancelled' },
        { ...base, id: 'c', start: at(15), name: 'C', address: '7 Pine Ln', status: 'booked' },
      ],
      at(11),
    );
    expect(stops.map((s) => [s.label, s.kind, s.appointment?.id])).toEqual([['1', 'done', 'a'], ['2', 'next', 'b'], ['3', 'stop', 'c']]);
  });

  it('builds a page that loads Leaflet with OpenStreetMap tiles and talks back', () => {
    const html = mapHtml('#002D04');
    expect(html).toMatch(/unpkg\.com\/leaflet@1\.9\.4\/dist\/leaflet\.js/);
    expect(html).toMatch(/tile\.openstreetmap\.org/);
    expect(html).toMatch(/OpenStreetMap contributors/);
    expect(parseMapMessage('{"type":"pick","id":"stop-a"}')).toEqual({ type: 'pick', id: 'stop-a' });
    expect(parseMapMessage('{"type":"pick"}')).toBeNull();
    expect(parseMapMessage('nope')).toBeNull();
    expect(setDataScript({ pins: [{ id: '</script>', lat: 1, lon: 2, label: '1', kind: 'stop' }], route: [], fit: true })).toBe(
      'window.setData && window.setData({"pins":[{"id":"</script>","lat":1,"lon":2,"label":"1","kind":"stop"}],"route":[],"fit":true}); true;',
    );
  });
});

describe('the Dispatch map with nothing booked', () => {
  it('looks at the business address, and draws jobs that need the dispatcher in red', () => {
    const html = mapHtml('#002D04');
    expect(html).toContain('map.setView(d.home, 10)');
    expect(html).toContain('.pin.late');
    expect(html).toContain('.pin.unassigned');
    expect(setDataScript({ pins: [{ id: 'need-late-1', lat: 1, lon: 2, label: '!', kind: 'late' }], route: [], fit: true, home: [30, -97] })).toContain('"home":[30,-97]');
  });
});

describe('finding addresses that are typed any which way', () => {
  it('splits street, city and ZIP', () => {
    expect(addressParts('400 Northern Flicker St, Austin 78640')).toEqual({ street: '400 Northern Flicker St', city: 'Austin', zip: '78640' });
    expect(addressParts('1250 robert s light blvd, buda TX 78610-1234')).toEqual({ street: '1250 robert s light blvd', city: 'buda', zip: '78610' });
    expect(addressParts('400 Northern Flicker St Kyle 78640')).toEqual({ street: '400 Northern Flicker St', city: 'Kyle', zip: '78640' });
    expect(addressParts('12345 Main St')).toEqual({ street: '12345 Main St', city: '', zip: '' });
    expect(addressParts('9 Oak Ave')).toEqual({ street: '9 Oak Ave', city: '', zip: '' });
  });

  it('asks the whole address, then street and ZIP, then street and city, then the ZIP for a rough pin', () => {
    expect(geoQueries('400 Northern Flicker St, Austin 78640')).toEqual([
      { params: { q: '400 Northern Flicker St, Austin 78640' }, approx: false },
      { params: { street: '400 Northern Flicker St', postalcode: '78640' }, approx: false },
      { params: { q: '400 Northern Flicker St, Austin' }, approx: false },
      { params: { postalcode: '78640' }, approx: true },
    ]);
    expect(geoQueries('9 Oak Ave')).toEqual([{ params: { q: '9 Oak Ave' }, approx: false }]);
    expect(nominatimUrl({ street: '400 Northern Flicker St', postalcode: '78640' })).toBe(
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=us&street=400%20Northern%20Flicker%20St&postalcode=78640',
    );
    expect(googleSearchLink('400 Northern Flicker St')).toBe('https://www.google.com/maps/search/?api=1&query=400%20Northern%20Flicker%20St');
  });

  it('falls back until one finds it, waiting between tries, and marks a ZIP-only pin', async () => {
    const asked: string[] = [];
    let paced = 0;
    const answer = (hit: (u: URLSearchParams) => boolean): GeoFetch => async (url) => {
      const u = new URL(url).searchParams;
      asked.push(u.toString());
      return { ok: true, json: async () => (hit(u) ? [{ lat: '30.0', lon: '-97.8' }] : []) };
    };
    // A city that doesn't match the ZIP: found by street and ZIP.
    const p = await geocodeAddress(answer((u) => u.get('street') !== null), '400 Northern Flicker St, Austin 78640', async () => {
      paced++;
    });
    expect(p).toEqual({ lat: 30, lon: -97.8 });
    expect(asked).toHaveLength(2);
    expect(paced).toBe(1);
    // A street OpenStreetMap doesn't have yet: the middle of the ZIP, marked rough.
    expect(await geocodeAddress(answer((u) => u.get('postalcode') !== null && u.get('street') === null), '1 New Rd, Kyle 78640')).toEqual({ lat: 30, lon: -97.8, approx: true });
    expect(await geocodeAddress(answer(() => false), '1 New Rd, Kyle 78640')).toBeNull();
    expect(parseCache(JSON.stringify({ a: { p: { lat: 1, lon: 2, approx: true }, t: 1 } })).a.p).toEqual({ lat: 1, lon: 2, approx: true });
  });
});

describe('Today › Map', () => {
  let reset: () => void;
  let openURL: jest.SpyInstance;
  let nominatim: ReturnType<typeof fakeNominatim>;
  const settle = async (n = 12) => {
    for (let k = 0; k < n; k++) await act(async () => undefined);
  };

  let clock: jest.SpyInstance;
  beforeEach(async () => {
    // The visits sit at 9 pm and 10 pm today, so pin "now" to 8 am: the test must not depend on when it runs.
    clock = jest.spyOn(Date, 'now').mockReturnValue(at(8));
    await AsyncStorage.clear();
    injected.length = 0;
    nominatim = fakeNominatim();
    reset = setGeocodeDeps({ fetchFn: nominatim.fetchFn, sleep: async () => undefined });
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });
  afterEach(() => {
    reset();
    clock.mockRestore();
    openURL.mockRestore();
  });

  const visits = () => {
    const base = { minutes: 60, phone: '555-010-0100', createdAt: 1, updatedAt: 1, status: 'booked' };
    return [
      { ...base, id: 'v1', start: at(23) - 3600000 * 2, name: 'Pat Lee', address: '1 Elm St', what: 'Broken spring' },
      { ...base, id: 'v2', start: at(23) - 3600000, name: 'Sam Ortiz', address: '9 Oak Ave', what: 'Tune-up' },
    ];
  };
  const pickPin = async (id: string) => {
    const props = screen.getByTestId('map-webview').props.webProps;
    await act(async () => props.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'pick', id }) } }));
  };

  it('pins the day in order, navigates, and remembers addresses', async () => {
    await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(visits()));
    await renderApp();
    await settle();
    await fireEvent.press(within(screen.getByTestId('today-view')).getByText('Map'));
    await settle();
    const props = screen.getByTestId('map-webview').props.webProps;
    expect(props.source.html).toMatch(/leaflet/);
    await act(async () => props.onMessage({ nativeEvent: { data: '{"type":"ready"}' } }));
    await settle();

    expect(nominatim.asked).toEqual(['1 Elm St', '9 Oak Ave']);
    const last = injected.at(-1)!;
    const dow = new Date().toLocaleDateString('en-US', { weekday: 'short' });
    expect(last).toContain(`"id":"stop-v1","lat":40,"lon":-75,"label":"${dow}","kind":"next","color":"#1B6E3A"`);
    expect(last).toContain(`"id":"stop-v2","lat":40.05,"lon":-75.02,"label":"${dow}","kind":"stop","color":"#1B6E3A"`);
    expect(last).toContain('"route":[[40,-75],[40.05,-75.02]]');
    expect(screen.getByTestId('map-row-stop-v1')).toHaveTextContent(/1 · Pat Lee.*1 Elm St · Broken spring/);

    await pickPin('stop-v2');
    expect(screen.getByTestId('map-selected')).toHaveTextContent(/2 · Sam Ortiz.*3\.6 mi from 1/);
    await fireEvent.press(screen.getByTestId('map-nav-google'));
    expect(openURL).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=40.05%2C-75.02&travelmode=driving');
    await fireEvent.press(screen.getByTestId('map-nav-waze'));
    expect(openURL).toHaveBeenLastCalledWith('https://waze.com/ul?ll=40.05,-75.02&navigate=yes');
    await fireEvent.press(screen.getByTestId('map-route'));
    expect(openURL).toHaveBeenLastCalledWith(expect.stringMatching(/destination=9%20Oak%20Ave.*waypoints=1%20Elm%20St$/));

    const saved = parseCache(await AsyncStorage.getItem(GEOCODE_STORAGE_KEY));
    expect(saved['9 oak ave'].p).toEqual({ lat: 40.05, lon: -75.02 });
  });

  it('has the week strip under the map and shows the picked day\'s stops', async () => {
    const list = visits();
    const tomorrow = { ...list[0], id: 'v9', start: list[0].start + 86_400_000, name: 'Dana Cruz', address: '7 Pine Ln' };
    await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify([...list, tomorrow]));
    await renderApp();
    await settle();
    await fireEvent.press(within(screen.getByTestId('today-view')).getByText('Map'));
    await settle();
    await act(async () => screen.getByTestId('map-webview').props.webProps.onMessage({ nativeEvent: { data: '{"type":"ready"}' } }));
    await settle();
    // The map shows the whole week: tomorrow's pin is there, in its own colour, fainter than today's.
    const pins = injected.at(-1)!;
    expect(pins).toContain('"id":"stop-v9"');
    expect(pins).toMatch(/"id":"stop-v9"[^}]*"color":"#1F5FA8","dim":true/);
    expect(pins).not.toMatch(/"id":"stop-v1"[^}]*"dim"/);
    expect(screen.getByTestId('map-day')).toHaveTextContent(/Today · 2 visits/);
    expect(screen.getByTestId('day-1').props.accessibilityLabel).toMatch(/1 visit/);
    await fireEvent.press(screen.getByTestId('day-1'));
    await settle();
    expect(screen.getByTestId('map-day')).toHaveTextContent(/Tomorrow · 1 visit/);
    expect(screen.getByTestId('map-row-stop-v9')).toHaveTextContent(/1 · Dana Cruz/);
    expect(screen.queryByTestId('map-row-stop-v1')).toBeNull();
    // Tapping a pin from another day switches to that day.
    await pickPin('stop-v1');
    expect(screen.getByTestId('map-day')).toHaveTextContent(/Today · 2 visits/);
  });

  it('uses the address on the visit\'s job when the visit itself has none', async () => {
    const [v1] = visits();
    const job = createJob({ mode: 'match', form: DEFAULT_MATCH_FORM }, { customer: 'Pat Lee', address: '1 Elm St', phone: '', notes: '' }, { title: '' }, 1, 'j1');
    await AsyncStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify([job]));
    await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...v1, address: '', jobId: 'j1' }]));
    await renderApp();
    await settle();
    await fireEvent.press(within(screen.getByTestId('today-view')).getByText('Map'));
    await settle();
    await act(async () => screen.getByTestId('map-webview').props.webProps.onMessage({ nativeEvent: { data: '{"type":"ready"}' } }));
    await settle();
    expect(screen.getByTestId('map-status')).not.toHaveTextContent(/no address/);
    expect(nominatim.asked).toEqual(['1 Elm St']);
    expect(injected.at(-1)!).toContain('"id":"stop-v1"');
  });

  it('finds the address the job screen shows: the one picked there, or the job\'s customer\'s', () => {
    const base = { ...visits()[0], id: 'odoo-39', address: '', jobId: undefined, customerId: undefined } as unknown as Appointment;
    const blank = createJob({ mode: 'match', form: DEFAULT_MATCH_FORM }, { customer: 'Flash', address: '', phone: '', notes: '' }, { title: '' }, 1, 'j39');
    const job = { ...blank, odooJob: { model: 'fsm.order' as const, id: 39, name: 'FO039' } };
    const picked = { ...job, ticket: { lines: [], shipTo: { id: 7, address: '912 Rockmoor Drive, Georgetown 78626' } } } as typeof job;
    expect(visitAddress(base, [picked])).toBe('912 Rockmoor Drive, Georgetown 78626');
    const viaCustomer = { ...job, customerId: 'c1' };
    const cust = [{ id: 'c1', name: 'Flash', phone: '', email: '', address: '5 Far Rd', notes: '', odooId: 12, createdAt: 1, updatedAt: 1 }] as unknown as Parameters<typeof visitAddress>[2];
    expect(visitAddress(base, [viaCustomer], cust)).toBe('5 Far Rd');
    const house = { 12: [{ id: 1, type: 'delivery' as const, name: '', address: '1 Elm St', phone: '', email: '' }] };
    expect(visitAddress(base, [viaCustomer], cust, house)).toBe('1 Elm St');
    expect(visitAddress(base, [job])).toBe('');
  });

  it('lists addresses it could not place, with Google Maps and Try again', async () => {
    await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify([{ ...visits()[0], address: '400 Northern Flicker St, Austin 78640', name: 'Kim' }]));
    await renderApp();
    await settle();
    await fireEvent.press(within(screen.getByTestId('today-view')).getByText('Map'));
    await settle();
    // Nothing matches at all (not even the ZIP) in the pretend Nominatim.
    expect(nominatim.asked).toEqual(['400 Northern Flicker St, Austin 78640', '', '400 Northern Flicker St, Austin', '']);
    expect(screen.queryByTestId('map-problems')).toBeNull();
    await fireEvent.press(screen.getByTestId('map-problems-toggle'));
    expect(screen.getByTestId('map-problem-stop-v1')).toHaveTextContent(/Kim.*400 Northern Flicker St, Austin 78640 · not found/);
    await fireEvent.press(screen.getByTestId('map-search-stop-v1'));
    expect(openURL).toHaveBeenLastCalledWith('https://www.google.com/maps/search/?api=1&query=400%20Northern%20Flicker%20St%2C%20Austin%2078640');

    // The street turns up in OpenStreetMap: Try again finds it.
    PLACES['400 northern flicker st, austin'] = { lat: '30.0', lon: '-97.8' };
    await fireEvent.press(screen.getByTestId('map-retry-stop-v1'));
    await settle();
    delete PLACES['400 northern flicker st, austin'];
    expect(screen.queryByTestId('map-problems-toggle')).toBeNull();
    await act(async () => screen.getByTestId('map-webview').props.webProps.onMessage({ nativeEvent: { data: '{"type":"ready"}' } }));
    await settle();
    expect(injected.at(-1)).toContain('"id":"stop-v1","lat":30,"lon":-97.8');
  });

  it('opens the job from a pin', async () => {
    await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(visits()));
    const app = await renderApp();
    await settle();
    await fireEvent.press(within(screen.getByTestId('today-view')).getByText('Map'));
    await settle();
    await pickPin('stop-v1');
    await fireEvent.press(screen.getByTestId('map-open-job'));
    expect(app.getPathname()).toMatch(/^\/job\//);
  });

  it('shows customers who owe money near the route, not far ones, and says which addresses it could not find', async () => {
    await AsyncStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify([...visits(), { ...visits()[0], id: 'v3', address: '404 Nowhere', name: 'Lost' }]));
    const inv = (id: string, address: string, billTo: string) => ({
      id, number: id, jobId: 'j', billTo, address, tier: 'good', lines: [{ id: 'l', label: 'Spring', qty: 1, cents: 25000 }], subtotal: 25000, tax: 0, total: 25000, payments: [], createdAt: 1, updatedAt: 1,
    });
    await AsyncStorage.setItem(INVOICES_STORAGE_KEY, JSON.stringify([inv('1001', '7 Pine Ln', 'Kim Park'), inv('1002', '5 Far Rd', 'Far Away')]));
    await renderApp();
    await settle();
    await fireEvent.press(within(screen.getByTestId('today-view')).getByText('Map'));
    await settle();
    await fireEvent.press(screen.getByTestId('map-nearby'));
    await settle();
    expect(screen.getByTestId('map-row-owed-1001')).toHaveTextContent(/\$.*Kim Park owes \$250(?!\d)/);
    expect(screen.queryByTestId('map-row-owed-1002')).toBeNull();
    expect(screen.getByTestId('map-status')).toHaveTextContent(/1 nearby/);
    expect(screen.getByTestId('map-problems-toggle')).toHaveTextContent(/1 address not found/);
    await pickPin('owed-1001');
    expect(screen.getByTestId('map-selected')).toHaveTextContent(/Kim Park owes/);
    expect(screen.queryByTestId('map-open-job')).toBeNull();
  });
});
