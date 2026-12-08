import { EdgeProps, getSmoothStepPath, useReactFlow } from '@xyflow/react';
import React from 'react';
import { useTheme } from '@mui/material/styles';
import { actionColor, EdgeRoute, roundedPath } from './edgeRouting';

interface EdgeData {
    routing?: EdgeRoute;
    properties?: {
        name?: string;
        description?: string;
        condition?: string;
        [key: string]: any;
    };
}

function CustomEdge(props: EdgeProps) {
    const {
        id,
        sourceX,
        sourceY,
        targetX,
        targetY,
        sourcePosition,
        targetPosition,
        style = {},
        selected,
        data,
    } = props;
    const { setEdges } = useReactFlow();
    const theme = useTheme();

    const [fallbackPath, fallbackLabelX, fallbackLabelY] = getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
    });

    const edgeData = data as EdgeData | undefined;
    const route = edgeData?.routing;
    const points = route?.points.map(point => ({ ...point }));
    if (points?.length) {
        points[0] = { x: sourceX, y: sourceY };
        points[points.length - 1] = { x: targetX, y: targetY };
    }
    const edgePath = points ? roundedPath(points) : fallbackPath;
    const labelX = route?.labelX ?? fallbackLabelX;
    const labelY = route?.labelY ?? fallbackLabelY;
    const color = actionColor(edgeData?.properties?.type, edgeData?.properties?.name);
    const labelWidth = Math.max(30, Array.from(edgeData?.properties?.name || '').length * 10 + 10);
    const lineColor = selected ? color : '#89939f';
    const arrowMarkerId = `arrow-${id}`;

    const handleLabelClick = (event: React.MouseEvent) => {
        console.log('handleLabelClick', event);
        event.stopPropagation();

        // 选中当前连线
        setEdges((edges) =>
            edges.map((edge) => ({
                ...edge,
                selected: edge.id === id,
            }))
        );

        // 触发自定义事件来通知父组件
        const customEvent = new CustomEvent('edgeLabelClick', {
            detail: { edgeId: id },
            bubbles: true,
        });
        event.currentTarget.dispatchEvent(customEvent);
    };

    return (
        <>
            <defs>
                <marker
                    id={arrowMarkerId}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto"
                >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill={lineColor} />
                </marker>
            </defs>

            <path
                id={id}
                style={{
                    ...style,
                    strokeWidth: selected ? 2 : 1.5,
                    stroke: lineColor,
                    fill: 'none',
                }}
                className="react-flow__edge-path"
                d={edgePath}
                markerEnd={`url(#${arrowMarkerId})`}
            />

            {/* 连线标签 */}
            {(data as EdgeData)?.properties?.name && (
                <>
                    {/* 可点击的背景区域 */}
                    <rect
                        x={labelX - labelWidth / 2}
                        y={labelY - 8}
                        width={labelWidth}
                        height={16}
                        fill={theme.palette.background.paper}
                        style={{ cursor: 'pointer' }}
                        onClick={handleLabelClick}
                    />
                    {/* 文字标签 */}
                    <text
                        x={labelX}
                        y={labelY}
                        textAnchor="middle"
                        dominantBaseline="central"
                        style={{
                            fontSize: '10px',
                            fontWeight: 'bold',
                            fill: color,
                            cursor: 'pointer',
                            userSelect: 'none',
                        }}
                        onClick={handleLabelClick}
                    >
                        {(data as EdgeData).properties!.name}
                    </text>
                </>
            )}
        </>
    );
};

export { CustomEdge };
