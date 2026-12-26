/**
 * Electrical calculators. The first group is plain physics (Ohm's law, power,
 * voltage drop). The second uses NEC tables from data.ts: wire ampacity,
 * breaker size, conduit fill, box fill and the dwelling load. Every table
 * result carries its source. These are a guide: the tech checks the local
 * code. Kept free of React and of dependencies.
 */
import {
  AMPACITY,
  AMPACITY_SOURCE,
  BOX_FILL_PER_WIRE,
  BOX_FILL_SOURCE,
  CIRCULAR_MILS,
  CONDUIT_AREA,
  CONDUIT_SOURCE,
  ConduitType,
  DWELLING,
  DWELLING_SOURCE,
  FILL_LIMITS,
  FILL_SOURCE,
  K,
  Material,
  SERVICE_SIZES,
  SIZES,
  SMALL_CONDUCTOR_LIMIT,
  Source,
  STANDARD_BREAKERS,
  STANDARD_BREAKERS_SOURCE,
  TempC,
  THHN_AREA,
  THHN_SOURCE,
  TRADE_SIZES,
  TradeSize,
  WireSize,
} from './data';

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/* ------------------------------------------------------------ Physics */

export interface Ohms {
  volts?: number;
  amps?: number;
  ohms?: number;
  watts?: number;
}

/** Fills in the rest of Ohm's law and power from any two of volts, amps, ohms and watts. Undefined when fewer than two are given or the numbers can't work. */
export function ohmsLaw(i: Ohms): Required<Ohms> | undefined {
  const { volts: v, amps: a, ohms: r, watts: p } = i;
  const ok = (x: number | undefined): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
  let V: number, A: number, R: number, P: number;
  if (ok(v) && ok(a)) [V, A, R, P] = [v, a, v / a, v * a];
  else if (ok(v) && ok(r)) [V, A, R, P] = [v, v / r, r, (v * v) / r];
  else if (ok(v) && ok(p)) [V, A, R, P] = [v, p / v, (v * v) / p, p];
  else if (ok(a) && ok(r)) [V, A, R, P] = [a * r, a, r, a * a * r];
  else if (ok(a) && ok(p)) [V, A, R, P] = [p / a, a, p / (a * a), p];
  else if (ok(r) && ok(p)) [V, A, R, P] = [Math.sqrt(p * r), Math.sqrt(p / r), r, p];
  else return undefined;
  return { volts: round(V, 3), amps: round(A, 3), ohms: round(R, 3), watts: round(P, 2) };
}

export type Phase = 'single' | 'three';

export interface LoadInput {
  volts: number;
  phase: Phase;
  /** Power factor, 0 to 1. */
  powerFactor?: number;
}

/** Amps from kilowatts. Single phase: kW x 1000 / (V x PF). Three phase: kW x 1000 / (V x 1.732 x PF). */
export function ampsFromKw(kw: number, l: LoadInput): number | undefined {
  const pf = l.powerFactor ?? 1;
  if (!(kw > 0) || !(l.volts > 0) || !(pf > 0 && pf <= 1)) return undefined;
  return round((kw * 1000) / (l.volts * (l.phase === 'three' ? Math.sqrt(3) : 1) * pf), 2);
}

/** Kilowatts from amps. */
export function kwFromAmps(amps: number, l: LoadInput): number | undefined {
  const pf = l.powerFactor ?? 1;
  if (!(amps > 0) || !(l.volts > 0) || !(pf > 0 && pf <= 1)) return undefined;
  return round((amps * l.volts * (l.phase === 'three' ? Math.sqrt(3) : 1) * pf) / 1000, 3);
}

export interface VoltageDrop {
  /** Volts lost along the wire. */
  drop: number;
  /** As a percent of the supply. */
  percent: number;
  /** Volts at the load. */
  atLoad: number;
  /** True at 3 percent or less, the usual goal for a branch circuit. */
  within3: boolean;
  /** True at 5 percent or less, the usual goal for feeder plus branch together. */
  within5: boolean;
  source: Source;
}

/** Voltage drop for a one-way run of `feet`: 2KIL/CM for single phase, 1.732KIL/CM for three phase. */
export function voltageDrop(i: { amps: number; feet: number; volts: number; phase: Phase; size: WireSize; material: Material }): VoltageDrop | undefined {
  if (!(i.amps > 0) || !(i.feet > 0) || !(i.volts > 0)) return undefined;
  const cm = CIRCULAR_MILS[i.size];
  const factor = i.phase === 'three' ? Math.sqrt(3) : 2;
  const drop = (factor * K[i.material] * i.amps * i.feet) / cm;
  const percent = (drop / i.volts) * 100;
  return { drop: round(drop, 2), percent: round(percent, 2), atLoad: round(i.volts - drop, 1), within3: percent <= 3, within5: percent <= 5, source: { book: 'NEC 2023', ref: 'Chapter 9, Table 8, with 210.19(A) Informational Note' } };
}

