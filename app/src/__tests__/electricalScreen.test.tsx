import { act, fireEvent, screen } from '@testing-library/react-native';
import { resetIndustryForTests } from '../lib/industry';
import { renderApp } from '../testing/renderApp';

const settle = async () => {
  for (let k = 0; k < 5; k++) await act(async () => undefined);
};

describe('Electrical calculators screen', () => {
  afterEach(() => resetIndustryForTests(null));

  it('Tools shows the calculators row only for an electrical business, and it opens', async () => {
    resetIndustryForTests('garage-doors');
    const app = await renderApp('/tools');
    await settle();
    expect(screen.queryByTestId('tools-electrical')).toBeNull();
    await act(async () => resetIndustryForTests('electrical'));
    await fireEvent.press(screen.getByTestId('tools-electrical'));
    expect(app.getPathname()).toBe('/electrical');
    expect(screen.getByTestId('electrical-check')).toHaveTextContent(/not the code/);
  });

  it('voltage drop answers with its source and suggests a bigger wire', async () => {
    await renderApp('/electrical');
    await settle();
    await fireEvent.press(screen.getByText('Voltage drop'));
    await fireEvent.changeText(screen.getByTestId('drop-amps'), '20');
    await fireEvent.changeText(screen.getByTestId('drop-feet'), '100');
    expect(screen.getByTestId('drop-result')).toHaveTextContent(/6\.58% drop, 7\.9 V/);
    expect(screen.getByTestId('drop-result')).toHaveTextContent(/Source: NEC 2023/);
    expect(screen.getByTestId('drop-suggest')).toHaveTextContent(/8 AWG or larger/);
  });

  it('wire and breaker: a 32 amp continuous charger is a 40 amp breaker on 8 AWG', async () => {
    await renderApp('/electrical');
    await settle();
    await fireEvent.press(screen.getByText('Wire and breaker'));
    await fireEvent.changeText(screen.getByTestId('wire-amps'), '32');
    await fireEvent.press(screen.getByText('Continuous, 3 hours or more'));
    expect(screen.getByTestId('wire-result')).toHaveTextContent(/40 A breaker, 8 AWG copper/);
    expect(screen.getByTestId('wire-result')).toHaveTextContent(/Table 310\.16/);
  });

  it('conduit fill, box fill and house load', async () => {
    await renderApp('/electrical');
    await settle();
    await fireEvent.press(screen.getByText('Conduit fill'));
    await fireEvent.changeText(screen.getByTestId('conduit-12'), '9');
    expect(screen.getByTestId('conduit-result')).toHaveTextContent(/1\/2 inch EMT/);
    await fireEvent.press(screen.getByText('Box fill'));
    await fireEvent.changeText(screen.getByTestId('box-14'), '4');
    await fireEvent.changeText(screen.getByTestId('box-devices'), '1');
    expect(screen.getByTestId('box-result')).toHaveTextContent(/needs 12 of 12\.5/);
    await fireEvent.press(screen.getByText('House load'));
    await fireEvent.changeText(screen.getByTestId('load-sqft'), '2000');
    expect(screen.getByTestId('load-result')).toHaveTextContent(/Article 220/);
  });
});
