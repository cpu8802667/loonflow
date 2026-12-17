import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ForceEditForm from './ForceEditForm';
import { getForceEditForm, saveForceEditForm } from '../../../services/ticket';
jest.mock('../../../services/ticket', () => ({ getForceEditForm: jest.fn(), saveForceEditForm: jest.fn() }));
jest.mock('./FormFields', () => ({ schema, onChange }: any) => {
  const { children: fields = [] } = schema.componentInfoList[0] || {};
  const field = fields[0];
  return field ? <input aria-label="编辑字段" value={field.props.value} onChange={event => onChange({ ...field, props: { value: event.target.value } })} /> : null;
});
beforeEach(() => {
  (getForceEditForm as jest.Mock).mockResolvedValue({ code: 0, data: { nodes: [{ id: 'node', name: '当前' }], nodeId: 'node', revision: 'original',
    formSchema: { componentInfoList: [{ type: 'row', children: [{ id: 'field', componentKey: 'field', type: 'text', props: { value: 'before' } }] }] } } });
  (saveForceEditForm as jest.Mock).mockResolvedValue({ code: 0 });
});

test('loads current node form and submits values with revision and mandatory audit reason', async () => {
  const onSaved = jest.fn();
  render(<ForceEditForm ticketId="ticket" onSaved={onSaved} />);
  fireEvent.click(screen.getByText('强制编辑'));
  const field = await screen.findByLabelText('编辑字段');
  fireEvent.change(field, { target: { value: 'after' } });
  fireEvent.click(screen.getByText('保存修改'));
  expect(screen.getByText('请填写强制编辑原因')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/强制编辑原因/), { target: { value: '纠正填写错误' } });
  fireEvent.click(screen.getByText('保存修改'));
  await waitFor(() => expect(saveForceEditForm).toHaveBeenCalledWith('ticket', {
    nodeId: 'node', revision: 'original', reason: '纠正填写错误', fields: { field: 'after' } }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});
