import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import InlineTableField, { InlineValue, InlineColumn } from './InlineTableField';
import InlineTableProperties from '../Workflow/WorkflowForm/ComponentProperties/InlineTableProperties';
import ComponentProperties from '../Workflow/WorkflowForm/ComponentProperties';
import RenderFormComponent from '../Workflow/WorkflowForm/RenderFormComponent';
import { resolveInlineTableRow } from '../../services/ticket';
import { getUserOptions } from '../../services/user';
import { getDeptPaths } from '../../services/dept';
jest.mock('../../services/ticket', () => ({ resolveInlineTableRow: jest.fn(), uploadDraftFile: jest.fn(), uploadTicketFile: jest.fn() }));
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../services/user', () => ({ getUserOptions: jest.fn(), getSimpleUsers: jest.fn() }));
jest.mock('../../services/dept', () => ({ getDeptPaths: jest.fn() }));
jest.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('react-syntax-highlighter', () => ({ Prism: () => null }));
jest.mock('react-syntax-highlighter/dist/esm/styles/prism', () => ({ materialDark: {} }));
jest.mock('../commonComponents/inputs/TemplateEditor', () => () => null);
jest.mock('./index', () => ({}));
const columns: InlineColumn[] = [{ key: 'name_key', name: '名称', type: 'text', required: true }, { key: 'date_key', name: '日期', type: 'date' }];
function Harness({ readonly = false, external = false }: { readonly?: boolean; external?: boolean }) {
  const [value, setValue] = useState<InlineValue>({ rows: [{ id: 'row_1', cells: [{ columnKey: 'name_key', value: '原始值' }, { columnKey: 'date_key', value: '2026-12-16' }] }] });
  return <><InlineTableField value={value} columns={external ? [...columns, { key: 'ext', name: '外部数据', type: 'externaldata' }] : columns}
    readonly={readonly} onChange={setValue} context={{ workflowId: 'flow', versionId: 'version', fieldKey: 'table' }} />
    <output data-testid="value">{JSON.stringify(value)}</output></>;
}
test('restores values, edits cells and adds/removes rows in one JSON value', () => {
  render(<Harness />);
  expect((screen.getByLabelText('第1行 名称') as HTMLInputElement).value).toBe('原始值');
  fireEvent.change(screen.getByLabelText('第1行 名称'), { target: { value: '新的值' } });
  fireEvent.click(screen.getByRole('button', { name: '添加行' }));
  fireEvent.change(screen.getByLabelText('第2行 日期'), { target: { value: '2026-12-17' } });
  let value = JSON.parse(screen.getByTestId('value').textContent || '{}');
  expect(value.rows).toHaveLength(2);
  expect(value.rows[0].cells[0]).toEqual({ columnKey: 'name_key', value: '新的值' });
  fireEvent.click(screen.getByRole('button', { name: '删除第1行' }));
  value = JSON.parse(screen.getByTestId('value').textContent || '{}');
  expect(value.rows).toHaveLength(1);
  expect(value.rows[0].cells.find((cell: any) => cell.columnKey === 'date_key').value).toBe('2026-12-17');
});
test('readonly mode has no editing or add/remove actions', () => {
  render(<Harness readonly />);
  expect(screen.getByText('原始值')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: '添加行' })).toBeNull();
});
test('same-as-first copies manual cells into an existing row while keeping its ID', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: '添加行' }));
  const before = JSON.parse(screen.getByTestId('value').textContent || '{}');
  fireEvent.click(screen.getByRole('button', { name: '第2行同首行' }));
  const after = JSON.parse(screen.getByTestId('value').textContent || '{}');
  expect(after.rows[1].id).toBe(before.rows[1].id);
  expect(after.rows[1].cells).toEqual(after.rows[0].cells);
});
test('refreshes an external cell through the backend without sending secrets', async () => {
  (resolveInlineTableRow as jest.Mock).mockResolvedValue({ code: 0, data: { row: { id: 'row_1', cells: [{ columnKey: 'ext', value: '计算结果' }] } } });
  render(<Harness external />);
  fireEvent.click(screen.getByRole('button', { name: '刷新第1行外部数据' }));
  await screen.findByText('计算结果');
  expect(resolveInlineTableRow).toHaveBeenCalledWith(expect.objectContaining({ fieldKey: 'table', row: expect.objectContaining({ id: 'row_1' }) }));
  expect(JSON.stringify((resolveInlineTableRow as jest.Mock).mock.calls)).not.toContain('Token');
});
test('column design edits names and keeps stable keys', async () => {
  const update = jest.fn();
  render(<InlineTableProperties columns={columns} onChange={update} />);
  fireEvent.change(screen.getAllByLabelText('列名称')[0], { target: { value: '物料名称' } });
  await waitFor(() => expect(update).toHaveBeenCalledWith([expect.objectContaining({ key: 'name_key', name: '物料名称' }), columns[1]]));
});
test('property panel writes column changes into component props', () => {
  const update = jest.fn();
  const component: any = { id: 'table', componentKey: 'table_key', componentName: '明细', type: 'inline_table', description: '', layout: { span: 12 }, label: {}, props: { columns } };
  render(<ComponentProperties component={component} onUpdate={update} formSchema={{ componentInfoList: [] }} selectedInlineColumnKey="name_key" />);
  fireEvent.change(screen.getAllByLabelText('列名称')[0], { target: { value: '改列名' } });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ props: expect.objectContaining({ columns: [expect.objectContaining({ key: 'name_key', name: '改列名' }), columns[1]] }) }));
  expect(update.mock.calls[0][0].columns).toBeUndefined();
});

