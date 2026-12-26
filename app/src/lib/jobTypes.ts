/**
 * The "What's wrong" choices on New job. This list is the starting set; from
 * 0.5.4 the list comes from Odoo (Field Service order types) and is edited
 * in Management.
 */
import type { Industry } from './industry';

export const DEFAULT_JOB_TYPES = ['Broken spring', 'Off track', 'Opener', 'Tune-up', 'New door', 'Gate', 'Other'] as const;

/** The starting set for any business that isn't in the Garage doors industry. */
export const GENERAL_JOB_TYPES = ['Repair', 'Maintenance', 'Install', 'Inspection', 'Estimate', 'Other'] as const;

/** The starting set for an electrical business. */
export const ELECTRICAL_JOB_TYPES = ['Troubleshoot', 'Panel upgrade', 'Outlet, switch or lighting', 'EV charger install', 'Ceiling fan', 'Smoke and CO detectors', 'Generator or transfer switch', 'Surge protection', 'Electrical inspection', 'Estimate', 'Other'] as const;

/** The starting set for an industry, used until Odoo has its own order types. A plain true/false still means garage doors or not. */
export const defaultJobTypes = (industry: Industry | boolean): readonly string[] => {
  const i = typeof industry === 'boolean' ? (industry ? 'garage-doors' : 'other') : industry;
  return i === 'garage-doors' ? DEFAULT_JOB_TYPES : i === 'electrical' ? ELECTRICAL_JOB_TYPES : GENERAL_JOB_TYPES;
};

/**
 * Whether the spring calculator prices this kind of job. Springs and new
 * doors are; openers, tune-ups, gates and the rest are quoted from Odoo
 * templates, the inspection, or lines typed by hand. A job with no type is
 * an old spring job.
 */
export const usesSprings = (what: string | undefined) => !what?.trim() || /spring|new door/i.test(what);
