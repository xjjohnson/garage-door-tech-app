import { useEffect, useState } from 'react';
import { onDevFlags, rolePreview, rolePreviews } from './devFlags';
import { Access, cachedAccess, departmentAccess, NO_ACCESS } from './odooWarehouse';
import { useActiveRole } from './activeRole';
import { narrowAccess } from './roles';
import { useOdoo } from './useOdoo';

/** Everything the signed-in Odoo user holds (or the Developer preview's roles), whichever role is in use. */
export function useAllAccess(): { access: Access; ready: boolean } {
  const { client } = useOdoo();
  // Look as a tech turns on or off while the app is open: ask again.
  const [flagTick, setFlagTick] = useState(0);
  useEffect(() => onDevFlags(() => setFlagTick((n) => n + 1)), []);
  const [state, setState] = useState<{ access: Access; ready: boolean }>({ access: NO_ACCESS, ready: false });
  useEffect(() => {
    let alive = true;
    if (!client) {
      setState({ access: NO_ACCESS, ready: true });
      return;
    }
    setState({ access: NO_ACCESS, ready: false });
    // Start from the roles saved on the phone so the first screen is quick, then take Odoo's answer.
    let fresh = false;
    if (rolePreviews().length === 0) {
      cachedAccess(client).then((saved) => {
        if (alive && !fresh && saved) setState({ access: saved, ready: true });
      });
    }
    departmentAccess(client).then(
      (access) => {
        fresh = true;
        if (alive) setState({ access, ready: true });
      },
      () => {
        fresh = true;
        if (alive) setState((s) => (s.ready ? s : { access: NO_ACCESS, ready: true }));
      },
    );
    return () => {
      alive = false;
    };
  }, [client, flagTick]);
  return state;
}

/**
 * Which department areas the signed-in Odoo user may open, narrowed to the role they are working in
 * (the start screen's pick). With no pick, everything they hold. Nothing until Odoo answers, and for
 * anyone not signed in.
 */
export function useDepartments(): { access: Access; ready: boolean } {
  const { access, ready } = useAllAccess();
  const active = useActiveRole();
  return { access: narrowAccess(access, active), ready };
}

/**
 * Whether to show the owner's screens. Signed out (phone-only use) it is
 * the one person using the phone, so yes. Signed in, only the owner; a tech
 * and the "Look as a tech" preview get no. Not ready until Odoo answers.
 */
export function useOwner(): { owner: boolean; ready: boolean } {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn') return { owner: false, ready: false };
  if (!client) return { owner: (rolePreview() ?? 'owner') === 'owner', ready: true };
  return { owner: access.owner, ready };
}

/**
 * True for a plain technician: signed in (or looking as one) with none of the
 * owner, dispatch, office or sales roles. Techs get a short bottom bar (Home,
 * Jobs, Tools) and Needs you only for their own jobs. Not true until Odoo has
 * answered, so the full bar never flickers into the short one.
 */
export function useTech(): boolean {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn' || !ready) return false;
  if (!client) {
    const p = rolePreview();
    return p !== null && p !== 'owner' && p !== 'dispatcher' && p !== 'office' && p !== 'sales';
  }
  return !(access.owner || access.dispatch || access.office || access.sales);
}

/**
 * Whether this person may move a booked visit. That is dispatch's job, so a plain tech can't; the
 * owner, a dispatcher, the office or sales can, also while they are working in the Tech role.
 */
export function useCanMoveVisits(): boolean {
  const tech = useTech();
  const { access } = useAllAccess();
  return !tech || access.owner || access.dispatch || access.office || access.sales;
}

/**
 * True for a person whose only app role is Dispatcher: the app then shows the
 * dispatcher bar (Today, Jobs, Needs you, Week, More) and nothing for the field
 * or the office. Someone who also holds the owner, office, sales, warehouse or
 * buyer role keeps the full bar. Not true until Odoo has answered.
 */
export function useDispatcherOnly(): boolean {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn' || !ready) return false;
  if (!client) return rolePreview() === 'dispatcher';
  return access.dispatch && !(access.owner || access.office || access.sales || access.warehouse || access.purchasing);
}

/**
 * True for a person whose only app role is Sales: the app then shows the sales bar
 * (Home, Quotes, Invoices, Customers, More). Someone who also holds the owner, dispatcher,
 * office, warehouse or buyer role keeps the full bar. Not true until Odoo has answered.
 */
export function useSalesOnly(): boolean {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn' || !ready) return false;
  if (!client) return rolePreview() === 'sales';
  return access.sales && !(access.owner || access.dispatch || access.office || access.warehouse || access.purchasing);
}

/**
 * True for the owner, signed in: the app then shows the owner bar
 * (Home, Jobs, Money, Areas, Manage). Every other screen stays open from Areas and Manage, so the
 * owner can still do everything. Not true until Odoo has answered, and not for the phone-only,
 * signed-out use, which keeps the full bar it had. Look as the owner (Developer) works signed in.
 */
export function useOwnerBar(): boolean {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn' || !ready) return false;
  if (!client) return false;
  return access.owner;
}

/**
 * True for a person whose only app role is Office: the app then shows the office bar
 * (Home, Office, Customers, More). Someone who also holds the owner, dispatcher, sales,
 * warehouse or buyer role keeps the full bar. Not true until Odoo has answered.
 */
export function useOfficeOnly(): boolean {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn' || !ready) return false;
  if (!client) return rolePreview() === 'office';
  return access.office && !(access.owner || access.dispatch || access.sales || access.warehouse || access.purchasing);
}

/**
 * True for a person whose only app roles are Warehouse and/or Purchasing: Tools then leaves out the
 * field tools (spring calculator, manuals) and the visit chores, and keeps the
 * shop's own (Warehouse, Purchasing, Truck stock, Time and miles, Price book). Someone who also
 * holds the owner, dispatcher, office or sales role keeps the full page. Not true until Odoo has answered.
 */
export function useShopOnly(): boolean {
  const { status, client } = useOdoo();
  const { access, ready } = useDepartments();
  if (status === 'loading' || status === 'signingIn' || !ready) return false;
  if (!client) return rolePreview() === 'warehouse';
  return (access.warehouse || access.purchasing) && !(access.owner || access.dispatch || access.office || access.sales);
}
