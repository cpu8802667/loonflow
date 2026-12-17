import { visibleFieldKeys } from './fieldVisibility';

const schema = (value: any, type = 'radio', hidden = false): any => ({ componentInfoList: [{ type: 'row', children: [
  { componentKey: 'choice', type, componentPermission: hidden ? 'hidden' : 'optional', props: { value,
    optionsWithKeys: [{ key: 'A' }, { key: 'B' }], optionVisibility: [
      { optionKey: 'A', showFieldKeys: ['one', 'shared'] }, { optionKey: 'B', showFieldKeys: ['two', 'shared'] }
    ] } },
  ...['one', 'two', 'shared', 'normal'].map(componentKey => ({ componentKey, type: 'text', props: {} }))
] }] });

test('untriggered fields are hidden and radio switches the displayed group', () => {
  expect([...visibleFieldKeys(schema(''))]).toEqual(['choice', 'normal']);
  expect(visibleFieldKeys(schema('A'))).toEqual(new Set(['choice', 'normal', 'one', 'shared']));
  expect(visibleFieldKeys(schema('B'))).toEqual(new Set(['choice', 'normal', 'two', 'shared']));
});
test('checkbox unions selected groups including restored comma separated values', () => {
  for (const value of [['A', 'B'], 'A,B']) expect(visibleFieldKeys(schema(value, 'checkbox')).size).toBe(5);
  expect(visibleFieldKeys(schema(['B'], 'checkbox')).has('one')).toBe(false);
});

test('dropdown single and multiple selections activate linked fields', () => {
  expect(visibleFieldKeys(schema('A', 'select'))).toEqual(new Set(['choice', 'normal', 'one', 'shared']));
  for (const value of [['A', 'B'], 'A,B']) {
    const form = schema(value, 'select');
    form.componentInfoList[0].children[0].props.multiple = true;
    expect(visibleFieldKeys(form).size).toBe(5);
  }
});
test('a controller hidden by node permissions cannot expose dependent fields', () => {
  expect(visibleFieldKeys(schema('A', 'radio', true))).toEqual(new Set(['normal']));
});

test('permission-filtered controller does not make a linked field visible', () => {
  const form = schema('A');
  form.componentInfoList[0].children = [{ componentKey: 'one', type: 'text', props: { linkageControlled: true } }];
  expect(visibleFieldKeys(form).size).toBe(0);
});
