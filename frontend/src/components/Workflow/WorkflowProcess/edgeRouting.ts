import type { Edge, Node } from '@xyflow/react';

export interface Point { x: number; y: number; }
interface Rect { left: number; right: number; top: number; bottom: number; }
export interface EdgeRoute { points: Point[]; labelX: number; labelY: number; }
type Segment = [Point, Point];

export function actionColor(type = '', name = ''): string {
    return /reject|retreat|withdraw|驳回|退回|拒绝|撤回/i.test(`${type} ${name}`) ? '#a97850' : '#1976d2';
}

function dimensions(node: Node) {
    const small = ['hook', 'timer', 'parallel', 'exclusive'].includes(node.type || '') || (node.data?.properties as any)?.assigneeType === 'childticket';
    return { width: node.measured?.width || node.width || (small ? 40 : 104),
        height: node.measured?.height || node.height || (small ? 40 : 34) };
}
function anchor(node: Node, side: string): Point {
    const { width, height } = dimensions(node);
    const { x, y } = node.position;
    if (side === 'left') return { x, y: y + height / 2 };
    if (side === 'right') return { x: x + width, y: y + height / 2 };
    if (side === 'bottom') return { x: x + width / 2, y: y + height };
    return { x: x + width / 2, y };
}
function escape(point: Point, side: string, distance: number): Point {
    return { x: point.x + (side === 'left' ? -distance : side === 'right' ? distance : 0),
        y: point.y + (side === 'top' ? -distance : side === 'bottom' ? distance : 0) };
}
function overlap(a: number, b: number, c: number, d: number) {
    return Math.max(0, Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d)));
}
export function crossesRect(a: Point, b: Point, rect: Rect): boolean {
    if (a.y === b.y) return a.y > rect.top && a.y < rect.bottom && overlap(a.x, b.x, rect.left, rect.right) > 0;
    return a.x > rect.left && a.x < rect.right && overlap(a.y, b.y, rect.top, rect.bottom) > 0;
}
function congestion(a: Point, b: Point, used: Segment[]) {
    let cost = 0;
    for (const [c, d] of used) {
        if (a.y === b.y && c.y === d.y) {
            const gap = Math.abs(a.y - c.y);
            if (gap < 24) cost += overlap(a.x, b.x, c.x, d.x) * 14 * (1 - gap / 24);
        } else if (a.x === b.x && c.x === d.x) {
            const gap = Math.abs(a.x - c.x);
            if (gap < 24) cost += overlap(a.y, b.y, c.y, d.y) * 14 * (1 - gap / 24);
        } else if (a.y === b.y && c.x === d.x) {
            if (c.x > Math.min(a.x, b.x) && c.x < Math.max(a.x, b.x) && a.y > Math.min(c.y, d.y) && a.y < Math.max(c.y, d.y)) cost += 65;
        } else if (a.x === b.x && c.y === d.y) {
            if (a.x > Math.min(c.x, d.x) && a.x < Math.max(c.x, d.x) && c.y > Math.min(a.y, b.y) && c.y < Math.max(a.y, b.y)) cost += 65;
        }
    }
    return cost;
}

// Binary heap keeps the orthogonal grid search practical on larger diagrams.
class Queue {
    items: { key: string; score: number; cost: number; x: number; y: number; direction: number }[] = [];
    push(item: typeof this.items[number]) {
        const items = this.items;
        items.push(item);
        let i = items.length - 1;
        while (i > 0) {
            const parent = Math.floor((i - 1) / 2);
            if (items[parent].score <= item.score) break;
            items[i] = items[parent]; i = parent;
        }
        items[i] = item;
    }
    pop() {
        const items = this.items, first = items[0], last = items.pop()!;
        if (items.length) {
            let i = 0;
            while (i * 2 + 1 < items.length) {
                let child = i * 2 + 1;
                if (child + 1 < items.length && items[child + 1].score < items[child].score) child++;
                if (last.score <= items[child].score) break;
                items[i] = items[child]; i = child;
            }
            items[i] = last;
        }
        return first;
    }
}

