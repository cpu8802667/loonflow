import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import WorkflowProcess from './index';
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../../../services/dept', () => ({ getDeptPaths: jest.fn() }));
jest.mock('../../../services/role', () => ({ getSimpleRoles: jest.fn() }));
jest.mock('../../../services/user', () => ({ getSimpleUsers: jest.fn() }));
jest.mock('./PropertyPanel', () => () => null);
jest.mock('./NodePanel', () => () => null);
jest.mock('./Toolbar', () => (props: any) => <><button onClick={props.onClear}>清空画布</button><button onClick={props.onUndo} disabled={!props.canUndo}>撤销</button><button onClick={props.onRedo} disabled={!props.canRedo}>重做</button><button onClick={props.onAutoLayout}>布局</button></>);
jest.mock('@xyflow/react', () => {
    const React = require('react');
    return { ReactFlowProvider: ({ children }: any) => children,
        ReactFlow: (props: any) => <output data-testid="graph">{JSON.stringify({ nodes: props.nodes, edges: props.edges })}</output>,
        useNodesState: (initial: any) => [...React.useState(initial), jest.fn()],
        useEdgesState: (initial: any) => [...React.useState(initial), jest.fn()],
        Background: () => null, Controls: () => null, ConnectionMode: { Loose: 'loose' }, Position: {}, Handle: () => null };
});
const schema: any = { nodeInfoList: [{ id: 'a', name: '申请', type: 'start', layout: { x: 300, y: 200 }, props: {} }, { id: 'b', name: '结束', type: 'end', layout: { x: 450, y: 200 }, props: {} }], edgeInfoList: [{ id: 'ab', name: '提交', type: 'agree', sourceNodeId: 'a', targetNodeId: 'b', layout: { souceHandle: 'right', targetHandle: 'left' }, props: {} }] };
const form = { componentInfoList: [] };
const graph = () => JSON.parse(screen.getByTestId('graph').textContent!);
test('clear requires confirmation, cancel preserves data, clear can be undone and redone', () => {
    const onChange = jest.fn(); render(<WorkflowProcess formSchema={form} processSchema={schema} onProcessSchemaChange={onChange} />);
    fireEvent.click(screen.getByText('清空画布'));
    expect(screen.getByText('确认清空画布？')).toBeInTheDocument(); expect(graph().nodes).toHaveLength(2);
    fireEvent.click(screen.getByText('取消')); expect(graph().edges).toHaveLength(1); expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('清空画布')); fireEvent.click(screen.getByText('确认清空'));
    expect(graph().nodes).toHaveLength(0); expect(graph().edges).toHaveLength(0);
    fireEvent.click(screen.getByText('撤销')); expect(graph().nodes).toHaveLength(2); expect(graph().edges[0].sourceHandle).toBe('right');
    fireEvent.click(screen.getByText('重做')); expect(graph().nodes).toHaveLength(0);
});
test('undo layout restores both coordinates and original connection handles', () => {
    render(<WorkflowProcess formSchema={form} processSchema={schema} />);
    fireEvent.click(screen.getByText('布局')); expect(graph().edges[0].sourceHandle).toBe('bottom');
    fireEvent.click(screen.getByText('撤销')); expect(graph().nodes[0].position).toEqual({ x: 300, y: 200 }); expect(graph().edges[0].sourceHandle).toBe('right');
    fireEvent.click(screen.getByText('重做')); expect(graph().edges[0].sourceHandle).toBe('bottom');
});
