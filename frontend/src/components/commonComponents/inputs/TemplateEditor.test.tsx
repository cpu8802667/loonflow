import React, { StrictMode, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import TemplateEditor from './TemplateEditor';
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

test('inserts and removes fields once even with unstable parent callbacks', async () => {
  const changes = jest.fn();
  function Harness() {
    const [value, setValue] = useState('');
    return <TemplateEditor value={value} availableFields={[{ key: 'title', label: '标题' }]} onChange={next => { changes(next); setValue(next); }} />;
  }
  render(<StrictMode><Harness /></StrictMode>);
  expect(changes).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '标题', exact: true }));
  await waitFor(() => expect(changes).toHaveBeenCalledTimes(1));
  expect(changes).toHaveBeenLastCalledWith('{title}');
  fireEvent.mouseDown(screen.getByRole('button', { name: '移除字段title' }));
  await waitFor(() => expect(changes).toHaveBeenCalledTimes(2));
  expect(changes).toHaveBeenLastCalledWith('');
});

test('external recovery and changing field labels do not emit edits', () => {
  const change = jest.fn();
  const { rerender } = render(<TemplateEditor value="old" availableFields={[]} onChange={change} />);
  rerender(<TemplateEditor value="restored" availableFields={[{ key: 'title', label: '标题' }]} onChange={value => change(value)} />);
  expect(screen.getByRole('textbox')).toHaveTextContent('restored');
  expect(change).not.toHaveBeenCalled();
});
