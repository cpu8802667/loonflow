import type { Node, Edge } from '@xyflow/react';
import { getLayoutedGraph } from './dagreLayout';
import { crossesRect, routeWorkflowEdges } from './edgeRouting';
const node = (id: string, type = 'normal'): Node => ({ id, type, position: { x: 0, y: 0 }, data: {} });
const edge = (id: string, source: string, target: string, type = 'agree'): Edge => ({ id, source, target, sourceHandle: 'right', targetHandle: 'left', data: { properties: { type, name: type === 'reject' ? '驳回' : '同意' } } });
const nodes = [node('start', 'start'), node('review'), node('fork', 'parallel'), node('a'), node('b'), node('c'), node('end', 'end')];
const edges = [edge('01', 'start', 'review'), edge('02', 'review', 'fork'), edge('03', 'fork', 'a'), edge('04', 'fork', 'b'), edge('05', 'fork', 'c'), edge('06', 'a', 'end'), edge('07', 'b', 'end'), edge('08', 'c', 'end')];

test('branches share a rank, gateway sits above them, merge is below, nodes never overlap', () => {
    const layout = getLayoutedGraph(nodes, edges);
    const byId = new Map(layout.nodes.map(node => [node.id, node]));
    expect(new Set(['a', 'b', 'c'].map(id => byId.get(id)!.position.y)).size).toBe(1);
    expect(byId.get('fork')!.position.y).toBeLessThan(byId.get('a')!.position.y);
    expect(byId.get('end')!.position.y).toBeGreaterThan(byId.get('a')!.position.y);
    for (const a of layout.nodes) for (const b of layout.nodes) {
        if (a.id === b.id) continue;
        const width = (n: Node) => n.type === 'parallel' ? 40 : 104;
        expect(a.position.x + width(a) <= b.position.x || b.position.x + width(b) <= a.position.x || a.position.y + 40 <= b.position.y || b.position.y + 40 <= a.position.y).toBe(true);
    }
    expect(layout.edges.every(edge => edge.sourceHandle === 'bottom' && edge.targetHandle === 'top')).toBe(true);
});

test('reject loops do not distort main ranks and are routed outside the main flow', () => {
    const main = getLayoutedGraph(nodes, edges);
    const layout = getLayoutedGraph(nodes, [...edges, edge('reject', 'review', 'start', 'reject')]);
    expect(layout.nodes).toEqual(main.nodes);
    expect(layout.edges.find(edge => edge.id === 'reject')).toMatchObject({ sourceHandle: 'left', targetHandle: 'left' });
    const routes = routeWorkflowEdges(layout.nodes, layout.edges);
    expect(routes.size).toBe(layout.edges.length);
    for (const route of routes.values()) for (let i = 1; i < route.points.length; i++) for (const n of layout.nodes) {
        expect(crossesRect(route.points[i - 1], route.points[i], { left: n.position.x, right: n.position.x + (n.type === 'parallel' ? 40 : 104), top: n.position.y, bottom: n.position.y + (n.type === 'parallel' ? 40 : 34) })).toBe(false);
    }
});

test('layout is repeatable, accounts for measured node sizes, and handles unlabelled cycles', () => {
    const large = nodes.map(n => n.id === 'a' ? { ...n, measured: { width: 250, height: 100 } } : n);
    const layout = getLayoutedGraph(large, [...edges, edge('loop', 'b', 'review')]);
    expect(layout.nodes.every(n => Number.isFinite(n.position.x) && Number.isFinite(n.position.y))).toBe(true);
    expect(getLayoutedGraph(layout.nodes, layout.edges).nodes.map(n => n.position)).toEqual(layout.nodes.map(n => n.position));
    expect(nodes.every(n => n.position.x === 0 && n.position.y === 0)).toBe(true);
});
