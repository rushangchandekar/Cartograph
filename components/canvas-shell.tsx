"use client";

import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { ReactFlow, Background, Controls, MiniMap, type Node, type Edge, type ReactFlowInstance } from "reactflow";
import "reactflow/dist/style.css";
import { CanvasLeftRail } from "./canvas-left-rail";
import { CanvasRightPane } from "./canvas-right-pane";
import { FolderPanelNode } from "./canvas-nodes/FolderPanelNode";
import { filesInNode, nodeForFile, topLevelFolder, useGraphLayout, useParseResult } from "@/lib/graph-layout";
import { fileNeighbours } from "@/lib/graph-math";
import type { ParseResult } from "@/lib/parse-result";

const nodeTypes = {
    custom: FolderPanelNode,
};

export function CanvasShell({ parseResult }: { parseResult: ParseResult }) {
    const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
    const graphData = useParseResult(parseResult, expandedFolders);
    const layout = useGraphLayout(graphData);

    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
    const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
    const [hoveredKey, setHoveredKey] = useState<string | null>(null);
    const [activeCategory, setActiveCategory] = useState<string | null>(null);
    const reactFlowInstance = useRef<ReactFlowInstance | null>(null);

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

    // Refit on open — only zoom OUT, never zoom in. Keyed on the set itself, not
    // its size, so opening one panel while closing another still refits.
    useEffect(() => {
        const instance = reactFlowInstance.current;
        if (!instance) return;

        const currentZoom = instance.getZoom();
        instance.fitView({
            padding: 0.15,
            includeHiddenNodes: false,
            minZoom: 0.1,
            maxZoom: Math.min(1, currentZoom),
        });
    }, [expandedFolders]);

    const handleNodeClick = (event: React.MouseEvent, node: Node) => {
        event.stopPropagation();
        const folder = node.data?.folder as string | undefined;
        if (folder) toggleFolder(folder);
        setSelectedNodeId(node.id);
        setSelectedFilePath(null);
    };

    const handlePaneClick = () => {
        setSelectedNodeId(null);
        setSelectedFilePath(null);
    };

    // What a selection lights up. Built from the parsed edge list, not the drawn
    // lines: the layout drops edges whose ends are not drawn rows, and the old
    // "any edge touching this panel" fallback lit up panels the file never touched.
    const { displayNodes, displayEdges } = useMemo(() => {
        // A row's file always belongs to its own panel, so handing each panel the
        // hovered path only when it lives in that panel lights the row when there
        // is one, and the collapsed panel when there is not.
        const hoveredNodeId = hoveredKey ? nodeForFile(graphData.folderToNode, hoveredKey) : null;
        const lightData = (node: Node, connected: Set<string>) => {
            // A panel dimming on a category is decided by the real files it draws:
            // folding can drop a whole folder's files into its parent's panel.
            const matchedCount = activeCategory === null
                ? undefined
                : filesInNode(parseResult.files, graphData.folderToNode, node.id)
                    .filter((p) => topLevelFolder(p) === activeCategory).length;
            return {
                ...node.data,
                matchedCount,
                dimmed:
                    (selectedNodeId !== null && !connected.has(node.id)) ||
                    (activeCategory !== null && (matchedCount ?? 0) === 0),
                selectedFilePath: node.id === selectedNodeId ? selectedFilePath : null,
                hoveredPath: node.id === hoveredNodeId ? hoveredKey : null,
                onToggleFolder: toggleFolder,
                onSelectFile: (filePath: string) => {
                    setSelectedNodeId(node.id);
                    setSelectedFilePath(filePath);
                },
                onHoverFile: setHoveredKey,
            };
        };

        if (selectedNodeId === null) {
            return {
                displayNodes: layout.nodes.map((node) => ({ ...node, data: lightData(node, new Set()) })),
                displayEdges: layout.edges,
            };
        }

        const connectedNodeIds = new Set<string>([selectedNodeId]);
        if (selectedFilePath) {
            const { imports, importers } = fileNeighbours(parseResult.edges, selectedFilePath);
            for (const p of imports.concat(importers)) {
                connectedNodeIds.add(nodeForFile(graphData.folderToNode, p));
            }
        } else {
            // A whole panel was picked: its own panels, from the same edge list.
            for (const e of parseResult.edges) {
                if (!e.resolved || !e.to) continue;
                const from = nodeForFile(graphData.folderToNode, e.from);
                const to = nodeForFile(graphData.folderToNode, e.to);
                if (from === selectedNodeId) connectedNodeIds.add(to);
                if (to === selectedNodeId) connectedNodeIds.add(from);
            }
        }

        const nodesWithSelection: Node[] = layout.nodes.map((node) => ({
            ...node,
            data: lightData(node, connectedNodeIds),
        }));

        // A file lights only the lines that actually run to its row. A panel lights
        // every line that touches it. Nothing lights a line it has no import in.
        const selectedHandle = selectedFilePath ? `${selectedNodeId}::${selectedFilePath}` : null;
        const edgesWithSelection: Edge[] = layout.edges.map((edge) => {
            const isConnected = selectedHandle
                ? edge.sourceHandle === selectedHandle || edge.targetHandle === selectedHandle
                : edge.source === selectedNodeId || edge.target === selectedNodeId;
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
        };
    }, [
        layout.nodes,
        layout.edges,
        graphData.folderToNode,
        parseResult.edges,
        parseResult.files,
        selectedNodeId,
        selectedFilePath,
        hoveredKey,
        toggleFolder,
        activeCategory,
    ]);

    return (
        <div className="flex flex-1 h-full w-full overflow-hidden bg-zinc-50 dark:bg-zinc-950" onClick={handlePaneClick}>
            {/* Left Rail - Categories */}
            <CanvasLeftRail
                parseResult={parseResult}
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
                parseResult={parseResult}
                onSelectFile={(nodeId, filePath) => { setSelectedNodeId(nodeId); setSelectedFilePath(filePath); }}
                hoveredKey={hoveredKey}
                onHoverKey={setHoveredKey}
            />
        </div>
    );
}