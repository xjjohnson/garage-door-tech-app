import { useEffect, useState } from 'react';
import { FormCard, LabeledNumber, LabeledText, PickField, ToggleRow } from './PartForm';
import { Card, ExtraTab, EXTRA_CARDS, Extras, FieldDef, Opt, Val, Values, relationOptions } from '../lib/odooProductExtra';
import { useOdoo } from '../lib/useOdoo';

/** One tab's worth of the part's other Odoo fields, drawn from the list in odooProductExtra. Fields this Odoo lacks are skipped. */
export function ExtraFields({ tab, extras, values, onChange, editable }: { tab: ExtraTab; extras: Extras; values: Values; onChange: (name: string, v: Val) => void; editable: boolean }) {
  const cards: Card[] = EXTRA_CARDS[tab]
    .map((c) => ({ ...c, defs: c.defs.filter((d) => extras.present.has(d.name) && (!d.showWhen || values[d.showWhen] === true)) }))
    .filter((c) => c.defs.length > 0);
  return (
    <>
      {cards.map((c) => (
        <FormCard key={c.title} title={c.title} testID={`extra-${tab}-${c.title}`}>
          {c.defs.map((d) => <Field key={d.name} def={d} extras={extras} values={values} onChange={onChange} editable={editable} />)}
        </FormCard>
      ))}
    </>
  );
}

function Field({ def, extras, values, onChange, editable }: { def: FieldDef; extras: Extras; values: Values; onChange: (name: string, v: Val) => void; editable: boolean }) {
  const ro = !editable || !!def.readOnly;
  const id = `extra-${def.name}`;
  const v = values[def.name];
  switch (def.kind) {
    case 'bool':
      return <ToggleRow label={def.label} hint={def.hint} value={v === true} onChange={(x) => onChange(def.name, x)} editable={!ro} testID={id} />;
    case 'num':
    case 'whole':
      return <LabeledNumber label={def.label} hint={def.hint} value={String(v ?? '')} onChange={(x) => onChange(def.name, def.kind === 'whole' ? x.replace(/\./g, '') : x)} editable={!ro} testID={id} />;
    case 'text':
    case 'long':
    case 'html':
      return <LabeledText label={def.label} hint={def.hint} value={String(v ?? '')} onChange={(x) => onChange(def.name, x)} editable={!ro} testID={id} multiline={def.kind !== 'text'} />;
    case 'select': {
      const sel = extras.present.get(def.name)?.selection ?? [];
      const opts: Opt[] = sel.map(([, label], i) => ({ id: i + 1, name: label }));
      const cur = sel.findIndex(([val]) => val === v) + 1;
      return <PickField label={def.label} hint={def.hint} options={opts} values={cur ? [cur] : []} onChange={(ids) => onChange(def.name, ids[0] ? sel[ids[0] - 1][0] : '')} noneLabel="Not set" editable={!ro} testID={id} />;
    }
    default:
      return <Relation def={def} value={v} oneName={extras.oneNames[def.name]} onChange={(ids) => onChange(def.name, def.kind === 'one' ? ids[0] ?? null : ids)} editable={!ro} testID={id} />;
  }
}

function Relation({ def, value, oneName, onChange, editable, testID }: { def: FieldDef; value: Val | undefined; oneName?: string; onChange: (ids: number[]) => void; editable: boolean; testID: string }) {
  const { client } = useOdoo();
  const [opts, setOpts] = useState<Opt[] | null>(null);
  const ids = def.kind === 'one' ? (typeof value === 'number' ? [value] : []) : Array.isArray(value) ? (value as number[]) : [];
  useEffect(() => {
    if (!client || !def.relation) return;
    let live = true;
    relationOptions(client, def.relation, def.domain, ids).then((o) => live && setOpts(o));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, def.relation]);
  const options = opts ?? (oneName && ids[0] ? [{ id: ids[0], name: oneName }] : []);
  return (
    <PickField
      label={def.label}
      hint={def.hint}
      multi={def.kind === 'many'}
      clearLabel={def.kind === 'one' ? 'Not set' : undefined}
      options={options}
      values={ids}
      onChange={onChange}
      noneLabel={opts === null && !oneName ? 'Loading…' : opts && opts.length === 0 ? 'Nothing in Odoo to pick from yet' : 'Not set'}
      editable={editable}
      testID={testID}
    />
  );
}

export const hasAny = (tab: ExtraTab, extras: Extras | null) => !!extras && EXTRA_CARDS[tab].some((c) => c.defs.some((d) => extras.present.has(d.name)));
