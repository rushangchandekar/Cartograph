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
    /** Files here that are in the rail's active category. Undefined when none is active. */
    matchedCount?: number;
    selectedFilePath?: string | null;
    /** File the pointer is on, on the pane or on a row of another panel. */
    hoveredPath?: string | null;
    onSelectFile?: (filePath: string) => void;
    onToggleFolder?: (folder: string) => void;
    /** Hovering a row lights that path in the pane. */
    onHoverFile?: (filePath: string | null) => void;
}

export interface GraphEdgeData {
    from: string;
    to: string;
    sourceHandle?: string;
    targetHandle?: string;
    /** Both ends live inside one opened panel, so it ranks as one node. */
    internal?: boolean;
}

export interface GraphData {
    nodes: Array<{ id: string; data: GraphNodeData }>;
    edges: GraphEdgeData[];
    /** Real folder -> the panel it is drawn as. Folded folders map to their parent. */
    folderToNode: Map<string, string>;
}

/** The panel a file is drawn in, folded or not. */
export function nodeForFile(folderToNode: Map<string, string>, relativePath: string): string {
    const normalized = normalizePath(relativePath);
    return folderToNode.get(getFolderName(normalized)) || getFolderName(normalized);
}

/**
 * Every real file drawn inside a panel, including the ones a folded panel
 * swallowed. The pane needs these to describe a panel that is not one real folder.
 */
export function filesInNode(
    files: Array<{ relativePath: string }>,
    folderToNode: Map<string, string>,
    nodeId: string
): string[] {
    return files
        .filter((f) => nodeForFile(folderToNode, f.relativePath) === nodeId)
        .map((f) => normalizePath(f.relativePath))
        .sort();
}

/** The rail's category for a file: its first path segment. */
export function topLevelFolder(filePath: string): string {
    const parts = normalizePath(filePath).split("/");
    return parts.length > 1 ? parts[0] : "root";
}

/**
 * Every real file in one rail category. The rail cannot derive its list from the
 * panels: folding hides whole folders, so panel data gives categories like
 * "src/jwt" and no "src" at all.
 */
export function filesInTopFolder(
    files: Array<{ relativePath: string }>,
    topFolder: string
): string[] {
    return files
        .filter((f) => topLevelFolder(f.relativePath) === topFolder)
        .map((f) => normalizePath(f.relativePath))
        .sort();
}

export const MAX_VISIBLE_ROWS = 12;
const ROW_HEIGHT = 26;
const HEADER_HEIGHT = 36;
const FOOTER_HEIGHT = 22;

/** An opened panel shows this many rows and then says how many more there are. */
export function panelHeight(fileCount: number): number {
    const rows = Math.min(fileCount, MAX_VISIBLE_ROWS);
    const overflow = fileCount > MAX_VISIBLE_ROWS ? FOOTER_HEIGHT : 0;
    return HEADER_HEIGHT + rows * ROW_HEIGHT + overflow;
}

/**
 * Height carries how many things depend on the node. A linear factor saturates
 * at a dozen dependents, so every busy node ends up the same height; a square
 * root keeps them distinguishable up to a thousand.
 */
export function collapsedHeight(fanIn: number): number {
    return Math.min(300, 36 + Math.round(Math.sqrt(fanIn) * 24));
}

const CATEGORY_COLORS = [
    "#e41a1c", "#377eb8", "#4daf4a", "#984ea3", "#ff7f00",
    "#eab308", "#a65628", "#f781bf", "#64748b", "#0d9488",
    "#ea580c", "#6366f1", "#db2777", "#65a30d", "#d97706",
];

function normalizePath(p: string): string {
    return p.replace(/\\/g, "/");
}

export function getFolderColor(folder: string): string {
    let hash = 0;
    for (let i = 0; i < folder.length; i++) {
        hash = ((hash << 5) - hash) + folder.charCodeAt(i);
        hash |= 0;
    }
    return CATEGORY_COLORS[Math.abs(hash) % CATEGORY_COLORS.length];
}

/** The deepest panel that file would be drawn in, folded or not. */
export function getFolderName(filePath: string): string {
    const normalized = normalizePath(filePath);
    const parts = normalized.split("/");
    if (parts.length <= 1) return "root";
    return parts.slice(0, -1).join("/");
}

