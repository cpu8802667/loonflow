import { fireEvent, render, screen } from '@testing-library/react';
import FormPreview from './index';

const t = (key: string) => key;
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));

test('nested checkbox and dropdown linkage hides descendants, restores values and leaves design schema unchanged', () => {
  const field = (key: string, type: string, props = {}): any => ({ id: key, componentKey: key, componentName: key, type, props, layout: { span: 6 } });
  const schema: any = { componentInfoList: [{ id: 'row', type: 'row', children: [
    field('check', 'checkbox', { value: [], optionsWithKeys: [{ key: 'third' }],
      optionVisibility: [{ optionKey: 'third', showFieldKeys: ['dropdown'] }] }),
    field('dropdown', 'select', { value: 'first', optionsWithKeys: [{ key: 'first' }, { key: 'other' }],
      optionVisibility: [{ optionKey: 'first', showFieldKeys: ['text', 'number', 'richtext', 'table'] }] }),
    ...['text', 'number', 'richtext', 'table', 'date'].map(key => field(key, 'text'))
  ] }] };
  const before = JSON.stringify(schema);
  render(<FormPreview formSchemaInfo={schema} renderFieldComponent={(component, update) => {
    const set = (value: any) => update?.({ ...component, props: { ...component.props, value } });
    if (component.type === 'checkbox') return <input aria-label="gate" type="checkbox"
      checked={component.props.value.includes('third')} onChange={e => set(e.target.checked ? ['third'] : [])} />;
    if (component.type === 'select') return <select aria-label="choice" value={component.props.value} onChange={e => set(e.target.value)}>
      <option value="first">first</option><option value="other">other</option></select>;
    return <input aria-label={`field-${component.componentKey}`} />;
  }} />);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByLabelText('field-table')).toBeNull();
  expect(screen.getByLabelText('field-date')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('gate'));
  expect(screen.getByRole('combobox')).toBeTruthy();
  expect(screen.getByLabelText('field-table')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'other' } });
  expect(screen.queryByLabelText('field-text')).toBeNull();
  fireEvent.click(screen.getByLabelText('gate'));
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByLabelText('gate'));
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('other');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'first' } });
  expect(screen.getByLabelText('field-table')).toBeTruthy();
  expect(JSON.stringify(schema)).toBe(before);
});
