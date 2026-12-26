import { AMPACITY, BOX_FILL_PER_WIRE, BOX_VOLUMES, CIRCULAR_MILS, CONDUIT_AREA, SIZES, STANDARD_BREAKERS, THHN_AREA, TRADE_SIZES, WireSize } from '../electrical/data';
import { ampacity, ampsFromKw, boxFill, breakerFor, conduitFor, dwellingLoad, kwFromAmps, maxBreakerFor, ohmsLaw, voltageDrop, wireForAmps, wireForDrop } from '../electrical/calc';

describe('electrical reference data is consistent', () => {
  it('ampacity rises with wire size and with the temperature column, for copper and aluminum', () => {
    for (const material of ['copper', 'aluminum'] as const) {
      let prev = [0, 0, 0];
      for (const s of SIZES) {
        const row = AMPACITY[material][s];
        if (!row) continue;
        expect(row[0]).toBeLessThan(row[1]);
        expect(row[1]).toBeLessThan(row[2]);
        row.forEach((v, k) => expect(v).toBeGreaterThan(prev[k]));
        prev = row;
      }
    }
  });

  it('aluminum carries less than copper of the same size', () => {
    for (const s of SIZES) {
      const cu = AMPACITY.copper[s];
      const al = AMPACITY.aluminum[s];
      if (cu && al) al.forEach((v, k) => expect(v).toBeLessThan(cu[k]));
    }
  });

  it('circular mils follow the AWG size rule to within one percent', () => {
    const awg: [WireSize, number][] = [['14', 14], ['12', 12], ['10', 10], ['8', 8], ['6', 6], ['4', 4], ['3', 3], ['2', 2], ['1', 1], ['1/0', 0], ['2/0', -1], ['3/0', -2], ['4/0', -3]];
    for (const [s, n] of awg) {
      const mils = 0.005 * 92 ** ((36 - n) / 39) * 1000;
      expect(Math.abs(CIRCULAR_MILS[s] - mils * mils) / CIRCULAR_MILS[s]).toBeLessThan(0.01);
    }
    expect(CIRCULAR_MILS['250']).toBe(250000);
  });

  it('wire, conduit and box tables grow in order', () => {
    const areas = SIZES.flatMap((s) => (THHN_AREA[s] ? [THHN_AREA[s]!] : []));
    expect([...areas].sort((a, b) => a - b)).toEqual(areas);
    for (const t of ['emt', 'pvc40'] as const) {
      const a = TRADE_SIZES.map((s) => CONDUIT_AREA[t][s]);
      expect([...a].sort((x, y) => x - y)).toEqual(a);
    }
    expect([...STANDARD_BREAKERS].sort((a, b) => a - b)).toEqual([...STANDARD_BREAKERS]);
    expect(BOX_FILL_PER_WIRE['14']).toBeLessThan(BOX_FILL_PER_WIRE['12']);
    expect(BOX_VOLUMES.every((b) => b.cubicInches > 0 && b.label)).toBe(true);
  });
});

describe('physics', () => {
  it("Ohm's law from any two values", () => {
    expect(ohmsLaw({ volts: 120, amps: 10 })).toEqual({ volts: 120, amps: 10, ohms: 12, watts: 1200 });
    expect(ohmsLaw({ volts: 240, watts: 4800 })).toEqual({ volts: 240, amps: 20, ohms: 12, watts: 4800 });
    expect(ohmsLaw({ amps: 5, ohms: 24 })).toEqual({ volts: 120, amps: 5, ohms: 24, watts: 600 });
    expect(ohmsLaw({ volts: 120 })).toBeUndefined();
    expect(ohmsLaw({ volts: 120, amps: 0 })).toBeUndefined();
  });

  it('amps and kilowatts, single and three phase', () => {
    expect(ampsFromKw(11.52, { volts: 240, phase: 'single' })).toBe(48);
    expect(kwFromAmps(48, { volts: 240, phase: 'single' })).toBe(11.52);
    expect(ampsFromKw(10, { volts: 208, phase: 'three', powerFactor: 0.9 })).toBeCloseTo(30.84, 1);
    expect(ampsFromKw(0, { volts: 240, phase: 'single' })).toBeUndefined();
  });

  it('voltage drop: 20 A, 100 ft, 120 V on copper', () => {
    const base = { amps: 20, feet: 100, volts: 120, phase: 'single' as const, material: 'copper' as const };
    expect(voltageDrop({ ...base, size: '12' })).toMatchObject({ drop: 7.9, percent: 6.58, within3: false, within5: false });
    expect(voltageDrop({ ...base, size: '8' })).toMatchObject({ within3: true });
    expect(wireForDrop(base)).toBe('8');
    expect(wireForDrop({ ...base, maxPercent: 5 })).toBe('10');
    expect(voltageDrop({ ...base, size: '12', feet: 0 })).toBeUndefined();
  });
});

