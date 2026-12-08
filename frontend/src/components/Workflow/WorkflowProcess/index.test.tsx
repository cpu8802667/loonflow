import React, { StrictMode, useCallback, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkflowProcess from './index';

jest.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('../../../services/user', () => ({ getSimpleUsers: jest.fn() }));
jest.mock('../../../services/role', () => ({ getSimpleRoles: jest.fn() }));
jest.mock('../../../services/dept', () => ({ getDeptPaths: jest.fn() }));
jest.mock('./CustomEdge', () => ({ CustomEdge: () => null }));
jest.mock('./CustomNode', () => ({ CustomNode: () => null }));
jest.mock('./NodePanel', () => () => null);
jest.mock('./dagreLayout', () => ({ getLayoutedNodes: (nodes: any) => nodes }));
jest.mock('./Toolbar', () => ({ __esModule: true, default: (props: any) => <button onClick={props.onUndo} disabled={!props.canUndo}>Undo</button> }));
jest.mock('./PropertyPanel', () => ({ __esModule: true, default: (props: any) => props.element ?
  <button onClick={() => props.onUpdateNodeProperties(props.element.id, { ...props.element.data.properties, name: 'Renamed' })}>Rename</button> : null }));
jest.mock('@xyflow/react', () => {
  const React = require('react');
  return {
    useNodesState: (initial: any) => { const [nodes, setNodes] = React.useState(initial); return [nodes, setNodes, () => {}]; },
    useEdgesState: (initial: any) => { const [edges, setEdges] = React.useState(initial); return [edges, setEdges, () => {}]; },
    ReactFlowProvider: ({ children }: any) => <>{children}</>,
    ReactFlow: ({ nodes, onNodeClick }: any) => <div>{nodes.map((node: any) =>
      <button key={node.id} onClick={(event) => onNodeClick(event, node)}>{node.data.properties.name}</button>)}</div>,
    Background: () => null, Controls: () => null, ConnectionMode: {}, addEdge: (edge: any, edges: any) => [...edges, edge],
  };
});

test('an edit notifies the parent once under StrictMode and can be undone', () => {
  const changed = jest.fn();
  const original = { nodeInfoList: [{ id: 'one', name: 'Original', type: 'normal', layout: { x: 0, y: 0 }, label: {}, props: {} }], edgeInfoList: [] };
  function Parent() {
    const [schema, setSchema] = useState<any>(original);
    const onChange = useCallback((next: any) => { changed(next); setSchema(next); }, []);
    return <WorkflowProcess processSchema={schema} formSchema={{ componentInfoList: [] }} onProcessSchemaChange={onChange} />;
  }
  render(<StrictMode><Parent /></StrictMode>);
  fireEvent.click(screen.getByRole('button', { name: 'Original' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Renamed', hidden: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo', hidden: true }));
  expect(screen.getByRole('button', { name: 'Original' })).toBeInTheDocument();
});