/** The smallest wire that keeps the drop to `maxPercent` (3 by default). */
export function wireForDrop(i: { amps: number; feet: number; volts: number; phase: Phase; material: Material; maxPercent?: number }): WireSize | undefined {
  const max = i.maxPercent ?? 3;
  const have = SIZES.filter((s) => AMPACITY[i.material][s]);
  return have.find((s) => (voltageDrop({ ...i, size: s })?.percent ?? Infinity) <= max);
}

/* ----------------------------------------------------- Wire and breaker */

export interface Ampacity {
  size: WireSize;
  amps: number;
  tempC: TempC;
  material: Material;
  source: Source;
}

const COL: Record<TempC, 0 | 1 | 2> = { 60: 0, 75: 1, 90: 2 };

/** Table 310.16 ampacity of a size, in the 60, 75 or 90 C column. */
export function ampacity(size: WireSize, material: Material, tempC: TempC): Ampacity | undefined {
  const row = AMPACITY[material][size];
  return row ? { size, amps: row[COL[tempC]], tempC, material, source: AMPACITY_SOURCE } : undefined;
}

/** The smallest wire whose table ampacity carries `amps` in the chosen column. */
export function wireForAmps(amps: number, material: Material, tempC: TempC): Ampacity | undefined {
  if (!(amps > 0)) return undefined;
  for (const s of SIZES) {
    const a = ampacity(s, material, tempC);
    if (a && a.amps >= amps) return a;
  }
  return undefined;
}

/** The most breaker a small conductor may have (240.4(D)): 14 AWG copper 15, 12 AWG 20, 10 AWG 30; aluminum 12 AWG 15, 10 AWG 25. */
export const maxBreakerFor = (size: WireSize, material: Material, tempC: TempC): number | undefined => {
  const a = ampacity(size, material, tempC);
  if (!a) return undefined;
  const small = SMALL_CONDUCTOR_LIMIT[material][size];
  return small !== undefined ? Math.min(small, a.amps) : a.amps;
};

export interface BreakerChoice {
  /** The load the breaker must carry: 125 percent of a continuous load. */
  required: number;
  breaker: number;
  wire: Ampacity;
  sources: Source[];
}

/** The standard breaker for a load, and the smallest wire it may protect. A continuous load (3 hours or more) counts at 125 percent. */
export function breakerFor(loadAmps: number, o: { continuous: boolean; material: Material; tempC: TempC }): BreakerChoice | undefined {
  if (!(loadAmps > 0)) return undefined;
  const required = round(o.continuous ? loadAmps * 1.25 : loadAmps, 2);
  const breaker = STANDARD_BREAKERS.find((b) => b >= required);
  if (!breaker) return undefined;
  for (const s of SIZES) {
    const max = maxBreakerFor(s, o.material, o.tempC);
    const a = ampacity(s, o.material, o.tempC);
    if (a && max !== undefined && max >= breaker && a.amps >= required) return { required, breaker, wire: a, sources: [STANDARD_BREAKERS_SOURCE, AMPACITY_SOURCE, { book: 'NEC 2023', ref: '240.4(D), 210.20(A)' }] };
  }
  return undefined;
}

/* ------------------------------------------------------------ Conduit */

export interface ConduitResult {
  /** Total area of the wires, square inches. */
  wireArea: number;
  /** Share of the conduit the wires may fill. */
  limit: number;
  /** The smallest trade size that passes, or undefined when none up to 4 inch does. */
  tradeSize?: TradeSize;
  /** Percent full in that size. */
  percentFull?: number;
  count: number;
  sources: Source[];
}

/** Smallest conduit for THHN/THWN wires. Include the ground wire in the list. */
export function conduitFor(wires: { size: WireSize; count: number }[], type: ConduitType): ConduitResult | undefined {
  const list = wires.filter((w) => w.count > 0);
  const count = list.reduce((n, w) => n + w.count, 0);
  if (!count) return undefined;
  let area = 0;
  for (const w of list) {
    const a = THHN_AREA[w.size];
    if (a === undefined) return undefined;
    area += a * w.count;
  }
  const limit = count === 1 ? FILL_LIMITS.one : count === 2 ? FILL_LIMITS.two : FILL_LIMITS.many;
  const size = TRADE_SIZES.find((t) => area <= CONDUIT_AREA[type][t] * limit);
  return {
    wireArea: round(area, 4),
    limit,
    count,
    ...(size ? { tradeSize: size, percentFull: round((area / CONDUIT_AREA[type][size]) * 100, 1) } : {}),
    sources: [FILL_SOURCE, CONDUIT_SOURCE(type), THHN_SOURCE],
  };
}

/* ---------------------------------------------------------------- Box */

export interface BoxFillInput {
  /** The box's own volume, cubic inches. */
  boxCubicInches: number;
  /** Conductors that start outside the box and end in it, and ones that run through: each counts once. Key is the AWG size. */
  wires: Record<string, number>;
  /** The largest equipment grounding wire's AWG size, when the box has any: all the grounds count once. */
  groundSize?: string;
  /** Internal cable clamps present (one count, sized to the largest wire). */
  clamps?: boolean;
  /** Switches and outlets: each counts twice, sized to the largest wire connected to it. */
  devices?: number;
  /** Light fixture studs and hickeys: each counts once. */
  fittings?: number;
}