function findPath(start: Point, end: Point, rects: Rect[], used: Segment[], lane: number): Point[] | null {
    const margin = 24 + lane * 22;
    const xs = new Set([start.x, end.x, start.x - margin, start.x + margin, end.x - margin, end.x + margin]);
    const ys = new Set([start.y, end.y, start.y - margin, start.y + margin, end.y - margin, end.y + margin]);
    rects.forEach(rect => { xs.add(rect.left); xs.add(rect.right); ys.add(rect.top); ys.add(rect.bottom); });
    xs.add(Math.min(...rects.map(r => r.left), start.x, end.x) - margin);
    xs.add(Math.max(...rects.map(r => r.right), start.x, end.x) + margin);
    ys.add(Math.min(...rects.map(r => r.top), start.y, end.y) - margin);
    ys.add(Math.max(...rects.map(r => r.bottom), start.y, end.y) + margin);
    const xValues = Array.from(xs).sort((a, b) => a - b), yValues = Array.from(ys).sort((a, b) => a - b);
    const sx = xValues.indexOf(start.x), sy = yValues.indexOf(start.y);
    const ex = xValues.indexOf(end.x), ey = yValues.indexOf(end.y);
    const queue = new Queue(), costs = new Map<string, number>(), parents = new Map<string, string>();
    const key = `${sx},${sy},0`;
    queue.push({ key, x: sx, y: sy, direction: 0, cost: 0, score: 0 }); costs.set(key, 0);
    while (queue.items.length) {
        const current = queue.pop();
        if (current.cost !== costs.get(current.key)) continue;
        if (current.x === ex && current.y === ey) {
            const points: Point[] = [];
            let cursor: string | undefined = current.key;
            while (cursor) { const [x, y] = cursor.split(',').map(Number); points.unshift({ x: xValues[x], y: yValues[y] }); cursor = parents.get(cursor); }
            return points;
        }
        for (const [dx, dy, direction] of [[1, 0, 1], [-1, 0, 1], [0, 1, 2], [0, -1, 2]]) {
            const x = current.x + dx, y = current.y + dy;
            if (x < 0 || y < 0 || x >= xValues.length || y >= yValues.length) continue;
            const a = { x: xValues[current.x], y: yValues[current.y] }, b = { x: xValues[x], y: yValues[y] };
            if (rects.some(rect => crossesRect(a, b, rect))) continue;
            const cost = current.cost + Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
                + (current.direction && current.direction !== direction ? 18 : 0) + congestion(a, b, used);
            const nextKey = `${x},${y},${direction}`;
            if (cost >= (costs.get(nextKey) ?? Infinity)) continue;
            costs.set(nextKey, cost); parents.set(nextKey, current.key);
            queue.push({ key: nextKey, x, y, direction, cost, score: cost + Math.abs(b.x - end.x) + Math.abs(b.y - end.y) });
        }
    }
    return null;
}

function simplify(points: Point[]) {
    const result: Point[] = [];
    for (const point of points) {
        if (result.length && point.x === result[result.length - 1].x && point.y === result[result.length - 1].y) continue;
        while (result.length > 1) {
            const a = result[result.length - 2], b = result[result.length - 1];
            if ((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y)) result.pop();
            else break;
        }
        result.push(point);
    }
    return result;
}

