/**
 * Electrical reference data. Every table says where it comes from (edition,
 * article, table) so a row can be checked against the book. The NEC is
 * copyrighted by NFPA; Justin's brother's company holds an NFPA license and
 * confirmed these may be used in the app. Values are NEC 2023. The 2026 NEC
 * may change some tables, and states and cities adopt editions and amendments
 * on their own: the screen always tells the tech to check local rules.
 * Kept free of React and of dependencies.
 */
export interface Source {
  /** "NEC 2023". */
  book: string;
  /** "Table 310.16". */
  ref: string;
}

const NEC23 = (ref: string): Source => ({ book: 'NEC 2023', ref });

export type Material = 'copper' | 'aluminum';
export type TempC = 60 | 75 | 90;

/** Conductor sizes, smallest to largest. AWG, then kcmil. */
export const SIZES = ['14', '12', '10', '8', '6', '4', '3', '2', '1', '1/0', '2/0', '3/0', '4/0', '250', '300', '350', '400', '500', '600', '700', '750', '800', '900', '1000', '1250', '1500', '1750', '2000'] as const;
export type WireSize = (typeof SIZES)[number];

export const sizeLabel = (s: WireSize): string => (/^\d+$/.test(s) && Number(s) >= 250 ? `${s} kcmil` : `${s} AWG`);

export const isSize = (s: string): s is WireSize => (SIZES as readonly string[]).includes(s);

/** Circular mil area. NEC Chapter 9, Table 8. */
export const CIRCULAR_MILS: Record<WireSize, number> = {
  '14': 4110, '12': 6530, '10': 10380, '8': 16510, '6': 26240, '4': 41740, '3': 52620, '2': 66360, '1': 83690,
  '1/0': 105600, '2/0': 133100, '3/0': 167800, '4/0': 211600,
  '250': 250000, '300': 300000, '350': 350000, '400': 400000, '500': 500000, '600': 600000, '700': 700000, '750': 750000, '800': 800000, '900': 900000, '1000': 1000000, '1250': 1250000, '1500': 1500000, '1750': 1750000, '2000': 2000000,
};
export const CIRCULAR_MILS_SOURCE = NEC23('Chapter 9, Table 8');

/**
 * Resistivity constant K (ohm-circular mil per foot) used in the voltage drop
 * formula. Common values for copper and aluminum at 75 C.
 */
export const K: Record<Material, number> = { copper: 12.9, aluminum: 21.2 };
export const K_SOURCE: Source = { book: 'NEC 2023', ref: 'Chapter 9, Table 8 (resistance), rounded as used for voltage drop' };

/** Allowable ampacity, [60 C, 75 C, 90 C]. NEC 2023 Table 310.16 (30 C air, not more than three current-carrying conductors). */
export const AMPACITY: Record<Material, Partial<Record<WireSize, [number, number, number]>>> = {
  copper: {
    '14': [15, 20, 25], '12': [20, 25, 30], '10': [30, 35, 40], '8': [40, 50, 55], '6': [55, 65, 75], '4': [70, 85, 95], '3': [85, 100, 115], '2': [95, 115, 130], '1': [110, 130, 145],
    '1/0': [125, 150, 170], '2/0': [145, 175, 195], '3/0': [165, 200, 225], '4/0': [195, 230, 260],
    '250': [215, 255, 290], '300': [240, 285, 320], '350': [260, 310, 350], '400': [280, 335, 380], '500': [320, 380, 430], '600': [350, 420, 475], '700': [385, 460, 520], '750': [400, 475, 535],
    '800': [410, 490, 555], '900': [435, 520, 585], '1000': [455, 545, 615], '1250': [495, 590, 665], '1500': [525, 625, 705], '1750': [545, 650, 735], '2000': [555, 665, 750],
  },
  aluminum: {
    '12': [15, 20, 25], '10': [25, 30, 35], '8': [30, 40, 45], '6': [40, 50, 55], '4': [55, 65, 75], '3': [65, 75, 85], '2': [75, 90, 100], '1': [85, 100, 115],
    '1/0': [100, 120, 135], '2/0': [115, 135, 150], '3/0': [130, 155, 175], '4/0': [150, 180, 205],
    '250': [170, 205, 230], '300': [195, 230, 260], '350': [210, 250, 280], '400': [225, 270, 305], '500': [260, 310, 350], '600': [285, 340, 385], '700': [315, 375, 425], '750': [320, 385, 435],
    '800': [330, 395, 445], '900': [355, 425, 480], '1000': [375, 445, 500], '1250': [405, 485, 545], '1500': [435, 520, 585], '1750': [455, 545, 615], '2000': [470, 560, 630],
  },
};
export const AMPACITY_SOURCE = NEC23('Table 310.16');

/** The most overcurrent protection allowed on small conductors. NEC 2023 240.4(D). */
export const SMALL_CONDUCTOR_LIMIT: Record<Material, Partial<Record<WireSize, number>>> = {
  copper: { '14': 15, '12': 20, '10': 30 },
  aluminum: { '12': 15, '10': 25 },
};
export const SMALL_CONDUCTOR_SOURCE = NEC23('240.4(D)');

/** Standard ratings for fuses and breakers. NEC 2023 240.6(A). */
export const STANDARD_BREAKERS = [15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600, 700, 800, 1000, 1200, 1600, 2000, 2500, 3000, 4000, 5000, 6000] as const;
export const STANDARD_BREAKERS_SOURCE = NEC23('240.6(A)');

/** Residential service sizes offered in this app's load calculation. NEC 2023 240.6(A). */
export const SERVICE_SIZES = [100, 125, 150, 200, 225, 300, 400] as const;

