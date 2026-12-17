import { IFormSchema } from '../../../types/workflow';
import { v4 as uuidv4 } from 'uuid';
export interface Condition { id: string; fieldType: string; fieldName: string; operator: string; value: any; includeChildren?: boolean; departmentScope?: string; }
export interface ConditionGroup { id: string; match?: 'all' | 'any'; conditions: Condition[]; }
export type ConditionField = { key: string; label: string; type: string; options?: { key: string; label: string }[] };
export const freshRule = (): Condition => ({ id: uuidv4(), fieldType: 'text', fieldName: '', operator: '==', value: '' });
export function conditionFields(schema: IFormSchema): ConditionField[] {
  const result: ConditionField[] = [{ key: 'creator', label: '申请人', type: 'creator' },
    { key: 'creator_department', label: '申请人部门', type: 'creator_department' }, { key: 'creator_role', label: '申请人工单角色', type: 'creator_role' }];
  const collect = (rows: any[]) => rows.forEach(field => {
    if (field.type === 'row') collect(field.children || []);
    else if (['text', 'textarea', 'number', 'date', 'time', 'datetime', 'select', 'radio', 'checkbox', 'user', 'department', 'title'].includes(field.type))
      result.push({ key: field.componentKey, label: field.componentName || field.componentKey, type: field.type === 'title' ? 'text' : field.type === 'select' && field.props?.multiple ? 'checkbox' : field.type, options: field.props?.optionsWithKeys || [] });
  });
  collect(schema.componentInfoList || []); return result;
}
export function operators(kind: string): [string, string][] {
  const empty: [string, string][] = [['is_empty', '为空'], ['not_empty', '不为空']];
  if (['creator', 'creator_department', 'creator_role', 'user', 'department', 'checkbox'].includes(kind))
    return [['contains_any', '包含任一'], ['contains_all', '包含全部'], ['not_contains', '不包含'], ...empty];
  if (['number', 'date', 'time', 'datetime'].includes(kind)) return [['==', '等于'], ['!=', '不等于'], ['>', kind === 'number' ? '大于' : '晚于'], ['>=', '大于或等于'], ['<', kind === 'number' ? '小于' : '早于'], ['<=', '小于或等于'], ['between', '介于（含起点，不含终点）'], ...empty];
  if (['select', 'radio'].includes(kind)) return [['==', '等于'], ['!=', '不等于'], ['in', '属于以下选项'], ['not_in', '不属于以下选项'], ...empty];
  return [['==', '等于'], ['!=', '不等于'], ['contains', '包含'], ['not_contains', '不包含'], ['starts_with', '开头是'], ['in', '属于以下值'], ['not_in', '不属于以下值'], ...empty];
}