export function routeWorkflowEdges(nodes: Node[], edges: Edge[]): Map<string, EdgeRoute> {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const rects = nodes.map(node => { const size = dimensions(node); return { left: node.position.x - 12, right: node.position.x + size.width + 12,
        top: node.position.y - 12, bottom: node.position.y + size.height + 12 }; });
    const routed: { source: string; target: string; segments: Segment[] }[] = [];
    const routes = new Map<string, EdgeRoute>();
    const labels: { x: number; y: number; width: number }[] = [];
    const returnLanes = { top: 0, bottom: 0, left: 0, right: 0 };
    const portLanes = new Map<string, number>();
    const ordered = [...edges].sort((a, b) => Number((a.data?.properties as any)?.type === 'reject') -
        Number((b.data?.properties as any)?.type === 'reject') || a.id.localeCompare(b.id));
    ordered.forEach((edge, index) => {
        const source = byId.get(edge.source), target = byId.get(edge.target);
        if (!source || !target) return;
        // Shared trunks at a fork/merge are intentional. Penalising them forces
        // sibling branches into unnecessarily long, crossing detours.
        const used = routed.filter(route => (route.source !== edge.source && route.target !== edge.target)
            || (route.source === edge.source && route.target === edge.target)).flatMap(route => route.segments);
        const sourceSide = edge.sourceHandle || 'top', targetSide = edge.targetHandle || 'top';
        const start = anchor(source, sourceSide), end = anchor(target, targetSide);
        // Different escape lengths separate connections sharing the same handle.
        const port = `${edge.source}:${sourceSide}`;
        const portLane = portLanes.get(port) || 0;
        portLanes.set(port, portLane + 1);
        const distance = 20 + portLane * 8;
        const escapedStart = escape(start, sourceSide, distance), escapedEnd = escape(end, targetSide, distance);
        let middle: Point[] | null = null;
        // Keep common return-to-start lines in clean, separate outer channels.
        if (sourceSide === targetSide && (sourceSide === 'top' || sourceSide === 'bottom')
            && (source.position.x >= target.position.x || (edge.data?.properties as any)?.type === 'reject')) {
            const side = sourceSide;
            const lane = returnLanes[side]++;
            const sign = side === 'top' ? -1 : 1;
            const sourceOffset = start.x + lane * 18;
            const targetOffset = end.x - lane * 18;
            // Only obstacles within this return line's horizontal span affect its
            // outer channel. Moving an unrelated node on the right must not move it.
            const left = Math.min(start.x, end.x, sourceOffset, targetOffset) - 12;
            const right = Math.max(start.x, end.x, sourceOffset, targetOffset) + 12;
            const relevant = rects.filter(rect => rect.right >= left && rect.left <= right);
            const outer = side === 'top' ? Math.min(...relevant.map(rect => rect.top)) : Math.max(...relevant.map(rect => rect.bottom));
            const corridor = outer + sign * (28 + lane * 28);
            const candidate = [start, { x: start.x, y: start.y + sign * 16 },
                { x: sourceOffset, y: start.y + sign * 16 }, { x: sourceOffset, y: corridor },
                { x: targetOffset, y: corridor }, { x: targetOffset, y: end.y + sign * 16 },
                { x: end.x, y: end.y + sign * 16 }, end];
            const clear = candidate.slice(1).every((point, i) => !rects.some(rect => crossesRect(candidate[i], point,
                { left: rect.left + 12, right: rect.right - 12, top: rect.top + 12, bottom: rect.bottom - 12 })));
            if (clear) middle = candidate;
        }
        // Top-to-bottom layouts keep feedback in left/right side channels.
        if (!middle && sourceSide === targetSide && (sourceSide === 'left' || sourceSide === 'right')
            && (source.position.y >= target.position.y || (edge.data?.properties as any)?.type === 'reject')) {
            const lane = returnLanes[sourceSide]++, sign = sourceSide === 'left' ? -1 : 1;
            const sourceOffset = start.y + lane * 18, targetOffset = end.y - lane * 18;
            const top = Math.min(start.y, end.y, sourceOffset, targetOffset) - 12;
            const bottom = Math.max(start.y, end.y, sourceOffset, targetOffset) + 12;
            const relevant = rects.filter(rect => rect.bottom >= top && rect.top <= bottom);
            const outer = sourceSide === 'left' ? Math.min(...relevant.map(rect => rect.left)) : Math.max(...relevant.map(rect => rect.right));
            const corridor = outer + sign * (36 + lane * 32);
            const candidate = [start, { x: start.x + sign * 16, y: start.y },
                { x: start.x + sign * 16, y: sourceOffset }, { x: corridor, y: sourceOffset },
                { x: corridor, y: targetOffset }, { x: end.x + sign * 16, y: targetOffset },
                { x: end.x + sign * 16, y: end.y }, end];
            if (candidate.slice(1).every((point, i) => !rects.some(rect => crossesRect(candidate[i], point,
                { left: rect.left + 12, right: rect.right - 12, top: rect.top + 12, bottom: rect.bottom - 12 })))) middle = candidate;
        }
        // Adjacent ranks need a short, predictable fork, not a whole-canvas search.
        if (!middle && sourceSide === 'bottom' && targetSide === 'top' && escapedStart.y <= escapedEnd.y) {
            const middleY = (escapedStart.y + escapedEnd.y) / 2 + portLane * 8;
            const candidate = [escapedStart, { x: escapedStart.x, y: middleY }, { x: escapedEnd.x, y: middleY }, escapedEnd];
            const clear = candidate.slice(1).every((point, i) => !rects.some(rect => crossesRect(candidate[i], point, rect)));
            if (clear && !candidate.slice(1).some((point, i) => congestion(candidate[i], point, used) > 150)) middle = candidate;
        }
        if (!middle) middle = findPath(escapedStart, escapedEnd, rects, used, index);
        if (!middle) return; // Fall back to React Flow's smooth path for overlapping/invalid node geometry.
        const points = simplify([start, ...middle, end]);
        const segments = points.slice(1).map((point, i) => [points[i], point] as Segment);
        routed.push({ source: edge.source, target: edge.target, segments });
        const name = String((edge.data?.properties as any)?.name || '');
        const width = Math.max(30, Array.from(name).length * 12);
        const candidates = segments.map(([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
            length: Math.abs(a.x - b.x) + Math.abs(a.y - b.y), horizontal: a.y === b.y }))
            .sort((a, b) => Number(b.horizontal) - Number(a.horizontal) || b.length - a.length);
        const label = candidates.find(candidate => !labels.some(other => Math.abs(candidate.x - other.x) < (width + other.width) / 2 + 8 && Math.abs(candidate.y - other.y) < 20)) || candidates[0];
        if (!label) return;
        labels.push({ ...label, width });
        routes.set(edge.id, { points, labelX: label.x, labelY: label.y });
    });
    return routes;
}

export function roundedPath(points: Point[], radius = 6): string {
    if (!points.length) return '';
    let path = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
        const a = points[i - 1], b = points[i], c = points[i + 1];
        const first = Math.hypot(b.x - a.x, b.y - a.y), second = Math.hypot(c.x - b.x, c.y - b.y);
        const r = Math.min(radius, first / 2, second / 2);
        if (!first || !second) continue;
        path += ` L ${b.x - (b.x - a.x) * r / first} ${b.y - (b.y - a.y) * r / first}`;
        path += ` Q ${b.x} ${b.y} ${b.x + (c.x - b.x) * r / second} ${b.y + (c.y - b.y) * r / second}`;
    }
    const last = points[points.length - 1];
    return `${path} L ${last.x} ${last.y}`;
}