export interface BoxFillResult {
  neededCubicInches: number;
  boxCubicInches: number;
  fits: boolean;
  /** The wire size used for clamps, devices and fittings. */
  largest: string;
  source: Source;
}

/** Box fill under 314.16(B). Undefined if a size isn't in the table. */
export function boxFill(i: BoxFillInput): BoxFillResult | undefined {
  const sizes = Object.entries(i.wires).filter(([, n]) => n > 0).map(([s]) => s);
  if (!sizes.length) return undefined;
  if (sizes.some((s) => BOX_FILL_PER_WIRE[s] === undefined) || (i.groundSize && BOX_FILL_PER_WIRE[i.groundSize] === undefined)) return undefined;
  const all = [...sizes, ...(i.groundSize ? [i.groundSize] : [])];
  // Largest wire = smallest AWG number.
  const largest = all.reduce((a, b) => (Number(b) < Number(a) ? b : a));
  const per = BOX_FILL_PER_WIRE[largest];
  let need = 0;
  for (const [s, n] of Object.entries(i.wires)) if (n > 0) need += n * BOX_FILL_PER_WIRE[s];
  if (i.groundSize) need += BOX_FILL_PER_WIRE[i.groundSize];
  if (i.clamps) need += per;
  need += (i.devices ?? 0) * 2 * per;
  need += (i.fittings ?? 0) * per;
  return { neededCubicInches: round(need, 2), boxCubicInches: i.boxCubicInches, fits: need <= i.boxCubicInches, largest, source: BOX_FILL_SOURCE };
}

/* ------------------------------------------------------ Dwelling load */

export interface DwellingInput {
  squareFeet: number;
  /** Small appliance circuits, 2 or more in a kitchen. */
  smallApplianceCircuits?: number;
  laundry?: boolean;
  /** Fixed appliances (dishwasher, water heater, disposal) in volt-amperes, added up, and how many there are. */
  fixedApplianceVa?: number;
  fixedApplianceCount?: number;
  /** One electric range, in kilowatts. */
  rangeKw?: number;
  /** Electric dryer nameplate, volt-amperes. 0 for none. */
  dryerVa?: number;
  /** Heating and air conditioning: only the larger counts, since they don't run together. */
  heatingVa?: number;
  coolingVa?: number;
  /** The largest motor (often the AC compressor), volt-amperes: 25 percent more. */
  largestMotorVa?: number;
}

export interface DwellingResult {
  generalVa: number;
  generalDemandVa: number;
  fixedVa: number;
  rangeVa: number;
  dryerVa: number;
  heatCoolVa: number;
  motorVa: number;
  totalVa: number;
  amps: number;
  /** The smallest listed service that carries it. */
  service?: number;
  source: Source;
}

/** Standard-method dwelling load at 240 volts. */
export function dwellingLoad(i: DwellingInput): DwellingResult | undefined {
  if (!(i.squareFeet > 0)) return undefined;
  const D = DWELLING;
  const general = i.squareFeet * D.lightingVaPerSqFt + (i.smallApplianceCircuits ?? 2) * D.circuitVa + (i.laundry === false ? 0 : D.circuitVa);
  const generalDemand = general <= D.firstVa ? general : D.firstVa + Math.min(general - D.firstVa, D.nextLimitVa - D.firstVa) * D.nextFactor + Math.max(0, general - D.nextLimitVa) * D.overFactor;
  const fixedRaw = i.fixedApplianceVa ?? 0;
  const fixed = (i.fixedApplianceCount ?? 0) >= 4 ? fixedRaw * D.fixedApplianceFactor : fixedRaw;
  const rangeKw = i.rangeKw ?? 0;
  const range = rangeKw <= 0 ? 0 : rangeKw <= D.rangeBaseLimitKw ? D.rangeBaseKw * 1000 : D.rangeBaseKw * 1000 * (1 + D.rangeStepFactor * Math.round(rangeKw - D.rangeBaseLimitKw));
  const dryer = (i.dryerVa ?? 0) > 0 ? Math.max(D.dryerMinVa, i.dryerVa!) : 0;
  const heatCool = Math.max(i.heatingVa ?? 0, i.coolingVa ?? 0);
  const motor = (i.largestMotorVa ?? 0) * D.largestMotorFactor;
  const total = generalDemand + fixed + range + dryer + heatCool + motor;
  const amps = total / D.volts;
  return {
    generalVa: Math.round(general),
    generalDemandVa: Math.round(generalDemand),
    fixedVa: Math.round(fixed),
    rangeVa: Math.round(range),
    dryerVa: Math.round(dryer),
    heatCoolVa: Math.round(heatCool),
    motorVa: Math.round(motor),
    totalVa: Math.round(total),
    amps: round(amps, 1),
    ...(SERVICE_SIZES.find((s) => s >= amps) !== undefined ? { service: SERVICE_SIZES.find((s) => s >= amps) } : {}),
    source: DWELLING_SOURCE,
  };
}
