import { useState } from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldSearch from './FieldSearch';
import apiClient from '../../../services/api';
import { TicketFieldFilter } from '../../../types/ticket';
jest.mock('../../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../commonComponents/RemoteUserPicker', () => () => null);
jest.mock('../../Workflow/WorkflowProcess/BranchOrganizationPicker', () => () => null);

test('requires a workflow before browsing fields', () => {
  render(<FieldSearch category="duty" value={[]} onChange={jest.fn()} onApply={jest.fn()} onClear={jest.fn()} />);
  expect(screen.getByRole('button', { name: '表单字段筛选' })).toBeDisabled();
});

test('discovers Chinese field names and applies actual option keys, clearing on version change', async () => {
  const apply = jest.fn(), clear = jest.fn();
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: {
    versionId: 'v2', versions: [{ id: 'v2', name: '最新版本' }, { id: 'v1', name: '历史版本' }],
    fields: [{ id: 'vm', name: '虚机类型', type: 'radio', operators: ['eq', 'ne'], options: [{ key: 'kvm', label: '普通虚机' }] }]
  } } });
  function Form() {
    const [value, setValue] = useState<TicketFieldFilter[]>([]);
    return <FieldSearch workflowId="flow" category="duty" value={value} onChange={setValue}
      onApply={() => apply(value)} onClear={() => { clear(); setValue([]); }} />;
  }
  render(<Form />);
  fireEvent.click(screen.getByRole('button', { name: '表单字段筛选' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '添加筛选条件' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '添加筛选条件' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '表单字段' }));
  fireEvent.click(await screen.findByRole('option', { name: /虚机类型/ }));
  expect(screen.getByRole('button', { name: '应用筛选' })).toBeDisabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '选择选项' }));
  fireEvent.click(await screen.findByRole('option', { name: '普通虚机' }));
  fireEvent.click(screen.getByRole('button', { name: '应用筛选' }));
  expect(apply).toHaveBeenCalledWith([{ fieldId: 'vm', operator: 'eq', value: 'kvm' }]);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '字段所属表单版本' }));
  fireEvent.click(await screen.findByRole('option', { name: '历史版本' }));
  expect(clear).toHaveBeenCalled();
  await waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith('/api/v1.0/tickets/search_fields', expect.objectContaining({ params: { workflowId: 'flow', category: 'duty', versionId: 'v1' } })));
});
