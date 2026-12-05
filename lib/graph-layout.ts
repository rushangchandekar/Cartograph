"use client";

import { useMemo } from "react";
import dagre from "dagre";
import type { Node, Edge } from "reactflow";
import type { ParseResult, ParsedFile, ImportEdge } from "@/lib/parse-result";

export interface GraphNodeData {
    id: string;
    label: string;
    folder: string;
    color: string;
    width: number;
    fileCount?: number;
    fanIn: number;
    fanOut: number;
    files?: Array<{ path: string; fanIn: number; fanOut: number }>;
    expanded?: boolean;
    dimmed?: boolean;
    selectedFilePath?: string | null;
    onSelectFile?: (filePath: string) => void;
    onToggleFolder?: (folder: string) => void;
}

export interface GraphEdgeData {
    from: string;
    to: string;
    sourceHandle?: string;
    targetHandle?: string;
}

export interface GraphData {
    nodes: Array<{ id: string; data: GraphNodeData }>;
    edges: GraphEdgeData[];
}

const CATEGORY_COLORS = [
    "#e41a1c", "#377eb8", "#4daf4a", "#984ea3", "#ff7f00",
    "#eab308", "#a65628", "#f781bf", "#64748b", "#0d9488",
    "#ea580c", "#6366f1", "#db2777", "#65a30d", "#d97706",
];

function normalizePath(p: string): string {
    return p.replace(/\\/g, "/");
}

function getFolderColor(folder: string): string {
    let hash = 0;
    for (let i = 0; i < folder.length; i++) {
        hash = ((hash << 5) - hash) + folder.charCodeAt(i);
        hash |= 0;
    }
    return CATEGORY_COLORS[Math.abs(hash) % CATEGORY_COLORS.length];
}

function getFolderName(filePath: string): string {
    const normalized = normalizePath(filePath);
    const parts = normalized.split("/");
    if (parts.length <= 1) return "root";
    return parts.slice(0, -1).join("/");
}

function buildFolderTree(files: ParsedFile[]): Map<string, Set<string>> {
    const folderMap = new Map<string, Set<string>>();

    for (const file of files) {
        const normalizedRel = normalizePath(file.relativePath);
        const folder = getFolderName(normalizedRel);
        if (!folderMap.has(folder)) {
            folderMap.set(folder, new Set());
        }
        folderMap.get(folder)!.add(normalizedRel);
    }

    return folderMap;
}

function getParentFolder(folder: string): string | null {
    if (folder === "root") return null;
    const parts = folder.split("/");
    if (parts.length <= 1) return "root";
    parts.pop();
    return parts.join("/");
}

function computeFolding(
    initialFolderMap: Map<string, Set<string>>,
    maxNodes: number = 24,
    minFilesPerNode: number = 2
): Map<string, string> {
    // Clone map so we don't mutate caller state
    const nodeFiles = new Map<string, Set<string>>();
    const folderToNode = new Map<string, string>();

    for (const [folder, files] of initialFolderMap.entries()) {
        nodeFiles.set(folder, new Set(files));
        folderToNode.set(folder, folder);
    }

    const mergePass = (threshold: number) => {
        // Compute max depth present
        const allNodes = Array.from(nodeFiles.keys());
        const depths = new Map<string, number>();
        let maxDepth = 0;
        for (const n of allNodes) {
            const d = n === "root" ? 0 : n.split("/").length;
            depths.set(n, d);
            if (d > maxDepth) maxDepth = d;
        }

        // Work deepest-first; each depth pass is computed fresh from snapshot sizes
        for (let depth = maxDepth; depth >= 1; depth--) {
            const atDepth = Array.from(nodeFiles.keys()).filter(
                (n) => (n === "root" ? 0 : n.split("/").length) === depth
            );

            // Snapshot sizes at this depth before mutating
            const snapshotSizes = new Map<string, number>();
            for (const n of atDepth) {
                snapshotSizes.set(n, nodeFiles.get(n)?.size ?? 0);
            }

            for (const node of atDepth) {
                const size = snapshotSizes.get(node) ?? 0;
                if (size >= threshold) continue;

                const parent = getParentFolder(node);
                if (!parent) continue;

                // Ensure parent exists as a node if we're merging into it
                if (!nodeFiles.has(parent)) {
                    nodeFiles.set(parent, new Set());
                }

                const filesToMove = nodeFiles.get(node);
                if (filesToMove) {
                    const targetSet = nodeFiles.get(parent)!;
                    for (const f of filesToMove) {
                        targetSet.add(f);
                    }
                    nodeFiles.delete(node);
                    // Update any original folders that pointed to `node`
                    for (const [origFolder, mapped] of folderToNode.entries()) {
                        if (mapped === node) {
                            folderToNode.set(origFolder, parent);
                        }
                    }
                }
            }
        }
    };

    // Always run the base pass (< 2 files merge into parent, deepest-first)
    let threshold = minFilesPerNode;
    mergePass(threshold);

    // If still above maxNodes, raise threshold until <= maxNodes
    while (nodeFiles.size > maxNodes && threshold <= 20) {
        threshold++;
        const before = nodeFiles.size;
        mergePass(threshold);
        if (nodeFiles.size === before) break;
    }

    return folderToNode;
}

