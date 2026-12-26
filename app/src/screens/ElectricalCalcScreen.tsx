import { ReactNode, useState } from 'react';
import { View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { ChipRow } from '../components/controls';
import { Card } from '../components/results';
import { ampacity, ampsFromKw, boxFill, breakerFor, conduitFor, dwellingLoad, kwFromAmps, ohmsLaw, voltageDrop, wireForDrop } from '../electrical/calc';
import { BOX_VOLUMES, CONDUIT_TYPES, ConduitType, isSize, Material, SIZES, sizeLabel, Source, TempC, WireSize } from '../electrical/data';
import { makeStyles } from '../lib/makeStyles';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';

type Tool = 'ohm' | 'amps' | 'drop' | 'wire' | 'conduit' | 'box' | 'load';
const TOOLS: { label: string; value: Tool }[] = [
  { label: "Ohm's law", value: 'ohm' },
  { label: 'Amps and kW', value: 'amps' },
  { label: 'Voltage drop', value: 'drop' },
  { label: 'Wire and breaker', value: 'wire' },
  { label: 'Conduit fill', value: 'conduit' },
  { label: 'Box fill', value: 'box' },
  { label: 'House load', value: 'load' },
];

export const CHECK_TEXT = 'A guide, not the code. Values are from the 2023 NEC. Your state or city may use another edition or add rules: check with the local inspector.';

const num = (s: string): number | undefined => {
  const n = Number(s.replace(/,/g, '').trim());
  return s.trim() !== '' && Number.isFinite(n) ? n : undefined;
};
const sourceText = (s: Source[]) => s.map((x) => `${x.book} ${x.ref}`).join('; ');

function Input({ label, value, onChange, testID, placeholder }: { label: string; value: string; onChange: (v: string) => void; testID: string; placeholder?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} keyboardType="decimal-pad" placeholder={placeholder} placeholderTextColor={colors.muted} accessibilityLabel={label} testID={testID} style={styles.input} />
    </View>
  );
}

function Result({ children, testID, sources }: { children: ReactNode; testID: string; sources?: Source[] }) {
  const styles = useStyles();
  return (
    <Card testID={testID}>
      {children}
      {sources?.length ? <Text style={styles.source}>Source: {sourceText(sources)}</Text> : null}
    </Card>
  );
}

const WIRE_OPTIONS = SIZES.filter((s) => ['14', '12', '10', '8', '6', '4', '3', '2', '1', '1/0', '2/0', '3/0', '4/0'].includes(s)).map((s) => ({ label: s, value: s as string }));

export function ElectricalCalcScreen() {
  const styles = useStyles();
  const [tool, setTool] = useState<Tool>('ohm');
  return (
    <View style={styles.stack} testID="electrical-calc">
      <ChipRow<Tool> options={TOOLS} value={tool} onChange={setTool} testID="electrical-tools" />
      {tool === 'ohm' ? <OhmTool /> : null}
      {tool === 'amps' ? <AmpsTool /> : null}
      {tool === 'drop' ? <DropTool /> : null}
      {tool === 'wire' ? <WireTool /> : null}
      {tool === 'conduit' ? <ConduitTool /> : null}
      {tool === 'box' ? <BoxTool /> : null}
      {tool === 'load' ? <LoadTool /> : null}
      <Text style={styles.check} testID="electrical-check">{CHECK_TEXT}</Text>
    </View>
  );
}

function OhmTool() {
  const styles = useStyles();
  const [f, setF] = useState({ volts: '', amps: '', ohms: '', watts: '' });
  const r = ohmsLaw({ volts: num(f.volts), amps: num(f.amps), ohms: num(f.ohms), watts: num(f.watts) });
  return (
    <View style={styles.stack}>
      <Text style={styles.note}>Fill in any two. The rest is worked out.</Text>
      <Input label="Volts" value={f.volts} onChange={(volts) => setF({ ...f, volts })} testID="ohm-volts" />
      <Input label="Amps" value={f.amps} onChange={(amps) => setF({ ...f, amps })} testID="ohm-amps" />
      <Input label="Ohms" value={f.ohms} onChange={(ohms) => setF({ ...f, ohms })} testID="ohm-ohms" />
      <Input label="Watts" value={f.watts} onChange={(watts) => setF({ ...f, watts })} testID="ohm-watts" />
      {r ? <Result testID="ohm-result"><Text style={styles.big}>{r.volts} V · {r.amps} A · {r.ohms} ohms · {r.watts} W</Text></Result> : null}
    </View>
  );
}

