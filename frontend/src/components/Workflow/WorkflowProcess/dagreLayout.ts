import dagre from 'dagre';
import type { Edge, Node } from '@xyflow/react';

const snap = (value: number) => Math.round(value / 15) * 15;
function size(node: Node) {
    const small = ['timer', 'hook', 'parallel', 'exclusive'].includes(node.type || '') || (node.data?.properties as any)?.assigneeType === 'childticket';
    return { width: node.measured?.width || node.width || (small ? 40 : 104),
        height: node.measured?.height || node.height || (small ? 40 : 34) };
}
export function isReturnEdge(edge: Edge, source?: Node, target?: Node) {
    const props: any = edge.data?.properties || {};
    return /reject|retreat|withdraw|驳回|退回|拒绝|撤回/i.test(`${props.type || ''} ${props.name || ''}`)
        || target?.type === 'start' || source?.type === 'end' || edge.source === edge.target;
}

/** Layout only the business DAG; feedback links must not change approval ranks. */
export function getLayoutedGraph(nodes: Node[], edges: Edge[]): { nodes: Node[]; edges: Edge[] } {
    if (!nodes.length) return { nodes, edges };
    const byId = new Map(nodes.map(node => [node.id, node]));
    const feedback = new Set(edges.filter(edge => isReturnEdge(edge, byId.get(edge.source), byId.get(edge.target))).map(edge => edge.id));
    const ordered = [...edges].sort((a, b) => Number((a.data?.properties as any)?.priority || 0) - Number((b.data?.properties as any)?.priority || 0) || a.id.localeCompare(b.id));
    // Remove remaining back edges deterministically (custom loops without reject labels).
    const visited = new Set<string>(), active = new Set<string>();
    const walk = (id: string) => {
        if (visited.has(id)) return;
        visited.add(id); active.add(id);
        ordered.filter(edge => edge.source === id && byId.has(edge.target) && !feedback.has(edge.id)).forEach(edge => {
            if (active.has(edge.target)) feedback.add(edge.id);
            else walk(edge.target);
        });
        active.delete(id);
    };
    [...nodes].sort((a, b) => Number(b.type === 'start') - Number(a.type === 'start') || a.id.localeCompare(b.id)).forEach(node => walk(node.id));
    const graph = new dagre.graphlib.Graph({ multigraph: true });
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph({ rankdir: 'TB', ranker: 'network-simplex', nodesep: 100, edgesep: 35, ranksep: 115, marginx: 100, marginy: 60 });
    [...nodes].sort((a, b) => a.id.localeCompare(b.id)).forEach(node => graph.setNode(node.id, size(node)));
    ordered.filter(edge => !feedback.has(edge.id) && byId.has(edge.source) && byId.has(edge.target)).forEach(edge => {
        graph.setEdge(edge.source, edge.target, { weight: 2, minlen: 1 }, edge.id);
    });
    dagre.layout(graph);
    const positioned = nodes.map(node => {
        const position = graph.node(node.id), dimensions = size(node);
        return position ? { ...node, position: { x: snap(position.x - dimensions.width / 2), y: snap(position.y - dimensions.height / 2) } } : node;
    });
    return { nodes: positioned, edges: edges.map(edge => {
        // Vertical main paths and side-channel returns are part of the layout and
        // persist together, so undo restores both coordinates and port choices.
        if (!byId.has(edge.source) || !byId.has(edge.target)) return edge;
        return { ...edge, sourceHandle: feedback.has(edge.id) ? 'left' : 'bottom', targetHandle: feedback.has(edge.id) ? 'left' : 'top' };
    }) };
}

export function getLayoutedNodes(nodes: Node[], edges: Edge[]): Node[] {
    return getLayoutedGraph(nodes, edges).nodes;
}