/** Compute the shortest unique suffix label among all visible nodes */
function computeUniqueLabels(nodeIds: string[]): Map<string, string> {
    const labels = new Map<string, string>();
    const segmentsByNode = new Map<string, string[]>();

    for (const id of nodeIds) {
        if (id === "root") {
            labels.set(id, "(root)");
            segmentsByNode.set(id, ["(root)"]);
        } else {
            const parts = id.split("/");
            segmentsByNode.set(id, parts);
            labels.set(id, parts[parts.length - 1]);
        }
    }

    // Disambiguate collisions by prepending parent segments
    let depth = 1;
    while (depth < 10) {
        const counts = new Map<string, string[]>();
        for (const id of nodeIds) {
            const lbl = labels.get(id)!;
            const list = counts.get(lbl) ?? [];
            list.push(id);
            counts.set(lbl, list);
        }

        let hadCollision = false;
        for (const [, collidingIds] of counts.entries()) {
            if (collidingIds.length <= 1) continue;
            hadCollision = true;
            for (const id of collidingIds) {
                const parts = segmentsByNode.get(id)!;
                const take = Math.min(parts.length, depth + 1);
                labels.set(id, parts.slice(parts.length - take).join("/"));
            }
        }

        if (!hadCollision) break;
        depth++;
    }

    return labels;
}

function buildGraphNodes(
    files: ParsedFile[],
    fanIn: Record<string, number>,
    fanOut: Record<string, number>,
    folderToNode: Map<string, string>,
    expandedFolders: Set<string>
): Array<{ id: string; data: GraphNodeData }> {
    const nodeFiles = new Map<string, ParsedFile[]>();

    for (const file of files) {
        const normalizedRel = normalizePath(file.relativePath);
        const folder = getFolderName(normalizedRel);
        const nodeId = folderToNode.get(folder) || folder;

        if (!nodeFiles.has(nodeId)) {
            nodeFiles.set(nodeId, []);
        }
        nodeFiles.get(nodeId)!.push({
            ...file,
            relativePath: normalizedRel,
        });
    }

    const nodeIds = Array.from(nodeFiles.keys());
    const uniqueLabels = computeUniqueLabels(nodeIds);
    const nodes: Array<{ id: string; data: GraphNodeData }> = [];

    for (const [nodeId, fileList] of nodeFiles.entries()) {
        const isExpanded = expandedFolders.has(nodeId);
        const color = getFolderColor(nodeId);
        const label = uniqueLabels.get(nodeId) ?? nodeId;

        const fileRows = fileList.map((f) => ({
            path: f.relativePath,
            fanIn: fanIn[f.relativePath] ?? 0,
            fanOut: fanOut[f.relativePath] ?? 0,
        }));

        const totalFanIn = fileRows.reduce((sum, f) => sum + f.fanIn, 0);
        const totalFanOut = fileRows.reduce((sum, f) => sum + f.fanOut, 0);
        const width = isExpanded && fileList.length > 0
            ? 320
            : Math.max(150, label.length * 8 + 110);

        nodes.push({
            id: nodeId,
            data: {
                id: nodeId,
                label,
                folder: nodeId,
                color,
                width,
                fileCount: fileList.length,
                fanIn: totalFanIn,
                fanOut: totalFanOut,
                files: isExpanded ? fileRows : undefined,
                expanded: isExpanded,
            },
        });
    }

    return nodes;
}

