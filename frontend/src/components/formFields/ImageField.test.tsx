import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ImageField from './ImageField';
import apiClient from '../../services/api';
import { uploadDraftFile } from '../../services/ticket';
jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../services/ticket', () => ({ uploadDraftFile: jest.fn(), uploadTicketFile: jest.fn() }));
beforeEach(() => {
  URL.createObjectURL = jest.fn(() => 'blob:preview'); URL.revokeObjectURL = jest.fn();
});
test('previews authenticated images and opens the full image on click', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: new Blob(['image'], { type: 'image/png' }) });
  const { unmount } = render(<ImageField value={[{ file_name: '效果图.png', file_path: '/api/v1.0/tickets/tenant/ticket/files/picture.png' }]} mode="view" props={{}} fieldRequired={false} onChange={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '预览图片 效果图.png' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(apiClient.get).toHaveBeenCalledWith('/api/v1.0/tickets/tenant/ticket/files/picture.png', { responseType: 'blob' });
  unmount(); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});
test('uploads using the image policy and image upload type', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ data: { code: 0, data: { rules: { image: { extensions: ['png'], maxFiles: 2, maxSizeMb: 1 } } } } });
  (uploadDraftFile as jest.Mock).mockResolvedValue({ code: 0, data: { name: 'photo.png', url: '/api/v1.0/tickets/tenant/draft/files/photo.png' } });
  const change = jest.fn();
  render(<ImageField value={[]} mode="edit" props={{}} fieldRequired onChange={change} />);
  const input = await screen.findByLabelText('上传图片');
  await waitFor(() => expect(input).not.toBeDisabled());
  const file = new File(['photo'], 'photo.png', { type: 'image/png' });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(uploadDraftFile).toHaveBeenCalledWith(file, 'image'));
  await waitFor(() => expect(change).toHaveBeenCalledWith([{ file_name: 'photo.png', file_path: '/api/v1.0/tickets/tenant/draft/files/photo.png' }]));
});
