/**
 * The starting lists for the Electrical industry: job types, flat-rate
 * services and quote templates. They are written to Odoo once, when the owner
 * presses "Set up Electrical in Odoo", and are the owner's to edit there. The
 * prices are placeholders to be replaced with the business's own. Kept free of
 * React.
 */
export interface PackJobType {
  name: string;
  minutes: number;
  instructions: string;
}

export interface PackPart {
  /** The internal reference; also how the setup finds a part it made before. */
  code: string;
  name: string;
  /** Placeholder price in cents. */
  cents: number;
}

export interface PackTemplate {
  name: string;
  /** Part codes, one line each. */
  lines: string[];
}

const SAFE = 'Check the power is off and tested before touching anything. ';

export const ELECTRICAL_JOB_TYPES_PACK: PackJobType[] = [
  { name: 'Troubleshoot', minutes: 60, instructions: `${SAFE}Find what is not working, test the circuit, and write down what you found and what it needs.` },
  { name: 'Panel upgrade', minutes: 480, instructions: `${SAFE}Confirm the permit, the utility shut-off time and the new panel size before starting. Label every circuit.` },
  { name: 'Outlet, switch or lighting', minutes: 90, instructions: `${SAFE}Test for power with a tester before and after. Check GFCI and AFCI needs for the room.` },
  { name: 'EV charger install', minutes: 240, instructions: `${SAFE}Check panel capacity, the wire run to the charger and the permit before starting.` },
  { name: 'Ceiling fan', minutes: 90, instructions: `${SAFE}Check the box is rated for a fan before hanging it.` },
  { name: 'Smoke and CO detectors', minutes: 60, instructions: `${SAFE}Test every detector when done and note the install date.` },
  { name: 'Generator or transfer switch', minutes: 360, instructions: `${SAFE}Confirm the permit and that the transfer switch keeps the house off the grid when on generator.` },
  { name: 'Surge protection', minutes: 90, instructions: `${SAFE}Note the panel brand and free breaker spaces first.` },
  { name: 'Electrical inspection', minutes: 90, instructions: 'Do the electrical safety check, take photos of anything flagged, and get the signature.' },
  { name: 'Commercial service call', minutes: 120, instructions: `${SAFE}Check in with the site contact and note any lock-out/tag-out the site requires.` },
  { name: 'Lighting retrofit', minutes: 240, instructions: `${SAFE}Count fixtures, confirm the new fixtures and any lift or ladder needs.` },
  { name: 'Estimate', minutes: 45, instructions: 'Look at the work, take photos and measurements, note permit needs, and quote it.' },
  { name: 'Other', minutes: 60, instructions: SAFE },
];

export const ELECTRICAL_PARTS: PackPart[] = [
  { code: 'ELEC-SVC', name: 'Service call (dispatch fee)', cents: 12900 },
  { code: 'ELEC-HR', name: 'Electrician labor, per hour', cents: 12500 },
  { code: 'ELEC-PANEL-G', name: 'Panel swap, same size and place', cents: 240000 },
  { code: 'ELEC-PANEL-B', name: '200 amp service upgrade with new meter base', cents: 420000 },
  { code: 'ELEC-PANEL-X', name: '400 amp service with sub-panel and EV-ready wiring', cents: 720000 },
  { code: 'ELEC-PERMIT', name: 'Permit fee (passed through)', cents: 0 },
  { code: 'ELEC-EV', name: 'Level 2 EV charger install (short run)', cents: 180000 },
  { code: 'ELEC-EV-RUN', name: 'Extra wire run for EV charger, per foot', cents: 1200 },
  { code: 'ELEC-FAN', name: 'Ceiling fan install', cents: 17500 },
  { code: 'ELEC-OUTLET', name: 'Outlet or switch replaced', cents: 9500 },
  { code: 'ELEC-GFCI', name: 'GFCI or AFCI outlet or breaker', cents: 16500 },
  { code: 'ELEC-SMOKE', name: 'Hardwired smoke or CO detector', cents: 15000 },
  { code: 'ELEC-SURGE', name: 'Whole-home surge protector', cents: 45000 },
  { code: 'ELEC-GEN', name: 'Generator inlet and transfer switch', cents: 190000 },
  { code: 'ELEC-INSPECT', name: 'Electrical safety inspection', cents: 19500 },
];

export const ELECTRICAL_TEMPLATES: PackTemplate[] = [
  { name: 'Panel upgrade: Good', lines: ['ELEC-PANEL-G', 'ELEC-PERMIT'] },
  { name: 'Panel upgrade: Better', lines: ['ELEC-PANEL-B', 'ELEC-PERMIT'] },
  { name: 'Panel upgrade: Best', lines: ['ELEC-PANEL-X', 'ELEC-PERMIT'] },
  { name: 'EV charger install', lines: ['ELEC-EV', 'ELEC-PERMIT'] },
  { name: 'Ceiling fan install', lines: ['ELEC-FAN'] },
  { name: 'Smoke and CO detectors', lines: ['ELEC-SMOKE'] },
  { name: 'Generator inlet and transfer switch', lines: ['ELEC-GEN', 'ELEC-PERMIT'] },
  { name: 'Electrical safety inspection', lines: ['ELEC-INSPECT'] },
];
