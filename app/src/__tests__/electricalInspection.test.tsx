import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { DEFAULT_MATCH_FORM } from '../lib/forms';
import { EMPTY_INSPECTION, ELECTRICAL_CIRCUIT_ITEMS, ELECTRICAL_PANEL_ITEMS, ELECTRICAL_SAFETY_ITEMS, hubEntries, parseInspection, sections, setAnswer, summary } from '../lib/inspection';
import { reportTitle } from '../lib/inspectionReport';
import { resetIndustryForTests } from '../lib/industry';
import { createJob, JOBS_STORAGE_KEY, parseJobs } from '../lib/jobs';
import { surveyInputs } from '../lib/odooSurveyAnswers';
import { ELECTRICAL_SURVEY_KINDS, surveyKindsNow, SURVEY_KINDS, surveyPlans, surveyValues } from '../lib/odooSurveys';
import { renderApp } from '../testing/renderApp';

const ids = [...ELECTRICAL_PANEL_ITEMS, ...ELECTRICAL_CIRCUIT_ITEMS, ...ELECTRICAL_SAFETY_ITEMS].map((i) => i.id);

describe('electrical inspection model', () => {
  it('an electrical-only inspection has no doors and one electrical check with its three sections', () => {
    const i = EMPTY_INSPECTION(1000, false, true);
    expect(i.doors).toEqual([]);
    expect(hubEntries(i).map((e) => e.kind)).toEqual(['electrical']);
    expect(sections(i).map((s) => s.key)).toEqual(['elec-panel', 'elec-circuits', 'elec-safety']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('answers are saved on the electrical check, scored, flagged, and survive saving and reading', () => {
    let i = EMPTY_INSPECTION(1000, false, true);
    i = setAnswer(i, 'e:el-panel-label', { rating: 'non', note: 'Half the circuits unlabeled', action: 'Label them' });
    i = setAnswer(i, 'e:el-smoke', { rating: 'pass' });
    i = { ...i, electrical: { ...i.electrical!, maker: 'Square D', amps: '200', age: '1998' } };
    const s = summary(i);
    expect(s.answered).toBe(2);
    expect(s.flagged).toBe(1);
    const back = parseInspection(JSON.parse(JSON.stringify(i)))!;
    expect(back.electrical).toMatchObject({ maker: 'Square D', amps: '200', age: '1998' });
    expect(back.electrical!.answers['el-panel-label'].rating).toBe('non');
  });

  it('the report is named for what was checked', () => {
    expect(reportTitle(EMPTY_INSPECTION(1, false, true))).toBe('Electrical safety inspection');
    expect(reportTitle(EMPTY_INSPECTION(1))).toBe('Garage door inspection');
    expect(reportTitle(EMPTY_INSPECTION(1, true))).toBe('Gate inspection');
  });

  it('turns into one Odoo survey with the panel details and flagged notes', () => {
    let i = EMPTY_INSPECTION(1000, false, true);
    i = setAnswer(i, 'e:el-panel-label', { rating: 'non', note: 'Unlabeled', action: 'Label them' });
    i = { ...i, electrical: { ...i.electrical!, maker: 'Square D', amps: '200' } };
    const [one, ...rest] = surveyInputs(i, 'FSO/0009');
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ slot: 'electrical', kind: 'electrical' });
    expect(one.lines).toContainEqual({ question: 'Panel brand', text: 'Square D' });
    expect(one.lines).toContainEqual({ question: 'Circuits labeled clearly', choice: 'Non-compliant' });
    expect(one.lines).toContainEqual({ question: 'Notes and actions', text: 'Circuits labeled clearly: Unlabeled. Action: Label them' });
  });

  it('the survey plan covers every item, and each business only needs its own surveys', () => {
    const plan = surveyPlans(['electrical'])[0];
    const titles = plan.questions.map((q) => q.title);
    for (const d of [...ELECTRICAL_PANEL_ITEMS, ...ELECTRICAL_CIRCUIT_ITEMS, ...ELECTRICAL_SAFETY_ITEMS]) expect(titles).toContain(d.label);
    expect(surveyValues(plan, {}, {}).title).toBe('Electrical safety inspection');
    resetIndustryForTests('electrical');
    expect(surveyKindsNow()).toEqual(ELECTRICAL_SURVEY_KINDS);
    resetIndustryForTests('garage-doors');
    expect(surveyKindsNow()).toEqual(SURVEY_KINDS);
    resetIndustryForTests(null);
  });
});

const job = createJob({ mode: 'match', form: { ...DEFAULT_MATCH_FORM } }, { customer: 'Pat Smith', address: '12 Oak St', phone: '', notes: '' }, { title: 'Panel' }, 1000, 'j1');
const settle = async () => {
  for (let k = 0; k < 5; k++) await act(async () => undefined);
};

describe('electrical inspection screen', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify([job]));
  });
  afterEach(() => resetIndustryForTests(null));

  it('an electrical business starts on the electrical check, with no door, opener or gate buttons', async () => {
    resetIndustryForTests('electrical');
    await renderApp('/inspection/j1');
    await settle();
    expect(screen.getByTestId('entry-electrical')).toBeTruthy();
    expect(screen.queryByTestId('inspection-add-door')).toBeNull();
    expect(screen.queryByTestId('inspection-add-gate')).toBeNull();
    expect(screen.queryByTestId('inspection-lube')).toBeNull();
    expect(screen.queryByTestId('inspection-add-electrical')).toBeNull();
    await fireEvent.press(screen.getByTestId('entry-electrical'));
    await fireEvent.changeText(screen.getByTestId('electrical-maker'), 'Square D');
    await fireEvent.press(screen.getByTestId('tile-e:el-smoke'));
    await settle();
    const saved = parseJobs(await AsyncStorage.getItem(JOBS_STORAGE_KEY))[0].inspection!;
    expect(saved.electrical?.maker).toBe('Square D');
    expect(saved.electrical?.answers['el-smoke']?.rating).toBe('pass');
  });

  it('a garage door business does not see the electrical check', async () => {
    resetIndustryForTests('garage-doors');
    await renderApp('/inspection/j1');
    await settle();
    expect(screen.queryByTestId('inspection-add-electrical')).toBeNull();
    expect(screen.getByTestId('inspection-add-door')).toBeTruthy();
  });
});
