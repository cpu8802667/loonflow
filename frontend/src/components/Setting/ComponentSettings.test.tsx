import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ComponentSettings from './ComponentSettings';
import apiClient from '../../services/api';
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn() } }));
test('edits allowed extensions and saves attachment/image policies separately', async () => {
  const rules = { attachment: { extensions: ['pdf', 'txt'], maxSizeMb: 10, maxFiles: 10 }, image: { extensions: ['png', 'jpg'], maxSizeMb: 5, maxFiles: 3 } };
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { rules } } });
  (apiClient.patch as jest.Mock).mockResolvedValue({ data: { code: 0, data: { rules } } });
  render(<ComponentSettings />);
  fireEvent.change(await screen.findByLabelText('附件允许后缀'), { target: { value: 'pdf, txt, zip' } });
  expect(screen.getByLabelText('附件允许后缀')).toHaveValue('pdf, txt, zip');
  fireEvent.change(screen.getByLabelText('图片单文件大小（MB）'), { target: { value: '8' } });
  fireEvent.click(screen.getByText('保存设置'));
  await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith('/api/v1.0/manage/component_policy', { rules: {
    attachment: { ...rules.attachment, extensions: ['pdf', 'txt', 'zip'] }, image: { ...rules.image, maxSizeMb: 8 }
  } }));
});
