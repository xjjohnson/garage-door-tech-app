/**
 * Odoo's own customer links for a quotation or invoice (the customer portal
 * page, or its PDF), so a tech can send one by hand. The app sends nothing
 * itself. The link lets the customer view and sign; paying is not offered.
 */
import type { OdooClient } from './odoo';

type Client = Pick<OdooClient, 'call'> & { session: { url: string } };

/** The full web address of the portal page (or its PDF) for a record; undefined when Odoo has no portal link for it. */
export async function portalLink(c: Client, model: 'sale.order' | 'account.move', id: number, opts: { pdf?: boolean } = {}): Promise<string | undefined> {
  const rel = (await c.call(model, 'get_portal_url', [[id]], opts.pdf ? { report_type: 'pdf', download: true } : {})) as unknown;
  if (typeof rel !== 'string' || !rel.startsWith('/')) return undefined;
  return `${c.session.url.replace(/\/+$/, '')}${rel}`;
}

/** The words that go with a quote link when it's shared. */
export const quoteLinkText = (link: string, kind: 'quote' | 'invoice'): string => `Here is your ${kind === 'quote' ? 'quote' : 'invoice'}. You can look it over${kind === 'quote' ? ' and sign it' : ''} here: ${link}`;
