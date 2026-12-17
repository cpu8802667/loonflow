import i18n from '../../../../i18n';
import { IWorkflowFullDefinition } from '../../../../types/workflow';
import { getValidationMessage } from './i18n';

/**
 * Validate form schema
 * @param workflowData Complete workflow definition data
 * @returns List of form validation problems
 */
export const validateFormSchema = (workflowData: IWorkflowFullDefinition): string[] => {
    const problems: string[] = [];

    // Check if form design is empty
    if (workflowData.formSchema.componentInfoList.length === 0) {
        problems.push(getValidationMessage('form', 'formDesignEmpty'));
    }

    // Check if every row component has children
    for (const component of workflowData.formSchema.componentInfoList) {
        if (component.type === 'row') {
            if (component.children.length === 0) {
                problems.push(getValidationMessage('form', 'rowComponentNoChildren'));
            }
        }
    }

    // Flatten components (fields inside rows and top-level fields)
    const allComponents = workflowData.formSchema.componentInfoList.flatMap((component: any) => {
        if (component.type === 'row') {
            return component.children || [];
        }
        return [component];
    });

    // Rule: title component MUST exist exactly once
    const titleComponents = allComponents.filter((c: any) => c.type === 'title');
    if (titleComponents.length !== 1) {
        problems.push(getValidationMessage('form', 'titleComponentCountError', {
            count: titleComponents.length
        }));
    }

    // External data fields need URL and token (aligned with backend apply_external_data_source_fields_to_form)
    for (const c of allComponents) {
        if (c.type === 'inline_table') {
            const columns = c.props?.columns || [];
            const label = c.componentName || '内联表';
            if (!Array.isArray(columns) || columns.length < 1 || columns.length > 20) {
                problems.push(`${label}：请配置1至20列`);
                continue;
            }
            if (new Set(columns.map((col: any) => col.key)).size !== columns.length || columns.some((col: any) => !col.key || !col.name?.trim())) {
                problems.push(`${label}：列名称或标识为空、重复`);
            }
            columns.forEach((col: any) => {
                if (['select', 'radio', 'checkbox'].includes(col.type) && (!col.options?.length || col.options.some((option: any) => !option.label?.trim()))) problems.push(`${label} / ${col.name}：请填写选项`);
                if (col.type === 'externaldata' && (!/^https?:\/\//.test(col.dataSourceUrl || '') || !col.dataSourceToken)) problems.push(`${label} / ${col.name}：请填写有效数据源URL和Token`);
            });
        }
        if (c.type !== 'externaldata') continue;
        const props = c.props || {};
        const url = String(props.dataSourceUrl ?? props.data_source_url ?? '').trim();
        const token = String(props.dataSourceToken ?? props.data_source_token ?? '').trim();
        const rawLabel = String((c.componentName || '').trim() || (c.componentKey || '')).trim();
        const fieldName = rawLabel || (i18n.t('common.unnamed') as string);
        if (!url) {
            problems.push(getValidationMessage('form', 'externalDataUrlRequired', { fieldName }));
        }
        if (!token) {
            problems.push(getValidationMessage('form', 'externalDataTokenRequired', { fieldName }));
        }
    }

    const graph = new Map<string, string[]>(allComponents.map((field: any) => [field.componentKey,
        ['radio', 'checkbox', 'select'].includes(field.type) ? (field.props?.optionVisibility || []).flatMap((rule: any) => rule.showFieldKeys || []) : []]));
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (key: string): boolean => {
        if (visiting.has(key)) return true;
        if (visited.has(key)) return false;
        visiting.add(key);
        if ((graph.get(key) || []).some(visit)) return true;
        visiting.delete(key); visited.add(key); return false;
    };
    if ([...graph.keys()].some(visit)) problems.push('字段显示联动不能形成循环，请调整关联字段');
    return problems;
};