function AmpsTool() {
  const styles = useStyles();
  const [f, setF] = useState({ kw: '', amps: '', volts: '240', phase: 'single', pf: '1' });
  const load = { volts: num(f.volts) ?? 0, phase: f.phase as 'single' | 'three', powerFactor: num(f.pf) };
  const a = ampsFromKw(num(f.kw) ?? 0, load);
  const k = kwFromAmps(num(f.amps) ?? 0, load);
  return (
    <View style={styles.stack}>
      <ChipRow options={[{ label: 'Single phase', value: 'single' }, { label: 'Three phase', value: 'three' }]} value={f.phase} onChange={(phase) => setF({ ...f, phase })} testID="amps-phase" />
      <Input label="Volts" value={f.volts} onChange={(volts) => setF({ ...f, volts })} testID="amps-volts" />
      <Input label="Power factor (1 for heaters, about 0.85 for motors)" value={f.pf} onChange={(pf) => setF({ ...f, pf })} testID="amps-pf" />
      <Input label="Kilowatts" value={f.kw} onChange={(kw) => setF({ ...f, kw })} testID="amps-kw" />
      {a !== undefined ? <Result testID="amps-result"><Text style={styles.big}>{a} amps</Text></Result> : null}
      <Input label="Amps" value={f.amps} onChange={(amps) => setF({ ...f, amps })} testID="amps-amps" />
      {k !== undefined ? <Result testID="kw-result"><Text style={styles.big}>{k} kW</Text></Result> : null}
    </View>
  );
}

function DropTool() {
  const styles = useStyles();
  const [f, setF] = useState({ amps: '', feet: '', volts: '120', phase: 'single', size: '12', material: 'copper' });
  const input = { amps: num(f.amps) ?? 0, feet: num(f.feet) ?? 0, volts: num(f.volts) ?? 0, phase: f.phase as 'single' | 'three', material: f.material as Material };
  const size = (isSize(f.size) ? f.size : '12') as WireSize;
  const r = voltageDrop({ ...input, size });
  const suggest = r && !r.within3 ? wireForDrop(input) : undefined;
  return (
    <View style={styles.stack}>
      <ChipRow options={[{ label: 'Single phase', value: 'single' }, { label: 'Three phase', value: 'three' }]} value={f.phase} onChange={(phase) => setF({ ...f, phase })} testID="drop-phase" />
      <ChipRow options={[{ label: 'Copper', value: 'copper' }, { label: 'Aluminum', value: 'aluminum' }]} value={f.material} onChange={(material) => setF({ ...f, material })} testID="drop-material" />
      <Input label="Amps" value={f.amps} onChange={(amps) => setF({ ...f, amps })} testID="drop-amps" />
      <Input label="One-way length, feet" value={f.feet} onChange={(feet) => setF({ ...f, feet })} testID="drop-feet" />
      <Input label="Volts" value={f.volts} onChange={(volts) => setF({ ...f, volts })} testID="drop-volts" />
      <Text style={styles.label}>Wire size</Text>
      <ChipRow options={WIRE_OPTIONS} value={f.size} onChange={(s) => setF({ ...f, size: s })} testID="drop-size" />
      {r ? (
        <Result testID="drop-result" sources={[r.source]}>
          <Text style={styles.big}>{r.percent}% drop, {r.drop} V</Text>
          <Text style={[styles.line, !r.within3 && styles.bad]}>{r.within3 ? 'Within 3%.' : r.within5 ? 'Over 3%, within 5%.' : 'Over 5%.'} {r.atLoad} V at the load.</Text>
          {suggest ? <Text style={styles.line} testID="drop-suggest">For 3% or less use {sizeLabel(suggest)} or larger.</Text> : null}
        </Result>
      ) : null}
    </View>
  );
}

