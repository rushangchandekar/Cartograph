"use client";

import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { ReactFlow, Background, Controls, MiniMap, type Node, type Edge, type ReactFlowInstance } from "reactflow";
import "reactflow/dist/style.css";
import { CanvasLeftRail } from "./canvas-left-rail";
import { CanvasRightPane } from "./canvas-right-pane";
import { FolderPanelNode } from "./canvas-nodes/FolderPanelNode";
import { useGraphLayout, useParseResult } from "@/lib/graph-layout";
import type { ParseResult } from "@/lib/parse-result";

const nodeTypes = {
    custom: FolderPanelNode,
};

export function CanvasShell({ parseResult }: { parseResult: ParseResult }) {
    const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
    const graphData = useParseResult(parseResult, expandedFolders);
    const layout = useGraphLayout(graphData, expandedFolders);

    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
    const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
    const [hoveredKey, setHoveredKey] = useState<string | null>(null);
    const [activeCategory, setActiveCategory] = useState<string | null>(null);
    const reactFlowInstance = useRef<ReactFlowInstance | null>(null);
    const prevExpandedCount = useRef(expandedFolders.size);

    const onInit = useCallback((instance: ReactFlowInstance) => {
        reactFlowInstance.current = instance;
    }, []);

    const toggleFolder = useCallback((folder: string) => {
        setExpandedFolders((prev) => {
            const next = new Set(prev);
            if (next.has(folder)) {
                next.delete(folder);
            } else {
                next.add(folder);
            }
            return next;
        });
    }, []);

    // Refit on open — only zoom OUT, never zoom in
    useEffect(() => {
        const instance = reactFlowInstance.current;
        if (!instance || expandedFolders.size <= prevExpandedCount.current) {
            prevExpandedCount.current = expandedFolders.size;
            return;
        }

        const currentZoom = instance.getZoom();
        instance.fitView({
            padding: 0.15,
            includeHiddenNodes: false,
            minZoom: 0.1,
            maxZoom: Math.min(1, currentZoom),
        });

        prevExpandedCount.current = expandedFolders.size;
    }, [expandedFolders.size]);

    const handleNodeClick = (event: React.MouseEvent, node: Node) => {
        event.stopPropagation();
        const folder = node.data?.folder as string | undefined;
        if (folder && !expandedFolders.has(folder)) {
            toggleFolder(folder);
        }
        setSelectedNodeId(node.id);
        setSelectedFilePath(null);
    };

    const handlePaneClick = () => {
        setSelectedNodeId(null);
        setSelectedFilePath(null);
    };

    // Compute dimmed state for nodes and edges when a selection is active
    const { displayNodes, displayEdges, focusSet } = useMemo(() => {
        const hasSelection = selectedNodeId !== null;
        if (!hasSelection) {
            const nodesWithCallbacks: Node[] = layout.nodes.map((node) => ({
                ...node,
                data: {
                    ...node.data,
                    dimmed: activeCategory !== null && node.data.folder !== activeCategory,
                    selectedFilePath: null,
                    onToggleFolder: toggleFolder,
                    onSelectFile: (filePath: string) => {
                        setSelectedNodeId(node.id);
                        setSelectedFilePath(filePath);
                    },
                },
            }));
            return {
                displayNodes: nodesWithCallbacks,
                displayEdges: layout.edges,
                focusSet: new Set<string>(),
            };
        }

        const selectedHandleId = selectedFilePath ? `${selectedNodeId}::${selectedFilePath}` : null;
        const connectedNodeIds = new Set<string>([selectedNodeId]);
        const connectedEdgeIds = new Set<string>();

        for (const edge of layout.edges) {
            const matchesSource = selectedHandleId
                ? edge.sourceHandle === selectedHandleId || (edge.source === selectedNodeId && !edge.sourceHandle)
                : edge.source === selectedNodeId;
            const matchesTarget = selectedHandleId
                ? edge.targetHandle === selectedHandleId || (edge.target === selectedNodeId && !edge.targetHandle)
                : edge.target === selectedNodeId;

            if (matchesSource || matchesTarget) {
                connectedEdgeIds.add(edge.id);
                connectedNodeIds.add(edge.source);
                connectedNodeIds.add(edge.target);
            }
        }

        const nodesWithSelection: Node[] = layout.nodes.map((node) => ({
            ...node,
            data: {
                ...node.data,
                dimmed: !connectedNodeIds.has(node.id) || (activeCategory !== null && node.data.folder !== activeCategory),
                selectedFilePath: node.id === selectedNodeId ? selectedFilePath : null,
                onToggleFolder: toggleFolder,
                onSelectFile: (filePath: string) => {
                    setSelectedNodeId(node.id);
                    setSelectedFilePath(filePath);
                },
            },
        }));

        const edgesWithSelection: Edge[] = layout.edges.map((edge) => {
            const isConnected = connectedEdgeIds.has(edge.id);
            return {
                ...edge,
                style: {
                    ...edge.style,
                    opacity: isConnected ? 1 : 0.12,
                    stroke: isConnected ? "#3b82f6" : "#888",
                    strokeWidth: isConnected ? 2 : 1,
                },
            };
        });

        return {
            displayNodes: nodesWithSelection,
            displayEdges: edgesWithSelection,
            focusSet: connectedNodeIds,
        };
    }, [layout.nodes, layout.edges, selectedNodeId, selectedFilePath, toggleFolder, activeCategory]);

    return (
        <div className="flex flex-1 h-full w-full overflow-hidden bg-zinc-50 dark:bg-zinc-950" onClick={handlePaneClick}>
            {/* Left Rail - Categories */}
            <CanvasLeftRail
                graphData={graphData}
                expandedFolders={expandedFolders}
                onToggleFolder={toggleFolder}
                focusSet={focusSet}
                selectedNodeId={selectedNodeId}
                activeCategory={activeCategory}
                onCategoryClick={setActiveCategory}
            />

            {/* Center - Canvas */}
            <div className="flex-1 flex h-full w-full relative min-w-0 min-h-0">
                <ReactFlow
                    nodes={displayNodes}
                    edges={displayEdges}
                    nodeTypes={nodeTypes}
                    onNodeClick={handleNodeClick}
                    onPaneClick={handlePaneClick}
                    onInit={onInit}
                    fitView
                    fitViewOptions={{ padding: 0.2 }}
                    nodesDraggable={false}
                    elementsSelectable={false}
                    minZoom={0.1}
                    maxZoom={2}
                >
                    <Background color="#888" gap={16} />
                    <Controls />
                    <MiniMap />
                </ReactFlow>
            </div>

            {/* Right Pane - Details */}
            <CanvasRightPane
                selectedNodeId={selectedNodeId}
                selectedFilePath={selectedFilePath}
                graphData={graphData}
                layout={layout}
                parseResult={parseResult}
                onSelectFile={(nodeId, filePath) => { setSelectedNodeId(nodeId); setSelectedFilePath(filePath); }}
                onSelectNode={(nodeId) => { setSelectedNodeId(nodeId); setSelectedFilePath(null); }}
                hoveredKey={hoveredKey}
                onHoverKey={setHoveredKey}
            />
        </div>
    );
}