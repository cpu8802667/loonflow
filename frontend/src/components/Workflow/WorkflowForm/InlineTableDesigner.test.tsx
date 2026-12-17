import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import InlineTableDesigner from './InlineTableDesigner';
import { InlineColumn } from '../../formFields/InlineTableField';
const selected = jest.fn();
const outerDrop = jest.fn();
function Harness() {
  const [columns, setColumns] = useState<InlineColumn[]>([]);
  return <div onDrop={outerDrop}><InlineTableDesigner tableId="table" columns={columns} onChange={setColumns} onSelect={selected} />
    <output data-testid="columns">{JSON.stringify(columns)}</output></div>;
}
const drag = (type: string, payload: any) => ({ getData: (key: string) => key === type ? JSON.stringify(payload) : '', setData: jest.fn() });

test('clicking a column selects it once without the table background overwriting selection', () => {
  const select = jest.fn();
  const outerClick = jest.fn();
  const columns: InlineColumn[] = [{ key: 'a', name: 'A', type: 'text' }, { key: 'b', name: 'B', type: 'number' }];
  const { rerender } = render(<div onClick={outerClick}><InlineTableDesigner tableId="table" columns={columns} onChange={jest.fn()} onSelect={select} /></div>);
  fireEvent.click(screen.getByText('A'));
  expect(select.mock.calls).toEqual([['a']]);
  rerender(<div onClick={outerClick}><InlineTableDesigner tableId="table" columns={columns} selectedKey="a" onChange={jest.fn()} onSelect={select} /></div>);
  fireEvent.click(screen.getByText('B'));
  expect(select.mock.calls).toEqual([['a'], ['b']]);
  expect(outerClick).not.toHaveBeenCalled();
});

test('deleting the selected column selects its neighbour without triggering background selection', () => {
  const select = jest.fn(), update = jest.fn();
  const columns: InlineColumn[] = [{ key: 'a', name: 'A', type: 'text' }, { key: 'b', name: 'B', type: 'number' }];
  render(<InlineTableDesigner tableId="table" columns={columns} selectedKey="a" onChange={update} onSelect={select} />);
  fireEvent.click(screen.getByRole('button', { name: '删除列 A' }));
  expect(update).toHaveBeenCalledWith([columns[1]]);
  expect(select.mock.calls).toEqual([['b']]);
});
test('palette drop creates a column, selects it and does not add an outer form field', () => {
  render(<Harness />);
  fireEvent.drop(screen.getByText('拖到这里添加列'), { dataTransfer: drag('application/json', {
    type: 'select', componentName: '资源类型', defaultProps: { props: { optionsWithKeys: [{ key: 'old-key', label: '虚拟机' }] } },
  }) });
  const columns = JSON.parse(screen.getByTestId('columns').textContent || '[]');
  expect(columns).toHaveLength(1);
  expect(columns[0]).toEqual(expect.objectContaining({ type: 'select', name: '资源类型', options: [expect.objectContaining({ label: '虚拟机' })] }));
  expect(selected).toHaveBeenLastCalledWith(columns[0].key);
  expect(outerDrop).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '添加行' })).toBeNull();
});
test('unsupported nested table drop is rejected without bubbling', () => {
  render(<Harness />);
  fireEvent.drop(screen.getByText('拖到这里添加列'), { dataTransfer: drag('application/json', { type: 'inline_table' }) });
  expect(JSON.parse(screen.getByTestId('columns').textContent || '[]')).toEqual([]);
  expect(screen.getByText(/仅支持文本/)).toBeTruthy();
  expect(outerDrop).not.toHaveBeenCalled();
});
test('reorders columns without changing keys', () => {
  const update = jest.fn();
  const columns: InlineColumn[] = [{ key: 'a', name: 'A', type: 'text' }, { key: 'b', name: 'B', type: 'number' }];
  render(<InlineTableDesigner tableId="table" columns={columns} onChange={update} onSelect={selected} />);
  fireEvent.drop(screen.getByText('拖到这里添加列'), { dataTransfer: drag('application/x-loonflow-inline-column', { tableId: 'table', key: 'a' }) });
  expect(update).toHaveBeenCalledWith([columns[1], columns[0]]);
});
test.each(['checkbox', 'radio', 'user', 'department', 'textarea'])('accepts %s palette components', type => {
  const update = jest.fn();
  render(<InlineTableDesigner tableId="table" columns={[]} onChange={update} onSelect={selected} />);
  fireEvent.drop(screen.getByText('拖到这里添加列'), { dataTransfer: drag('application/json', { type, componentName: '新列', defaultProps: { props: { multiple: true, optionsWithKeys: [{ label: 'A' }] } } }) });
  expect(update).toHaveBeenCalledWith([expect.objectContaining({ type, name: '新列' })]);
});
test('rejects attachment palette drops', () => {
  const update = jest.fn();
  render(<InlineTableDesigner tableId="table" columns={[]} onChange={update} onSelect={selected} />);
  fireEvent.drop(screen.getByText('拖到这里添加列'), { dataTransfer: drag('application/json', { type: 'file' }) });
  expect(update).not.toHaveBeenCalled();
  expect(screen.getByText(/附件不适合内联表/)).toBeTruthy();
});
