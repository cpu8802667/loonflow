import { IWorkflowFullDefinition } from '../../../../types/workflow';
import { getValidationMessage } from './i18n';

/**
 * Validate condition edges must have conditionGroups
 * @param workflowData Complete workflow definition data
 * @returns List of edge condition validation problems
 */
export const validateEdgeConditions = (workflowData: IWorkflowFullDefinition): string[] => {
    const problems: string[] = [];

    // Check condition edges must have conditionGroups
    for (const edge of workflowData.processSchema.edgeInfoList) {
        if (edge.type === 'condition' && !edge.props.isDefault) {
            if (!edge.props.conditionGroups ||
                !Array.isArray(edge.props.conditionGroups) ||
                edge.props.conditionGroups.length === 0) {
                problems.push(getValidationMessage('edge', 'conditionGroupRequired', {
                    edgeName: edge.name
                }));
            }
        }
    }

    for (const node of workflowData.processSchema.nodeInfoList.filter(node => node.type === 'exclusive')) {
        const branches = workflowData.processSchema.edgeInfoList.filter(edge => edge.sourceNodeId === node.id);
        if (!branches.some(edge => edge.props.conditionVersion === 2)) continue;
        if (branches.filter(edge => edge.props.isDefault).length !== 1) problems.push(`排他网关“${node.name}”请选择一个默认分支`);
        branches.filter(edge => !edge.props.isDefault).forEach(edge => {
            const groups = edge.props.conditionGroups || [];
            if (Array.isArray(groups)) groups.forEach((group: any) => {
                if (!group.conditions?.length) problems.push(`分支“${edge.name}”的条件组不能为空`);
                (group.conditions || []).forEach((rule: any) => {
                    if (!rule.fieldName || !rule.operator || (!['is_empty', 'not_empty'].includes(rule.operator) && (rule.value === '' || rule.value == null || (Array.isArray(rule.value) && (!rule.value.length || rule.value.some((v: any) => v === '')))))) problems.push(`分支“${edge.name}”请补全条件对象、判断方式和比较值`);
                });
            });
        });
    }
    return problems;
};