/** Share of the conduit that wires may fill: one wire, two wires, more than two. NEC 2023 Chapter 9, Table 1. */
export const FILL_LIMITS = { one: 0.53, two: 0.31, many: 0.4 } as const;
export const FILL_SOURCE = NEC23('Chapter 9, Table 1');

export type ConduitType = 'emt' | 'pvc40';
export const CONDUIT_TYPES: { id: ConduitType; label: string }[] = [
  { id: 'emt', label: 'EMT' },
  { id: 'pvc40', label: 'PVC Schedule 40' },
];
export const TRADE_SIZES = ['1/2', '3/4', '1', '1 1/4', '1 1/2', '2', '2 1/2', '3', '4'] as const;
export type TradeSize = (typeof TRADE_SIZES)[number];

/** Total internal area, square inches (100 percent). NEC 2023 Chapter 9, Table 4. */
export const CONDUIT_AREA: Record<ConduitType, Record<TradeSize, number>> = {
  emt: { '1/2': 0.304, '3/4': 0.533, '1': 0.864, '1 1/4': 1.496, '1 1/2': 2.036, '2': 3.356, '2 1/2': 5.858, '3': 8.846, '4': 14.753 },
  pvc40: { '1/2': 0.285, '3/4': 0.508, '1': 0.832, '1 1/4': 1.453, '1 1/2': 1.986, '2': 3.291, '2 1/2': 4.695, '3': 7.268, '4': 12.554 },
};
export const CONDUIT_SOURCE = (t: ConduitType): Source => NEC23(t === 'emt' ? 'Chapter 9, Table 4 (EMT)' : 'Chapter 9, Table 4 (rigid PVC Schedule 40)');

/** Finished area of THHN/THWN-2 wire, square inches. NEC 2023 Chapter 9, Table 5. */
export const THHN_AREA: Partial<Record<WireSize, number>> = {
  '14': 0.0097, '12': 0.0133, '10': 0.0211, '8': 0.0366, '6': 0.0507, '4': 0.0824, '3': 0.0973, '2': 0.1158, '1': 0.1562,
  '1/0': 0.1855, '2/0': 0.2223, '3/0': 0.2679, '4/0': 0.3237, '250': 0.397, '300': 0.4608, '350': 0.5242, '400': 0.5863, '500': 0.7073,
};
export const THHN_SOURCE = NEC23('Chapter 9, Table 5 (THHN, THWN, THWN-2)');

/** Box fill: cubic inches for each conductor, by AWG size. NEC 2023 Table 314.16(B). */
export const BOX_FILL_PER_WIRE: Record<string, number> = { '18': 1.5, '16': 1.75, '14': 2.0, '12': 2.25, '10': 2.5, '8': 3.0, '6': 5.0 };
export const BOX_FILL_SOURCE = NEC23('Table 314.16(B)');

/** Metal box volumes, cubic inches. NEC 2023 Table 314.16(A). */
export const BOX_VOLUMES: { label: string; cubicInches: number }[] = [
  { label: '4 x 1 1/4 round or octagonal', cubicInches: 12.5 },
  { label: '4 x 1 1/2 round or octagonal', cubicInches: 15.5 },
  { label: '4 x 2 1/8 round or octagonal', cubicInches: 21.5 },
  { label: '4 x 1 1/4 square', cubicInches: 18.0 },
  { label: '4 x 1 1/2 square', cubicInches: 21.0 },
  { label: '4 x 2 1/8 square', cubicInches: 30.3 },
  { label: '4 11/16 x 1 1/4 square', cubicInches: 25.5 },
  { label: '4 11/16 x 1 1/2 square', cubicInches: 29.5 },
  { label: '4 11/16 x 2 1/8 square', cubicInches: 42.0 },
  { label: '3 x 2 x 1 1/2 device', cubicInches: 7.5 },
  { label: '3 x 2 x 2 device', cubicInches: 10.0 },
  { label: '3 x 2 x 2 1/4 device', cubicInches: 10.5 },
  { label: '3 x 2 x 2 1/2 device', cubicInches: 12.5 },
  { label: '3 x 2 x 2 3/4 device', cubicInches: 14.0 },
  { label: '3 x 2 x 3 1/2 device', cubicInches: 18.0 },
  { label: '4 x 2 1/8 x 1 1/2 device', cubicInches: 10.3 },
  { label: '4 x 2 1/8 x 1 7/8 device', cubicInches: 13.0 },
  { label: '4 x 2 1/8 x 2 1/8 device', cubicInches: 14.5 },
];
export const BOX_VOLUME_SOURCE = NEC23('Table 314.16(A)');

/** Dwelling load calculation, standard method. NEC 2023 Article 220. */
export const DWELLING = {
  /** General lighting, volt-amperes per square foot (Table 220.12). */
  lightingVaPerSqFt: 3,
  /** Each small appliance circuit and the laundry circuit, volt-amperes (220.52). */
  circuitVa: 1500,
  /** First part of general load at 100 percent, then 35 percent to 120,000, then 25 percent (Table 220.45). */
  firstVa: 3000,
  nextLimitVa: 120000,
  nextFactor: 0.35,
  overFactor: 0.25,
  /** Four or more fixed appliances: 75 percent (220.53). */
  fixedApplianceFactor: 0.75,
  /** Dryer: at least 5,000 volt-amperes (220.54). */
  dryerMinVa: 5000,
  /** One range up to 12 kW: 8 kW demand; each kW over 12 adds 5 percent (Table 220.55, Column C and Note 1). */
  rangeBaseKw: 8,
  rangeBaseLimitKw: 12,
  rangeStepFactor: 0.05,
  /** The largest motor adds 25 percent (220.50, 430.24). */
  largestMotorFactor: 0.25,
  volts: 240,
};
export const DWELLING_SOURCE = NEC23('Article 220, Part III (standard method)');