export function buildFolderTree(files: ParsedFile[]): Map<string, Set<string>> {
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

/**
 * One folding at one threshold, computed fresh from the untouched folder tree:
 * every directory is judged on the files it really holds, so no merge at one
 * depth changes what a merge at another depth sees. Deepest-first.
 */
function foldingAt(initialFolderMap: Map<string, Set<string>>, threshold: number): Map<string, string> {
    const nodeFiles = new Map<string, Set<string>>();
    const folderToNode = new Map<string, string>();

    for (const [folder, files] of initialFolderMap.entries()) {
        nodeFiles.set(folder, new Set(files));
        folderToNode.set(folder, folder);
    }

    const depthOf = (folder: string) => (folder === "root" ? 0 : folder.split("/").length);
    let maxDepth = 0;
    for (const folder of nodeFiles.keys()) maxDepth = Math.max(maxDepth, depthOf(folder));

    for (let depth = maxDepth; depth >= 1; depth--) {
        // Top-level directories have nothing above them but the root box. Raising
        // their threshold folds a whole repository into one node, so they only ever
        // merge away when they hold a single file.
        const limit = depth === 1 ? Math.min(threshold, 2) : threshold;

        for (const node of Array.from(nodeFiles.keys())) {
            if (depthOf(node) !== depth) continue;
            const files = nodeFiles.get(node);
            if (!files || files.size >= limit) continue;

            const parent = getParentFolder(node);
            if (!parent) continue;

            const target = nodeFiles.get(parent) ?? new Set<string>();
            nodeFiles.set(parent, target);
            for (const f of files) target.add(f);
            nodeFiles.delete(node);

            for (const [origFolder, mapped] of folderToNode.entries()) {
                if (mapped === node) folderToNode.set(origFolder, parent);
            }
        }
    }

    return folderToNode;
}

/** The lowest threshold that lands under roughly two dozen nodes. */
export function computeFolding(
    initialFolderMap: Map<string, Set<string>>,
    maxNodes: number = 24
): Map<string, string> {
    let narrowest: Map<string, string> | null = null;

    for (let threshold = 2; threshold <= 20; threshold++) {
        const folding = foldingAt(initialFolderMap, threshold);
        if (folding.size <= maxNodes) return folding;
        if (!narrowest || folding.size < narrowest.size) narrowest = folding;
    }

    // shortcut: more than ~20 top-level directories can't be folded under maxNodes,
    // because top-level folders are never merged into root. Show them all.
    return narrowest ?? new Map();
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

export function buildGraphNodes(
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

        // Busiest files first, so the rows that get cut are the least loaded ones.
        const fileRows = fileList
            .map((f) => ({
                path: f.relativePath,
                fanIn: fanIn[f.relativePath] ?? 0,
                fanOut: fanOut[f.relativePath] ?? 0,
            }))
            .sort((a, b) => (b.fanIn + b.fanOut) - (a.fanIn + a.fanOut) || a.path.localeCompare(b.path));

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

/** The rows a panel actually renders. Everything after this is counted, not drawn. */
export function visibleRows(data: GraphNodeData): Array<{ path: string; fanIn: number; fanOut: number }> {
    return data.expanded ? (data.files ?? []).slice(0, MAX_VISIBLE_ROWS) : [];
}

export function buildGraphEdges(
    edges: ImportEdge[],
    folderToNode: Map<string, string>,
    expandedFolders: Set<string>,
    nodes: Array<{ id: string; data: GraphNodeData }>
): GraphEdgeData[] {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const drawnPaths = new Map<string, Set<string>>();
    for (const n of nodes) {
        drawnPaths.set(n.id, new Set(visibleRows(n.data).map((r) => r.path)));
    }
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

        if (!nodeMap.has(fromNode) || !nodeMap.has(toNode)) continue;

        const internal = fromNode === toNode;
        const fromRow = drawnPaths.get(fromNode)?.has(normalizedFrom);
        const toRow = drawnPaths.get(toNode)?.has(normalizedTo);

        // An import between two files that live in the same opened panel has to
        // land on the rows. If either file is past the rows that fit, there is no
        // line to draw — the panel's ↑ and ↓ counts still carry it.
        if (internal && !(fromRow && toRow)) continue;

        const sourceHandle = fromRow ? `${fromNode}::${normalizedFrom}` : undefined;
        const targetHandle = toRow ? `${toNode}::${normalizedTo}` : undefined;

        const edgeKey = `${fromNode}:${sourceHandle ?? ""}=>${toNode}:${targetHandle ?? ""}`;
        if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            result.push({ from: fromNode, to: toNode, sourceHandle, targetHandle, internal });
        }
    }

    return result;
}

export function applyDagreLayout(
    nodes: Array<{ id: string; data: GraphNodeData }>,
    edges: GraphEdgeData[]
): { nodes: Node[]; edges: Edge[] } {
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: "LR", nodesep: 50, ranksep: 90, edgesep: 20 });
    g.setDefaultEdgeLabel(() => ({}));

    for (const node of nodes) {
        const data = node.data;
        const height = data.expanded
            ? panelHeight(data.files?.length ?? 0)
            : collapsedHeight(data.fanIn);
        g.setNode(node.id, { width: data.width, height });
    }

    // Edges inside one opened panel rank nothing: both ends are the same node.
    for (const edge of edges) {
        if (edge.internal) continue;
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

export function useGraphLayout(graphData: GraphData) {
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

        return { nodes, edges, folderToNode };
    }, [parseResult, expandedFolders]);
}
