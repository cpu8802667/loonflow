import type { Edge, Node } from '@xyflow/react';
import { actionColor, crossesRect, roundedPath, routeWorkflowEdges } from './edgeRouting';

const node = (id: string, x: number, y = 100): Node => ({ id, position: { x, y }, data: {}, type: 'normal' });
const edge = (id: string, source: string, target: string, sourceHandle = 'right', targetHandle = 'left', type = 'agree'): Edge =>
    ({ id, source, target, sourceHandle, targetHandle, data: { properties: { type, name: type === 'reject' ? '驳回' : '同意' } } });

test('actions use blue or muted orange regardless of label language', () => {
    expect(actionColor('agree', '同意')).toBe('#1976d2');
    expect(actionColor('reject', 'Return')).toBe('#a97850');
    expect(actionColor('other', '驳回')).toBe('#a97850');
});

test('main flow and several return lines avoid nodes and use different lanes', () => {
    const nodes = [node('a', 0), node('b', 200), node('c', 400), node('d', 600), node('end', 800)];
    const edges = [edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('cd', 'c', 'd'), edge('de', 'd', 'end'),
        edge('ba', 'b', 'a', 'top', 'top', 'reject'), edge('ca', 'c', 'a', 'top', 'top', 'reject'),
        edge('ca-bottom', 'c', 'a', 'bottom', 'bottom', 'reject')];
    const routes = routeWorkflowEdges(nodes, edges);
    expect(routes.size).toBe(edges.length);
    for (const item of edges) {
        const route = routes.get(item.id)!;
        expect(roundedPath(route.points)).not.toMatch(/NaN|Infinity/);
        for (let i = 1; i < route.points.length; i++) {
            const a = route.points[i - 1], b = route.points[i];
            expect(a.x === b.x || a.y === b.y).toBe(true);
            for (const n of nodes) {
                expect(crossesRect(a, b, { left: n.position.x, right: n.position.x + 104,
                    top: n.position.y, bottom: n.position.y + 34 })).toBe(false);
            }
        }
    }
    const first = routes.get('ba')!, second = routes.get('ca')!;
    expect(Math.abs(first.labelY - second.labelY)).toBeGreaterThanOrEqual(20);
});

test('duplicate forward edges and reverse edges do not share the same path', () => {
    const nodes = [node('a', 0), node('b', 250)];
    const routes = routeWorkflowEdges(nodes, [edge('one', 'a', 'b'), edge('two', 'a', 'b'), edge('reverse', 'b', 'a', 'left', 'right', 'reject')]);
    expect(new Set(Array.from(routes.values()).map(route => roundedPath(route.points))).size).toBe(3);
});

test('a node between endpoints is routed around rather than crossed', () => {
    const nodes = [node('a', 0), node('obstacle', 200), node('b', 400)];
    const route = routeWorkflowEdges(nodes, [edge('skip', 'a', 'b')]).get('skip')!;
    expect(route).toBeDefined();
    for (let i = 1; i < route.points.length; i++) {
        expect(crossesRect(route.points[i - 1], route.points[i], { left: 200, right: 304, top: 100, bottom: 134 })).toBe(false);
    }
});

test('moving an unrelated node to the right does not move return channels', () => {
    const base = [node('start', 0), node('first', 200), node('second', 400)];
    const returns = [edge('r1', 'first', 'start', 'top', 'top', 'reject'), edge('r2', 'second', 'start', 'top', 'top', 'reject')];
    const before = routeWorkflowEdges([...base, node('unrelated', 900, 50)], returns);
    const after = routeWorkflowEdges([...base, node('unrelated', 900, -500)], returns);
    returns.forEach(edge => expect(after.get(edge.id)).toEqual(before.get(edge.id)));
});

test('return channels still avoid an obstacle inside their horizontal span', () => {
    const nodes = [node('start', 0), node('review', 400), node('obstacle', 200, 30)];
    const route = routeWorkflowEdges(nodes, [edge('r', 'review', 'start', 'top', 'top', 'reject')]).get('r')!;
    expect(route).toBeDefined();
    route.points.slice(1).forEach((point, i) => expect(crossesRect(route.points[i], point, { left: 200, right: 304, top: 30, bottom: 64 })).toBe(false));
});
