import React, { StrictMode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import PropertyPanel from './PropertyPanel';

jest.mock('../../../services/api', () => ({ __esModule: true, default: {} }));
jest.mock('react-i18next', () => { const t = (key: string) => key; return { useTranslation: () => ({ t }) }; });
jest.mock('../../../services/user', () => ({ getSimpleUsers: jest.fn() }));
jest.mock('../../../services/role', () => ({ getSimpleRoles: jest.fn() }));
jest.mock('../../../services/dept', () => ({ getDeptPaths: jest.fn() }));
jest.mock('react-syntax-highlighter', () => ({ Prism: () => null }));
jest.mock('react-syntax-highlighter/dist/esm/styles/prism', () => ({ materialDark: {} }));
jest.mock('./ConditionExpressionEditor', () => () => null);

test('changing a node name emits one merged update, without replaying parent changes', () => {
  const update = jest.fn();
  const node: any = { id: 'one', type: 'normal', position: { x: 0, y: 0 }, data: { properties: { name: 'Original', type: 'normal', fieldPermissions: {} } } };
  render(<StrictMode><PropertyPanel element={node} formSchema={{ componentInfoList: [] }}
    onUpdateNodeProperties={update} onUpdateEdgeProperties={jest.fn()} /></StrictMode>);
  fireEvent.change(screen.getByRole('textbox', { name: /workflow.propertyPanelLabel.nodeLabel/ }), { target: { value: 'Renamed' } });
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith('one', expect.objectContaining({ name: 'Renamed', label: 'Renamed', fieldPermissions: {} }));
});
