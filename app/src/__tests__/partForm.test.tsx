import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { LabeledNumber, PickField, SaveBar, TabStrip } from '../components/PartForm';

const OPTS = [{ id: 1, name: '500000 Cost of Goods Sold' }, { id: 2, name: '601000 Raw Materials' }];

function Single() {
  const [v, setV] = useState<number[]>([]);
  return <PickField label="Expense account" clearLabel="Not set" options={OPTS} values={v} onChange={setV} testID="pf" />;
}

test('a pick field shows the choice in full, opens the whole list, and closes after a pick', async () => {
  await render(<Single />);
  expect(screen.getByTestId('pf-chosen').props.children).toBe('Not set');
  await fireEvent.press(screen.getByTestId('pf-change'));
  await fireEvent.press(screen.getByTestId('pf-2'));
  expect(screen.getByTestId('pf-chosen').props.children).toBe('601000 Raw Materials');
  expect(screen.queryByTestId('pf')).toBeNull();
});

test('a multi pick keeps several taxes', async () => {
  function Multi() {
    const [v, setV] = useState<number[]>([1]);
    return <PickField label="Taxes" multi options={OPTS} values={v} onChange={setV} testID="mx" />;
  }
  await render(<Multi />);
  await fireEvent.press(screen.getByTestId('mx-change'));
  await fireEvent.press(screen.getByTestId('mx-2'));
  expect(screen.getByTestId('mx-chosen').props.children).toBe('500000 Cost of Goods Sold, 601000 Raw Materials');
});

test('tabs all stay on screen and report the one pressed', async () => {
  const seen: string[] = [];
  await render(<TabStrip tabs={[{ label: 'General', value: 'g' }, { label: 'Buy', value: 'b' }]} value="g" onChange={(v) => seen.push(v)} testID="t" />);
  await fireEvent.press(screen.getByTestId('t-b'));
  expect(seen).toEqual(['b']);
});

test('the save bar says whether there is anything to save', async () => {
  const { rerender } = await render(<SaveBar changed={false} busy={false} onDiscard={() => undefined} onSave={() => undefined} />);
  expect(screen.getByTestId('product-status').props.children).toBe('No changes yet');
  let saved = 0;
  await rerender(<SaveBar changed busy={false} onDiscard={() => undefined} onSave={() => { saved++; }} />);
  expect(screen.getByTestId('product-status').props.children).toBe('You have unsaved changes');
  await fireEvent.press(screen.getByTestId('product-save'));
  expect(saved).toBe(1);
});

test('a number box keeps the decimal point while typing', async () => {
  function Box() {
    const [v, setV] = useState('10');
    return <LabeledNumber label="Price" value={v} onChange={setV} testID="n" />;
  }
  await render(<Box />);
  await fireEvent.changeText(screen.getByTestId('n'), '12.');
  expect(screen.getByTestId('n').props.value).toBe('12.');
});