function WireTool() {
  const styles = useStyles();
  const [f, setF] = useState({ amps: '', continuous: 'no', material: 'copper', temp: '75', size: '12' });
  const amps = num(f.amps) ?? 0;
  const temp = Number(f.temp) as TempC;
  const material = f.material as Material;
  const pick = breakerFor(amps, { continuous: f.continuous === 'yes', material, tempC: temp });
  const size = (isSize(f.size) ? f.size : '12') as WireSize;
  const table = ampacity(size, material, temp);
  return (
    <View style={styles.stack}>
      <ChipRow options={[{ label: 'Copper', value: 'copper' }, { label: 'Aluminum', value: 'aluminum' }]} value={f.material} onChange={(material) => setF({ ...f, material })} testID="wire-material" />
      <Text style={styles.label}>Terminal rating (see the equipment label; 60 C is common up to 100 A)</Text>
      <ChipRow options={[{ label: '60 C', value: '60' }, { label: '75 C', value: '75' }, { label: '90 C', value: '90' }]} value={f.temp} onChange={(temp) => setF({ ...f, temp })} testID="wire-temp" />
      <Input label="Load, amps" value={f.amps} onChange={(amps) => setF({ ...f, amps })} testID="wire-amps" />
      <ChipRow options={[{ label: 'Not continuous', value: 'no' }, { label: 'Continuous, 3 hours or more', value: 'yes' }]} value={f.continuous} onChange={(continuous) => setF({ ...f, continuous })} testID="wire-continuous" />
      {pick ? (
        <Result testID="wire-result" sources={pick.sources}>
          <Text style={styles.big}>{pick.breaker} A breaker, {sizeLabel(pick.wire.size)} {material}</Text>
          <Text style={styles.line}>Needs {pick.required} A. The wire is good for {pick.wire.amps} A at {temp} C.</Text>
        </Result>
      ) : amps > 0 ? <Text style={styles.bad} testID="wire-none">No wire in the table fits that load.</Text> : null}
      <Text style={styles.label}>Look up one size</Text>
      <ChipRow options={WIRE_OPTIONS} value={f.size} onChange={(s) => setF({ ...f, size: s })} testID="wire-size" />
      <Result testID="wire-lookup" sources={table ? [table.source] : undefined}>
        <Text style={styles.big}>{table ? `${sizeLabel(size)} ${material}: ${table.amps} A at ${temp} C` : `${sizeLabel(size)} is not made in ${material} in this table.`}</Text>
      </Result>
    </View>
  );
}

const CONDUIT_WIRES: WireSize[] = ['14', '12', '10', '8', '6', '4'];

function ConduitTool() {
  const styles = useStyles();
  const [type_, setType] = useState<ConduitType>('emt');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const wires = CONDUIT_WIRES.map((s) => ({ size: s, count: Math.floor(num(counts[s] ?? '') ?? 0) }));
  const r = conduitFor(wires, type_);
  return (
    <View style={styles.stack}>
      <ChipRow options={CONDUIT_TYPES.map((c) => ({ label: c.label, value: c.id }))} value={type_} onChange={setType} testID="conduit-type" />
      <Text style={styles.note}>THHN or THWN wire. Count the ground wire too.</Text>
      {CONDUIT_WIRES.map((s) => <Input key={s} label={`How many ${s} AWG`} value={counts[s] ?? ''} onChange={(v) => setCounts({ ...counts, [s]: v })} testID={`conduit-${s}`} />)}
      {r ? (
        <Result testID="conduit-result" sources={r.sources}>
          <Text style={styles.big}>{r.tradeSize ? `${r.tradeSize} inch ${CONDUIT_TYPES.find((c) => c.id === type_)!.label}` : 'Bigger than 4 inch'}</Text>
          <Text style={styles.line}>{r.count} wires take {r.wireArea} sq in. {r.percentFull !== undefined ? `${r.percentFull}% full; the limit is ${Math.round(r.limit * 100)}%.` : ''}</Text>
        </Result>
      ) : null}
    </View>
  );
}

const BOX_WIRES = ['14', '12', '10', '8', '6'];

function BoxTool() {
  const styles = useStyles();
  const [box, setBox] = useState(0);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [f, setF] = useState({ ground: '', devices: '', fittings: '', clamps: 'no' });
  const wires = Object.fromEntries(BOX_WIRES.map((s) => [s, Math.floor(num(counts[s] ?? '') ?? 0)]));
  const r = boxFill({ boxCubicInches: BOX_VOLUMES[box].cubicInches, wires, ...(BOX_WIRES.includes(f.ground) ? { groundSize: f.ground } : {}), clamps: f.clamps === 'yes', devices: Math.floor(num(f.devices) ?? 0), fittings: Math.floor(num(f.fittings) ?? 0) });
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>Box</Text>
      <ChipRow options={BOX_VOLUMES.map((b, i) => ({ label: `${b.label} (${b.cubicInches})`, value: i }))} value={box} onChange={setBox} testID="box-pick" />
      <Text style={styles.note}>Count every wire that starts in the box or runs through it. Wires that start and end inside are not counted.</Text>
      {BOX_WIRES.map((s) => <Input key={s} label={`How many ${s} AWG`} value={counts[s] ?? ''} onChange={(v) => setCounts({ ...counts, [s]: v })} testID={`box-${s}`} />)}
      <Text style={styles.label}>Ground wires: the biggest size (they count once)</Text>
      <ChipRow options={[{ label: 'None', value: '' }, ...BOX_WIRES.map((s) => ({ label: s, value: s }))]} value={f.ground} onChange={(ground) => setF({ ...f, ground })} testID="box-ground" />
      <Input label="Switches and outlets in the box" value={f.devices} onChange={(devices) => setF({ ...f, devices })} testID="box-devices" />
      <Input label="Light fixture studs or hickeys" value={f.fittings} onChange={(fittings) => setF({ ...f, fittings })} testID="box-fittings" />
      <ChipRow options={[{ label: 'No cable clamps inside', value: 'no' }, { label: 'Cable clamps inside', value: 'yes' }]} value={f.clamps} onChange={(clamps) => setF({ ...f, clamps })} testID="box-clamps" />
      {r ? (
        <Result testID="box-result" sources={[r.source]}>
          <Text style={[styles.big, !r.fits && styles.bad]}>{r.fits ? 'It fits' : 'Too full'}: needs {r.neededCubicInches} of {r.boxCubicInches} cubic inches</Text>
        </Result>
      ) : null}
    </View>
  );
}

