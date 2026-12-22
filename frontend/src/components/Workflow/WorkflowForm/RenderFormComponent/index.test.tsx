import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import RenderFormComponent from './index';
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../../../../services/api', () => ({ __esModule: true, default: {} }));
jest.mock('../../../formFields/InlineTableField', () => () => null);
jest.mock('../InlineTableDesigner', () => () => null);
jest.mock('../../../formFields/SensitiveField', () => () => null);
jest.mock('../../../formFields/ImageField', () => () => null);
jest.mock('../../../formFields', () => ({
  TextField: ({ value }: any) => <input aria-label="文本" value={value} readOnly />,
  UserField: ({ value }: any) => <input aria-label="人员" value={JSON.stringify(value)} readOnly />
}));

const field = (props: any, type = 'text') => ({ id: 'field', componentKey: 'custom_field_a', componentName: '字段', type, componentPermission: 'optional', props } as any);

test('undo restores an unset value instead of retaining autofilled local state', () => {
  const initial = field({});
  const { rerender } = render(<RenderFormComponent component={initial} handleComponentUpdate={jest.fn()} />);
  expect(screen.getByLabelText('文本')).toHaveValue('');
  rerender(<RenderFormComponent component={field({ value: '历史内容' })} handleComponentUpdate={jest.fn()} />);
  expect(screen.getByLabelText('文本')).toHaveValue('历史内容');
  rerender(<RenderFormComponent component={initial} handleComponentUpdate={jest.fn()} />);
  expect(screen.getByLabelText('文本')).toHaveValue('');
});

test('undo restores defaults and clears multiple-person selection', () => {
  const { rerender } = render(<RenderFormComponent component={field({ defaultValue: '默认值', value: '代填' })} handleComponentUpdate={jest.fn()} />);
  rerender(<RenderFormComponent component={field({ defaultValue: '默认值' })} handleComponentUpdate={jest.fn()} />);
  expect(screen.getByLabelText('文本')).toHaveValue('默认值');
  rerender(<RenderFormComponent component={field({ value: ['user1'], multiple: true }, 'user')} handleComponentUpdate={jest.fn()} />);
  expect(screen.getByLabelText('人员')).toHaveValue('["user1"]');
  rerender(<RenderFormComponent component={field({ multiple: true }, 'user')} handleComponentUpdate={jest.fn()} />);
  expect(screen.getByLabelText('人员')).toHaveValue('[]');
});
