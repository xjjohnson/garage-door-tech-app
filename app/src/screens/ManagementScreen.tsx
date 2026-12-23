import { JobTypes, Parts, Plans, Techs, Templates, Trucks } from './ManagementTabs';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { MenuGroup, SectionMenu, SectionPage } from '../components/SectionMenu';
import { isOwner } from '../lib/scorecard';
import { useOdoo } from '../lib/useOdoo';
import { colors, touch, type, bw, fs, rad, sp } from '../theme';
import { BusinessScreen } from './BusinessScreen';
import { ChecklistsScreen } from './ChecklistsScreen';
import { PricelistEditor } from '../components/PricelistEditor';
import { CustomerTypesTab } from './CustomerTypesTab';
import { RolesTab } from './RolesTab';
import { DiscountsTab } from './DiscountsTab';
import { TextsTab } from './TextsTab';
import { LimitsTab } from './LimitsTab';
import { IndustryTab } from './IndustryTab';
import { ColorsTab } from './ColorsTab';
import { ImportTab } from './ImportTab';
import { makeStyles } from '../lib/makeStyles';

type Tab = 'customerTypes' | 'jobTypes' | 'templates' | 'parts' | 'techs' | 'roles' | 'trucks' | 'plans' | 'discounts' | 'pricelists' | 'texts' | 'checklists' | 'business' | 'limits' | 'industry' | 'colors' | 'import';
const GROUPS: MenuGroup<Tab>[] = [
  {
    title: 'Jobs and scheduling',
    items: [
      { id: 'jobTypes', label: 'Job types', detail: 'Visit lengths and instructions' },
      { id: 'templates', label: 'Templates', detail: 'Quotation templates' },
      { id: 'plans', label: 'Maintenance plans', detail: 'Yearly tune-up plans' },
      { id: 'checklists', label: 'Checklists', detail: 'Inspection items' },
    ],
  },
  {
    title: 'Parts and prices',
    items: [
      { id: 'parts', label: 'Parts', detail: 'Products and stock rules' },
      { id: 'pricelists', label: 'Pricelists', detail: 'Prices by customer type' },
      { id: 'discounts', label: 'Discounts', detail: 'Quick discount buttons' },
    ],
  },
  {
    title: 'Team',
    items: [
      { id: 'techs', label: 'Techs', detail: 'People and their schedules' },
      { id: 'roles', label: 'Team roles', detail: 'Who can do what' },
      { id: 'trucks', label: 'Trucks', detail: 'Vehicles and truck stock places' },
    ],
  },
  {
    title: 'Customers and messages',
    items: [
      { id: 'customerTypes', label: 'Customer types', detail: 'Types and their plans' },
      { id: 'texts', label: 'Texts', detail: 'On my way, ETA, review, confirm' },
    ],
  },
  {
    title: 'Departments',
    items: [{ id: 'limits', label: 'Departments', detail: 'Days and months the Office and Sales lists use' }],
  },
  {
    title: 'Business',
    items: [
      { id: 'business', label: 'Your business', detail: 'Name, payment handles, review link' },
      { id: 'industry', label: 'Industry', detail: 'Which tools your business uses' },
      { id: 'colors', label: 'Colors', detail: 'The app color for your company' },
      { id: 'import', label: 'Import', detail: 'Set up what Odoo is missing, like plan templates' },
    ],
  },
];
const LABELS = Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.label]))) as Record<Tab, string>;


/**
 * The owner's area: the lists the app runs on, edited here and saved straight
 * to Odoo. Pick a tab, tap a row to edit it, then Save to Odoo. Everyone else
 * can look but not change anything.
 */
export function ManagementScreen() {
  const styles = useStyles();
  const { client, status } = useOdoo();
  const signedIn = status === 'signedIn' && !!client;
  const [tab, setTab] = useState<Tab | null>(null);
  const [find, setFind] = useState('');
  const back = useCallback(() => setTab(null), []);
  const [owner, setOwner] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    setOwner(null);
    if (signedIn && client) isOwner(client).then((ok) => alive && setOwner(ok));
    return () => {
      alive = false;
    };
  }, [signedIn, client]);

  if (!signedIn || !client) return <Text style={styles.note} testID="manage-signin">Sign in to Odoo to manage these lists. They are kept in Odoo, not on this phone.</Text>;
  return (
    <View style={styles.stack} testID="manage">
      {tab === null ? (
        <TextInput value={find} onChangeText={setFind} accessibilityLabel="Search settings" placeholder="Search settings" placeholderTextColor={colors.muted} testID="manage-search" style={{ minHeight: touch.min, paddingHorizontal: sp(12), borderRadius: rad(10), borderWidth: bw(1.5), borderColor: colors.border, backgroundColor: colors.card, fontSize: type.body, color: colors.text }} />
      ) : null}
      {tab === null ? <SectionMenu groups={filterGroups(GROUPS, find)} onPick={setTab} testID="manage-menu" rowTestID={(id) => `manage-tab-${id}`} /> : null}
      <Text style={styles.note} testID="manage-who">
        {owner === true ? 'Changes save straight to Odoo and every phone picks them up.' : owner === false ? 'Only the owner can change these. Ask the owner to make a change.' : 'Checking with Odoo...'}
      </Text>
      {tab !== null ? (
        <SectionPage area="Management" title={LABELS[tab]} onBack={back} testID="manage-back">
          {tab === 'jobTypes' ? <JobTypes client={client} canEdit={owner === true} /> : null}
          {tab === 'templates' ? <Templates client={client} canEdit={owner === true} /> : null}
          {tab === 'parts' ? <Parts client={client} canEdit={owner === true} /> : null}
          {tab === 'techs' ? <Techs client={client} canEdit={owner === true} /> : null}
          {tab === 'trucks' ? <Trucks client={client} canEdit={owner === true} /> : null}
          {tab === 'roles' ? <RolesTab client={client} /> : null}
          {tab === 'customerTypes' ? <CustomerTypesTab client={client} canEdit={owner === true} /> : null}
          {tab === 'plans' ? <Plans client={client} canEdit={owner === true} onImport={() => setTab('import')} /> : null}
          {tab === 'discounts' ? <DiscountsTab canEdit={owner === true} /> : null}
          {tab === 'pricelists' ? <PricelistEditor client={client} canEdit={owner === true} /> : null}
          {tab === 'texts' ? <TextsTab canEdit={owner === true} /> : null}
          {tab === 'limits' ? <LimitsTab client={client} canEdit={owner === true} /> : null}
          {tab === 'industry' ? <IndustryTab client={client} canEdit={owner === true} /> : null}
          {tab === 'import' ? <ImportTab client={client} canEdit={owner === true} /> : null}
          {tab === 'colors' ? <ColorsTab client={client} canEdit={owner === true} /> : null}
          {tab === 'checklists' ? <ChecklistsScreen /> : null}
          {tab === 'business' ? <BusinessScreen /> : null}
        </SectionPage>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  stack: { gap: sp(12) },
  note: { fontSize: fs(16), color: colors.muted, lineHeight: fs(22) },
}));

/** Only the settings whose name or description has what was typed; groups with none are left out. */
export function filterGroups<T extends string>(groups: MenuGroup<T>[], term: string): MenuGroup<T>[] {
  const t = term.trim().toLowerCase();
  if (!t) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => `${i.label} ${i.detail ?? ''} ${g.title}`.toLowerCase().includes(t)) })).filter((g) => g.items.length > 0);
}