function LoadTool() {
  const styles = useStyles();
  const [f, setF] = useState({ sqft: '', circuits: '2', laundry: 'yes', fixedVa: '', fixedCount: '', rangeKw: '', dryerVa: '', heatVa: '', coolVa: '', motorVa: '' });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const r = dwellingLoad({ squareFeet: num(f.sqft) ?? 0, smallApplianceCircuits: num(f.circuits), laundry: f.laundry === 'yes', fixedApplianceVa: num(f.fixedVa), fixedApplianceCount: num(f.fixedCount), rangeKw: num(f.rangeKw), dryerVa: num(f.dryerVa), heatingVa: num(f.heatVa), coolingVa: num(f.coolVa), largestMotorVa: num(f.motorVa) });
  return (
    <View style={styles.stack}>
      <Text style={styles.note}>Standard method for one house at 240 volts.</Text>
      <Input label="House size, square feet" value={f.sqft} onChange={set('sqft')} testID="load-sqft" />
      <Input label="Small appliance circuits" value={f.circuits} onChange={set('circuits')} testID="load-circuits" />
      <ChipRow options={[{ label: 'Laundry circuit', value: 'yes' }, { label: 'No laundry circuit', value: 'no' }]} value={f.laundry} onChange={set('laundry')} testID="load-laundry" />
      <Input label="Fixed appliances, total VA" value={f.fixedVa} onChange={set('fixedVa')} testID="load-fixed-va" />
      <Input label="How many fixed appliances" value={f.fixedCount} onChange={set('fixedCount')} testID="load-fixed-count" />
      <Input label="Electric range, kW" value={f.rangeKw} onChange={set('rangeKw')} testID="load-range" />
      <Input label="Electric dryer, VA" value={f.dryerVa} onChange={set('dryerVa')} testID="load-dryer" />
      <Input label="Electric heat, VA" value={f.heatVa} onChange={set('heatVa')} testID="load-heat" />
      <Input label="Air conditioning, VA" value={f.coolVa} onChange={set('coolVa')} testID="load-cool" />
      <Input label="Largest motor, VA" value={f.motorVa} onChange={set('motorVa')} testID="load-motor" />
      {r ? (
        <Result testID="load-result" sources={[r.source]}>
          <Text style={styles.big}>{r.amps} A{r.service ? `, a ${r.service} A service` : ', over 400 A'}</Text>
          <Text style={styles.line}>{r.totalVa} VA after demand factors. General {r.generalDemandVa}, appliances {r.fixedVa}, range {r.rangeVa}, dryer {r.dryerVa}, heat or AC {r.heatCoolVa}, motor {r.motorVa}.</Text>
        </Result>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(10) },
  field: { gap: sp(4) },
  label: { fontSize: fs(16), fontWeight: '700', color: colors.muted },
  note: { fontSize: fs(16), color: colors.muted, lineHeight: fs(22) },
  input: { minHeight: touch.min, borderRadius: rad(12), borderWidth: bw(1.5), borderColor: colors.border, paddingHorizontal: sp(12), fontSize: type.body, color: colors.text, backgroundColor: colors.card },
  big: { fontSize: type.value, fontWeight: '800', color: colors.text },
  line: { fontSize: fs(16), color: colors.text, lineHeight: fs(22) },
  bad: { color: colors.stop, fontWeight: '800' },
  source: { fontSize: fs(14), color: colors.muted, marginTop: sp(4) },
  check: { fontSize: fs(15), color: colors.muted, lineHeight: fs(21), marginTop: sp(8) },
}));
