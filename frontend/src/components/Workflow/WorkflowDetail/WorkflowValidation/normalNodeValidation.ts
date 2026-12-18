import { IWorkflowFullDefinition } from '../../../../types/workflow';
import { getValidationMessage } from './i18n';

/**
 * Validate normal nodes
 * @param workflowData Complete workflow definition data
 * @returns List of normal node validation problems
 */
export const validateNormalNodes = (workflowData: IWorkflowFullDefinition): string[] => {
    const problems: string[] = [];

    // Check normal node must has assignee
    for (const node of workflowData.processSchema.nodeInfoList) {
        if (node.type === 'normal') {
            if (node.props.assigneeType === 'childticket') {
                const exits = workflowData.processSchema.edgeInfoList.filter(edge => edge.sourceNodeId === node.id && edge.type !== 'reject');
                if (exits.length !== 1) problems.push(`子工单节点“${node.name}”只能有一条自动完成出线，当前有 ${exits.length} 条，请检查重复连线`);
                if (!node.props.childTasks?.length) problems.push(`节点“${node.name}”请添加子工单任务`);
                continue;
            }
            // 检查处理人类型
            if (!node.props.assigneeType) {
                problems.push(getValidationMessage('normal', 'assigneeTypeRequired', {
                    nodeName: node.name
                }));
            }

            // 检查用户/部门设置
            if (!node.props.assignee || node.props.assignee === '') {
                problems.push(getValidationMessage('normal', 'assigneeRequired', {
                    nodeName: node.name
                }));
            }

            // 检查分配策略
            if (!node.props.assignmentStrategy) {
                problems.push(getValidationMessage('normal', 'assignmentStrategyRequired', {
                    nodeName: node.name
                }));
            }
        }
    }

    return problems;
};