test('bulk required toggle supports mixed columns and excludes external sources', () => {
  const external: InlineColumn = { key: 'external', name: '外部值', type: 'externaldata', dataSourceUrl: 'https://example.com', dataSourceToken: 'secret' };
  function Config() {
    const [items, setItems] = useState<InlineColumn[]>([...columns, external]);
    return <><InlineTableProperties columns={items} onChange={setItems} /><output data-testid="columns">{JSON.stringify(items)}</output></>;
  }
  render(<Config />);
  fireEvent.click(screen.getByLabelText('所有业务列必填'));
  let result = JSON.parse(screen.getByTestId('columns').textContent || '[]');
  expect(result.slice(0, 2).every((col: any) => col.required)).toBe(true);
  expect(result[2]).toEqual(external);
  fireEvent.click(screen.getByRole('button', { name: '添加列' }));
  result = JSON.parse(screen.getByTestId('columns').textContent || '[]');
  expect(result[3].required).toBe(true);
  fireEvent.click(screen.getByLabelText('所有业务列必填'));
  result = JSON.parse(screen.getByTestId('columns').textContent || '[]');
  expect(result.filter((col: any) => col.type !== 'externaldata').every((col: any) => !col.required)).toBe(true);
  expect(result[2]).toEqual(external);
});
test('design rendering drops a new column and selects its updated schema without sample rows', () => {
  const update = jest.fn(); const select = jest.fn();
  const component: any = { id: 'table', componentKey: 'table_key', componentName: '明细', type: 'inline_table', description: '', layout: { span: 12 }, label: {}, props: { columns: [], value: { rows: [{ id: 'sample' }] } } };
  render(<RenderFormComponent component={component} designMode handleComponentUpdate={update} onSelectInlineColumn={select} />);
  expect(screen.queryByRole('button', { name: '添加行' })).toBeNull();
  fireEvent.drop(screen.getByText('拖到这里添加列'), { dataTransfer: {
    getData: (type: string) => type === 'application/json' ? JSON.stringify({ type: 'text', componentName: '物料名称' }) : '',
  } });
  const updated = update.mock.calls[0][0];
  expect(updated.props.columns[0].name).toBe('物料名称');
  expect(updated.props.value).toBeUndefined();
  expect(select).toHaveBeenCalledWith(updated, updated.props.columns[0].key);
});

