/**
 * "Set up Electrical in Odoo": adds the starting job types, services and quote
 * templates that Odoo doesn't have yet. It only adds. Anything already there
 * (matched by name, or by reference for parts) is left exactly as it is, so
 * pressing it twice does nothing, and the owner's edits are never overwritten.
 * Kept free of React; the client is passed in, so tests use a fake.
 */
import { ELECTRICAL_JOB_TYPES_PACK, ELECTRICAL_PARTS, ELECTRICAL_TEMPLATES } from './electricalPack';
import { listJobTypes, listParts, listQuoteTemplates, saveJobType, savePart, saveQuoteTemplate } from './odooManage';
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call' | 'session'>;

export interface SetupPlan {
  jobTypes: string[];
  parts: string[];
  templates: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

/** What is missing in Odoo now. */
export async function electricalSetupPlan(c: Client): Promise<SetupPlan> {
  const [jobs, parts, templates] = await Promise.all([listJobTypes(c), listParts(c, 'ELEC-', 200), listQuoteTemplates(c)]);
  const haveJob = new Set(jobs.map((j) => norm(j.name)));
  const haveCode = new Set(parts.map((p) => norm(p.code)));
  const haveTpl = new Set(templates.map((t) => norm(t.label)));
  return {
    jobTypes: ELECTRICAL_JOB_TYPES_PACK.filter((j) => !haveJob.has(norm(j.name))).map((j) => j.name),
    parts: ELECTRICAL_PARTS.filter((p) => !haveCode.has(norm(p.code))).map((p) => p.code),
    templates: ELECTRICAL_TEMPLATES.filter((t) => !haveTpl.has(norm(t.name))).map((t) => t.name),
  };
}

export const planSize = (p: SetupPlan) => p.jobTypes.length + p.parts.length + p.templates.length;

/** Adds what is missing; returns what was added. */
export async function runElectricalSetup(c: Client): Promise<SetupPlan> {
  const plan = await electricalSetupPlan(c);
  for (const name of plan.jobTypes) {
    const j = ELECTRICAL_JOB_TYPES_PACK.find((x) => x.name === name)!;
    await saveJobType(c, { name: j.name, instructions: j.instructions, minutes: j.minutes });
  }
  for (const code of plan.parts) {
    const p = ELECTRICAL_PARTS.find((x) => x.code === code)!;
    await savePart(c, { name: p.name, code: p.code, cents: p.cents, service: true });
  }
  if (plan.templates.length) {
    const ids = new Map((await listParts(c, 'ELEC-', 200)).map((p) => [norm(p.code), p.id]));
    for (const name of plan.templates) {
      const t = ELECTRICAL_TEMPLATES.find((x) => x.name === name)!;
      const lines = t.lines.flatMap((code) => {
        const productId = ids.get(norm(code));
        const part = ELECTRICAL_PARTS.find((p) => p.code === code)!;
        return productId ? [{ productId, name: part.name, qty: 1 }] : [];
      });
      if (lines.length !== t.lines.length) throw new Error(`Couldn't find every part for "${name}" in Odoo.`);
      await saveQuoteTemplate(c, { name, lines });
    }
  }
  return plan;
}
