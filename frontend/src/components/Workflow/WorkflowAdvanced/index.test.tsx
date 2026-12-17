import React, { StrictMode, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkflowAdvanced from './index';
import { getSimpleNotificationList } from '../../../services/notification';
import { createEmptyWorkflowFullDefinition } from '../../../types/workflow';

jest.mock('../../../services/notification', () => ({ getSimpleNotificationList: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('./PermissionConfig', () => ({ __esModule: true, default: () => <div>Permissions</div> }));
jest.mock('./CustomizeConfig', () => ({ __esModule: true, default: () => <div>Customize</div> }));

test('selecting and clearing enterprise notification preserves templates without update loops', async () => {
  (getSimpleNotificationList as jest.Mock).mockResolvedValue({ code: 0, data: { notificationList: [{ id: 'wecom', name: '企业微信通知', description: '' }] } });
  const changes = jest.fn();
  function Harness() {
    const initial = createEmptyWorkflowFullDefinition();
    initial.advancedSchema.notificationInfo = { titleTemplate: '{title}', contentTemplate: '待办：{title}', selectedChannelList: [] };
    const [schema, setSchema] = useState(initial.advancedSchema);
    return <WorkflowAdvanced advancedSchema={schema} formSchema={initial.formSchema} onAdvancedChange={next => { changes(next); setSchema(next); }} />;
  }
  render(<StrictMode><Harness /></StrictMode>);
  const input = screen.getByRole('combobox');
  fireEvent.mouseDown(input);
  fireEvent.click(await screen.findByRole('option', { name: '企业微信通知' }));
  await waitFor(() => expect(changes).toHaveBeenCalledTimes(1));
  expect(changes.mock.calls[0][0].notificationInfo).toEqual({ titleTemplate: '{title}', contentTemplate: '待办：{title}', selectedChannelList: ['wecom'] });
  fireEvent.click(screen.getByTestId('CancelIcon'));
  await waitFor(() => expect(changes).toHaveBeenCalledTimes(2));
  expect(changes.mock.calls[1][0].notificationInfo.selectedChannelList).toEqual([]);
});