test('checkboxes, user and department write structured cell values', async () => {
  (getUserOptions as jest.Mock).mockResolvedValue({ code: 0, data: { userInfoList: [{ id: 'user-id', name: '张三' }], hasMore: false } });
  (getDeptPaths as jest.Mock).mockResolvedValue({ code: 0, data: { deptPathList: [{ id: 'dept-id', path: '总部-研发部' }] } });
  function Extended() {
    const [value, setValue] = useState<InlineValue>({ rows: [{ id: 'r', cells: [] }] });
    const cols: InlineColumn[] = [
      { key: 'check', name: '用途', type: 'checkbox', options: [{ key: 'a', label: '开发' }] },
      { key: 'person', name: '负责人', type: 'user' }, { key: 'dept', name: '部门', type: 'department' },
    ];
    return <><InlineTableField value={value} columns={cols} onChange={setValue} /><output data-testid="extended">{JSON.stringify(value)}</output></>;
  }
  render(<Extended />);
  fireEvent.click(screen.getByLabelText('开发'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '第1行 负责人' }));
  fireEvent.click(await screen.findByRole('option', { name: '张三' }));
  const combos = screen.getAllByRole('combobox');
  fireEvent.mouseDown(combos[1]);
  fireEvent.click(await screen.findByRole('option', { name: '总部-研发部' }));
  const cells = JSON.parse(screen.getByTestId('extended').textContent || '{}').rows[0].cells;
  expect(cells.find((cell: any) => cell.columnKey === 'check').value).toEqual(['a']);
  expect(cells.find((cell: any) => cell.columnKey === 'person').value).toEqual(['user-id']);
  expect(cells.find((cell: any) => cell.columnKey === 'dept').value).toEqual(['dept-id']);
});
test('legacy attachments remain downloadable without upload or delete actions', () => {
  render(<InlineTableField onChange={() => {}} columns={[{ key: 'f', name: '附件', type: 'file', required: true }]}
    value={{ rows: [{ id: 'r', cells: [{ columnKey: 'f', value: [{ fileName: '旧附件.pdf', filePath: '/api/v1.0/tickets/t/id/files/a.pdf' }] }] }] }} />);
  expect(screen.getByText('旧附件.pdf')).toBeTruthy();
  expect(screen.queryByLabelText('上传附件')).toBeNull();
  expect(screen.queryByTitle('common.fileUpload.deleteFile')).toBeNull();
  expect(screen.getByTitle('common.fileUpload.downloadFile')).toBeTruthy();
});
test('readonly extended columns resolve names, option labels and camel-case file metadata', async () => {
  (getUserOptions as jest.Mock).mockResolvedValue({ code: 0, data: { userInfoList: [{ id: 'u', name: '张三' }] } });
  (getDeptPaths as jest.Mock).mockResolvedValue({ code: 0, data: { deptPathList: [{ id: 'd', name: '研发部', path: '研发部' }] } });
  render(<InlineTableField readonly onChange={() => {}} columns={[
    { key: 'u', name: '人员', type: 'user' }, { key: 'd', name: '部门', type: 'department' },
    { key: 'c', name: '复选', type: 'checkbox', options: [{ key: 'a', label: '开发环境' }] }, { key: 'f', name: '附件', type: 'file' },
  ]} value={{ rows: [{ id: 'r', cells: [{ columnKey: 'u', value: ['u'] }, { columnKey: 'd', value: ['d'] }, { columnKey: 'c', value: ['a'] },
    { columnKey: 'f', value: [{ fileName: '设计说明.pdf', filePath: '/api/v1.0/tickets/t/id/files/a.pdf' }] }] }] }} />);
  await screen.findByText('张三');
  await screen.findByText('研发部');
  expect(screen.getByText('开发环境')).toBeTruthy();
  expect(screen.getByText('设计说明.pdf')).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
});