function buildGraphEdges(
    edges: ImportEdge[],
    folderToNode: Map<string, string>,
    expandedFolders: Set<string>,
    nodes: Array<{ id: string; data: GraphNodeData }>
): GraphEdgeData[] {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const edgeSet = new Set<string>();
    const result: GraphEdgeData[] = [];

    for (const edge of edges) {
        if (!edge.resolved || !edge.to) continue;

        const normalizedFrom = normalizePath(edge.from);
        const normalizedTo = normalizePath(edge.to);

        const fromFolder = getFolderName(normalizedFrom);
        const toFolder = getFolderName(normalizedTo);

        const fromNode = folderToNode.get(fromFolder) || fromFolder;
        const toNode = folderToNode.get(toFolder) || toFolder;

        if (fromNode === toNode) continue; // Internal edge within same folded panel
        if (!nodeMap.has(fromNode) || !nodeMap.has(toNode)) continue;

        const fromExpanded = expandedFolders.has(fromNode);
        const toExpanded = expandedFolders.has(toNode);
        const fromNodeData = nodeMap.get(fromNode);
        const toNodeData = nodeMap.get(toNode);

        let sourceHandle: string | undefined;
        let targetHandle: string | undefined;

        if (fromExpanded && fromNodeData?.data.files) {
            const file = fromNodeData.data.files.find((f) => f.path === normalizedFrom);
            if (file) {
                sourceHandle = `${fromNode}::${normalizedFrom}`;
            }
        }

        if (toExpanded && toNodeData?.data.files) {
            const file = toNodeData.data.files.find((f) => f.path === normalizedTo);
            if (file) {
                targetHandle = `${toNode}::${normalizedTo}`;
            }
        }

        const edgeKey = `${fromNode}:${sourceHandle ?? ""}=>${toNode}:${targetHandle ?? ""}`;
        if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            result.push({
                from: fromNode,
                to: toNode,
                sourceHandle,
                targetHandle,
            });
        }
    }

    return result;
}

function applyDagreLayout(
    nodes: Array<{ id: string; data: GraphNodeData }>,
    edges: GraphEdgeData[]
): { nodes: Node[]; edges: Edge[] } {
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: "LR", nodesep: 50, ranksep: 90, edgesep: 20 });
    g.setDefaultEdgeLabel(() => ({}));

    for (const node of nodes) {
        const data = node.data;
        const width = data.width;
        let height: number;

        if (data.expanded && data.files) {
            height = Math.min(400, 52 + Math.min(data.files.length, 50) * 26);
        } else {
            height = Math.min(120, 36 + data.fanIn * 6);
        }

        g.setNode(node.id, { width, height });
    }

    for (const edge of edges) {
        if (g.hasNode(edge.from) && g.hasNode(edge.to)) {
            g.setEdge(edge.from, edge.to);
        }
    }

    dagre.layout(g);

    const rfNodes: Node[] = nodes.map((node) => {
        const dagreNode = g.node(node.id);
        return {
            id: node.id,
            type: "custom",
            position: {
                x: dagreNode.x - dagreNode.width / 2,
                y: dagreNode.y - dagreNode.height / 2,
            },
            data: node.data,
            draggable: false,
            selectable: false,
        };
    });

    const rfEdges: Edge[] = edges.map((edge, i) => ({
        id: `edge-${i}`,
        source: edge.from,
        target: edge.to,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: "smoothstep" as const,
        style: { stroke: "#888", strokeWidth: 1.5 },
        markerEnd: "arrowclosed",
    }));

    return { nodes: rfNodes, edges: rfEdges };
}

export function useGraphLayout(graphData: GraphData, _expandedFolders: Set<string> = new Set()) {
    void _expandedFolders;
    return useMemo(() => {
        return applyDagreLayout(graphData.nodes, graphData.edges);
    }, [graphData.nodes, graphData.edges]);
}

export function useParseResult(parseResult: ParseResult, expandedFolders: Set<string> = new Set()): GraphData {
    return useMemo(() => {
        const folderMap = buildFolderTree(parseResult.files);
        const folderToNode = computeFolding(folderMap);
        const nodes = buildGraphNodes(
            parseResult.files,
            parseResult.fanIn,
            parseResult.fanOut,
            folderToNode,
            expandedFolders
        );
        const edges = buildGraphEdges(
            parseResult.edges,
            folderToNode,
            expandedFolders,
            nodes
        );

        return { nodes, edges };
    }, [parseResult, expandedFolders]);
}