describe('wire and breaker from the tables', () => {
  it('reads the 2023 table, with its source', () => {
    expect(ampacity('12', 'copper', 60)).toMatchObject({ amps: 20, source: { book: 'NEC 2023', ref: 'Table 310.16' } });
    expect(ampacity('4/0', 'aluminum', 75)?.amps).toBe(180);
    expect(ampacity('14', 'aluminum', 75)).toBeUndefined();
    expect(wireForAmps(65, 'copper', 75)?.size).toBe('6');
    expect(wireForAmps(65, 'copper', 60)?.size).toBe('4');
  });

  it('small wires are held to 15, 20 and 30 amp breakers', () => {
    expect(maxBreakerFor('14', 'copper', 90)).toBe(15);
    expect(maxBreakerFor('12', 'copper', 75)).toBe(20);
    expect(maxBreakerFor('10', 'copper', 90)).toBe(30);
    expect(maxBreakerFor('10', 'aluminum', 90)).toBe(25);
    expect(maxBreakerFor('8', 'copper', 60)).toBe(40);
  });

  it('a 20 amp circuit needs 12 AWG copper, not 14 even where the table shows 20', () => {
    const c = breakerFor(16, { continuous: false, material: 'copper', tempC: 75 })!;
    expect(c.breaker).toBe(20);
    expect(c.wire.size).toBe('12');
  });

  it('a continuous load counts at 125 percent: a 32 amp EV charger needs a 40 amp breaker and 8 AWG', () => {
    const c = breakerFor(32, { continuous: true, material: 'copper', tempC: 75 })!;
    expect(c.required).toBe(40);
    expect(c.breaker).toBe(40);
    expect(c.wire.size).toBe('8');
    expect(c.sources.map((s) => s.ref)).toContain('240.6(A)');
    expect(breakerFor(48, { continuous: true, material: 'copper', tempC: 75 })).toMatchObject({ breaker: 60 });
    expect(breakerFor(0, { continuous: false, material: 'copper', tempC: 75 })).toBeUndefined();
  });
});

describe('conduit fill', () => {
  it('uses 40 percent for more than two wires, 31 for two, 53 for one', () => {
    expect(conduitFor([{ size: '12', count: 9 }], 'emt')).toMatchObject({ tradeSize: '1/2', limit: 0.4 });
    expect(conduitFor([{ size: '12', count: 10 }], 'emt')).toMatchObject({ tradeSize: '3/4' });
    expect(conduitFor([{ size: '12', count: 16 }], 'emt')?.tradeSize).toBe('3/4');
    expect(conduitFor([{ size: '12', count: 2 }], 'emt')?.limit).toBe(0.31);
    expect(conduitFor([{ size: '12', count: 1 }], 'emt')?.limit).toBe(0.53);
  });

  it('adds the wires of different sizes, names its sources, and gives none when too big', () => {
    const r = conduitFor([{ size: '6', count: 3 }, { size: '10', count: 1 }], 'pvc40')!;
    expect(r.wireArea).toBeCloseTo(3 * 0.0507 + 0.0211, 4);
    expect(r.sources).toHaveLength(3);
    expect(conduitFor([{ size: '500', count: 30 }], 'emt')?.tradeSize).toBeUndefined();
    expect(conduitFor([{ size: '1000' as WireSize, count: 1 }], 'emt')).toBeUndefined();
    expect(conduitFor([], 'emt')).toBeUndefined();
  });
});

describe('box fill', () => {
  it('a 4 inch square 1 1/2 box holds two 14/2 cables and a device', () => {
    const r = boxFill({ boxCubicInches: 21, wires: { '14': 4 }, groundSize: '14', devices: 1 })!;
    expect(r.neededCubicInches).toBe(14);
    expect(r.fits).toBe(true);
  });

  it('a 12.5 cubic inch device box is too small for the same', () => {
    expect(boxFill({ boxCubicInches: 12.5, wires: { '14': 4 }, groundSize: '14', devices: 1 })?.fits).toBe(false);
  });

  it('clamps, devices and fittings use the largest wire in the box', () => {
    const r = boxFill({ boxCubicInches: 30, wires: { '14': 2, '12': 2 }, groundSize: '14', clamps: true, devices: 1, fittings: 1 })!;
    expect(r.largest).toBe('12');
    // wires 2*2 + 2*2.25 = 8.5, ground 2, clamp 2.25, device 4.5, fitting 2.25
    expect(r.neededCubicInches).toBe(19.5);
    expect(boxFill({ boxCubicInches: 20, wires: { '9': 2 } })).toBeUndefined();
    expect(boxFill({ boxCubicInches: 20, wires: {} })).toBeUndefined();
  });
});

describe('dwelling load', () => {
  it('works through a 2,000 square foot house', () => {
    const r = dwellingLoad({ squareFeet: 2000, fixedApplianceVa: 6000, fixedApplianceCount: 4, rangeKw: 12, dryerVa: 5000, coolingVa: 4000, largestMotorVa: 3000 })!;
    expect(r.generalVa).toBe(10500);
    expect(r.generalDemandVa).toBe(5625);
    expect(r.fixedVa).toBe(4500);
    expect(r.rangeVa).toBe(8000);
    expect(r.dryerVa).toBe(5000);
    expect(r.heatCoolVa).toBe(4000);
    expect(r.motorVa).toBe(750);
    expect(r.totalVa).toBe(27875);
    expect(r.amps).toBe(116.1);
    expect(r.service).toBe(125);
    expect(r.source.ref).toMatch(/220/);
  });

  it('over 12 kW adds 5 percent a kW; heat and AC count only the larger; a dryer is at least 5,000', () => {
    expect(dwellingLoad({ squareFeet: 1000, rangeKw: 14 })?.rangeVa).toBe(8800);
    expect(dwellingLoad({ squareFeet: 1000, heatingVa: 9000, coolingVa: 4000 })?.heatCoolVa).toBe(9000);
    expect(dwellingLoad({ squareFeet: 1000, dryerVa: 3000 })?.dryerVa).toBe(5000);
    expect(dwellingLoad({ squareFeet: 1000, fixedApplianceVa: 3000, fixedApplianceCount: 3 })?.fixedVa).toBe(3000);
    expect(dwellingLoad({ squareFeet: 0 })).toBeUndefined();
  });

  it('big general loads use 35 percent to 120,000 then 25 percent', () => {
    const r = dwellingLoad({ squareFeet: 50000, smallApplianceCircuits: 0, laundry: false })!;
    expect(r.generalVa).toBe(150000);
    expect(r.generalDemandVa).toBe(3000 + 117000 * 0.35 + 30000 * 0.25);
  });
});
