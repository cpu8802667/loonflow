import { IFormSchema, IWorkflowComponent, IWorkflowComponentRow } from '../types/workflow';

export function formFields(schema?: IFormSchema): IWorkflowComponent[] {
  return (schema?.componentInfoList || []).flatMap(item => item.type === 'row' ? (item as IWorkflowComponentRow).children : [item as IWorkflowComponent]);
}

// Start with uncontrolled fields; hidden controllers cannot activate their dependants.
export function visibleFieldKeys(schema?: IFormSchema): Set<string> {
  const fields = formFields(schema);
  const rules = fields.filter(f => ['radio', 'checkbox', 'select'].includes(f.type)).flatMap(source =>
    (source.props?.optionVisibility || []).filter((rule: any) =>
      source.props?.optionsWithKeys?.some((option: any) => option.key === rule.optionKey)
    ).map((rule: any) => ({ source, rule })));
  const controlled = new Set<string>(rules.flatMap(({ rule }) => rule.showFieldKeys || []));
  fields.filter(field => field.props?.linkageControlled).forEach(field => controlled.add(field.componentKey));
  const visible = new Set(fields.filter(f => f.componentPermission !== 'hidden' && !controlled.has(f.componentKey)).map(f => f.componentKey));
  for (let i = 0; i < fields.length; i++) {
    let changed = false;
    rules.forEach(({ source, rule }) => {
      const value = source.props?.value ?? source.props?.defaultValue;
      const selected = (Array.isArray(value) ? value : typeof value === 'string' && (source.type === 'checkbox' || (source.type === 'select' && source.props?.multiple)) ? value.split(',') : [value])
        .map(item => typeof item === 'object' && item !== null ? item.key : typeof item === 'string' ? item.trim() : item);
      if (!visible.has(source.componentKey) || !selected.includes(rule.optionKey)) return;
      fields.forEach(field => {
        if (field.componentPermission !== 'hidden' && rule.showFieldKeys?.includes(field.componentKey) && !visible.has(field.componentKey)) {
          visible.add(field.componentKey); changed = true;
        }
      });
    });
    if (!changed) break;
  }
  return visible;
}
