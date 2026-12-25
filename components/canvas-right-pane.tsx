"use client";

import { useMemo, useState } from "react";
import { filesInNode, MAX_VISIBLE_ROWS, nodeForFile, type GraphData } from "@/lib/graph-layout";
import type { ParseResult } from "@/lib/parse-result";
import {
    computeBlastRadius,
    computeDependencyChain,
    computeInsights,
    fileNeighbours,
    type Insight,
} from "@/lib/graph-math";

interface CanvasRightPaneProps {
    selectedNodeId: string | null;
    selectedFilePath?: string | null;
    graphData: GraphData;
    parseResult: ParseResult;
    onSelectFile: (nodeId: string, filePath: string) => void;
    hoveredKey: string | null;
    onHoverKey: (key: string | null) => void;
}

type Tab = "structure" | "explanation" | "insights";

/** Insights lead with where reading starts; the verdict-shaped ones go underneath. */
const INSIGHT_ORDER = ["unused", "high-fan-in", "oversized", "cycles"];

export function CanvasRightPane({
    selectedNodeId,
    selectedFilePath,
    graphData,
    parseResult,
    onSelectFile,
    hoveredKey,
    onHoverKey,
}: CanvasRightPaneProps) {
    const [tab, setTab] = useState<Tab>("structure");
    const [insightsOpen, setInsightsOpen] = useState(false);
    const [blastRadius, setBlastRadius] = useState(false);
    const [dependencyChain, setDependencyChain] = useState(false);

    const selectedNode = useMemo(() => {
        if (!selectedNodeId) return null;
        return graphData.nodes.find(n => n.id === selectedNodeId) || null;
    }, [selectedNodeId, graphData.nodes]);

    const isFile = Boolean(selectedFilePath);

    /**
     * The file's real neighbours, from the parsed edge list. Not from the drawn
     * edges: the layout drops any edge whose end is not a drawn row, so a number
     * built there is smaller than the file's real number.
     */
    const neighbours = useMemo(() => {
        if (!isFile) return { imports: [], importers: [] };
        return fileNeighbours(parseResult.edges, selectedFilePath!);
    }, [isFile, selectedFilePath, parseResult.edges]);

    const selectedFileMeta = useMemo(() => {
        if (!isFile) return null;
        return parseResult.files.find(f => f.relativePath === selectedFilePath) || null;
    }, [isFile, selectedFilePath, parseResult.files]);

    /** Panel view: the files drawn inside this panel, folded children included. */
    const panelFiles = useMemo(() => {
        if (isFile || !selectedNode) return [];
        return filesInNode(parseResult.files, graphData.folderToNode, selectedNode.id);
    }, [isFile, selectedNode, parseResult.files, graphData.folderToNode]);

    /** Panel view: distinct files outside the panel that it imports, and imports it. */
    const panelNeighbours = useMemo(() => {
        if (isFile || !selectedNode) return { imports: [] as string[], importers: [] as string[] };
        const inside = new Set(panelFiles);
        const imports = new Set<string>();
        const importers = new Set<string>();
        for (const e of parseResult.edges) {
            if (!e.resolved || !e.to) continue;
            const from = nodeForFile(graphData.folderToNode, e.from);
            const to = nodeForFile(graphData.folderToNode, e.to);
            if (from === selectedNode.id && to !== selectedNode.id) imports.add(e.to);
            if (to === selectedNode.id && from !== selectedNode.id) importers.add(e.from);
        }
        return {
            imports: Array.from(imports).filter(p => !inside.has(p)).sort(),
            importers: Array.from(importers).filter(p => !inside.has(p)).sort(),
        };
    }, [isFile, selectedNode, panelFiles, parseResult.edges, graphData.folderToNode]);

    const insights = useMemo(() => {
        const found = computeInsights(parseResult.files, parseResult.edges, parseResult.fanIn);
        return [...found].sort(
            (a, b) => INSIGHT_ORDER.indexOf(a.kind) - INSIGHT_ORDER.indexOf(b.kind)
        );
    }, [parseResult.files, parseResult.edges, parseResult.fanIn]);

    const repoSummary = useMemo(() => {
        const files = parseResult.files;
        const totalImports = parseResult.edges.length;
        const byFanIn = [...files].sort((a, b) => (parseResult.fanIn[b.relativePath] ?? 0) - (parseResult.fanIn[a.relativePath] ?? 0));
        const mostDepended = byFanIn.filter(f => (parseResult.fanIn[f.relativePath] ?? 0) > 0).slice(0, 8);
        const noImports = files.filter(f => (parseResult.fanIn[f.relativePath] ?? 0) === 0).slice(0, 12);
        return { totalFiles: files.length, totalImports, mostDepended, noImports };
    }, [parseResult]);

    const tabButton = (t: Tab, label: string) => (
        <button
            onClick={() => setTab(t)}
            className={`text-xs font-mono px-2 py-1 border-b-2 ${tab === t ? "border-blue-500 text-zinc-900 dark:text-zinc-100" : "border-transparent text-zinc-500 dark:text-zinc-400"}`}
        >
            {label}
        </button>
    );

    const selectPath = (path: string) =>
        onSelectFile(nodeForFile(graphData.folderToNode, path), path);

    const renderPath = (path: string) => (
        <button
            onClick={() => selectPath(path)}
            onMouseEnter={() => onHoverKey(path)}
            onMouseLeave={() => onHoverKey(null)}
            className={`block text-xs font-mono truncate text-left w-full ${hoveredKey === path ? "text-blue-500" : "text-zinc-600 dark:text-zinc-300"} hover:text-blue-500`}
        >
            {path}
        </button>
    );

    const renderFileList = (files: string[], label: string) => (
        <div>
            <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                {label} ({files.length})
            </h4>
            <ul className="space-y-1 max-h-48 overflow-y-auto">
                {files.map(f => <li key={f}>{renderPath(f)}</li>)}
            </ul>
        </div>
    );

    const renderInsight = (insight: Insight) => (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded p-3 mb-3">
            <div className="flex items-baseline justify-between gap-2 mb-1">
                <h5 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
                    {insight.title}
                </h5>
                <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    {insight.files.length}
                </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{insight.description}</p>
            <ul className="space-y-1 text-xs font-mono max-h-32 overflow-y-auto mt-2">
                {insight.files.map(f => <li key={f}>{renderPath(f)}</li>)}
            </ul>
        </div>
    );

    const depthButton = (
        open: boolean,
        setOpen: (v: boolean) => void,
        title: string
    ) => (
        <button
            onClick={() => setOpen(!open)}
            className="w-full text-left text-xs font-mono px-2 py-1 border border-zinc-200 dark:border-zinc-800 rounded text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
            {title} {open ? "−" : "+"}
        </button>
    );

    return (
        <div className="w-72 flex-shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-4 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex gap-2 mb-3 border-b border-zinc-200 dark:border-zinc-800">
                {tabButton("structure", "Structure")}
                {tabButton("explanation", "Explanation")}
                {tabButton("insights", `Insights (${insights.length})`)}
            </div>

            {tab === "explanation" ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">No explanation yet.</p>
            ) : tab === "insights" ? (
                <div className="space-y-2">
                    <div className="flex items-center justify-between mb-3">
                        <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider font-mono">
                            Insights
                        </h3>
                        <button
                            onClick={() => setInsightsOpen(!insightsOpen)}
                            className="text-xs font-mono text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                        >
                            {insightsOpen ? "Collapse" : "Expand"} all
                        </button>
                    </div>
                    {insights.length === 0 ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">Nothing to report.</p>
                    ) : insightsOpen ? (
                        <div className="space-y-2">
                            {insights.map(insight => (
                                <div key={insight.kind}>{renderInsight(insight)}</div>
                            ))}
                        </div>
                    ) : (
                        <ul className="space-y-1">
                            {insights.map(insight => (
                                <li key={insight.kind}>
                                    <button
                                        onClick={() => setInsightsOpen(true)}
                                        className="flex justify-between w-full text-xs font-mono text-zinc-600 dark:text-zinc-300 hover:text-blue-500"
                                    >
                                        <span>{insight.title}</span>
                                        <span>{insight.files.length}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            ) : !selectedNode ? (
                <div className="space-y-4">
                    <div>
                        <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                            Repository
                        </h3>
                        <p className="text-sm font-mono text-zinc-900 dark:text-zinc-100 truncate">
                            {repoName(parseResult.rootPath)}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-1">Framework: not detected</p>
                    </div>
                    <dl className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Files parsed</dt><dd>{repoSummary.totalFiles}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Imports</dt><dd>{repoSummary.totalImports}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Unidentified</dt><dd>{unidentified(parseResult)}</dd></div>
                    </dl>
                    <div>
                        <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">Most depended on</h4>
                        <ul className="space-y-1">
                            {repoSummary.mostDepended.map(f => (
                                <li key={f.relativePath} className="flex justify-between gap-2">
                                    <span className="min-w-0 flex-1">{renderPath(f.relativePath)}</span>
                                    <span className="text-xs text-zinc-400 font-mono flex-shrink-0">
                                        {parseResult.fanIn[f.relativePath] ?? 0}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div>
                        <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">Start reading here</h4>
                        <ul className="space-y-1">
                            {repoSummary.noImports.map(f => (
                                <li key={f.relativePath}>{renderPath(f.relativePath)}</li>
                            ))}
                        </ul>
                    </div>
                </div>
            ) : isFile ? (
                <div className="space-y-4">
                    <div>
                        <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">File</h3>
                        <span className="text-sm font-mono text-zinc-900 dark:text-zinc-100 break-all">{selectedFilePath}</span>
                    </div>

                    <dl className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Kind</dt><dd>{selectedFileMeta?.ext || "unknown"}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Lines</dt><dd>{selectedFileMeta?.totalLines ?? 0}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Depends on</dt><dd>{neighbours.imports.length}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Depended on by</dt><dd>{neighbours.importers.length}</dd></div>
                    </dl>

                    {renderFileList(neighbours.imports, "Depends on")}
                    {renderFileList(neighbours.importers, "Depended on by")}

                    <div>
                        {depthButton(blastRadius, setBlastRadius, "Blast radius")}
                        {blastRadius && (
                            <div className="mt-2">
                                {renderFileList(
                                    computeBlastRadius(selectedFilePath!, parseResult.edges, 2).files,
                                    "Breaks if changed (2 levels)"
                                )}
                            </div>
                        )}
                    </div>
                    <div>
                        {depthButton(dependencyChain, setDependencyChain, "Dependency chain")}
                        {dependencyChain && (
                            <div className="mt-2">
                                {renderFileList(
                                    computeDependencyChain(selectedFilePath!, parseResult.edges, 2).files,
                                    "Needed to build (2 levels)"
                                )}
                            </div>
                        )}
                    </div>
                </div>
            ) : (
                <div className="space-y-4">
                    <div>
                        <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">Folder</h3>
                        <span className="text-sm font-mono text-zinc-900 dark:text-zinc-100 break-all">{selectedNode.data.folder}</span>
                    </div>

                    <dl className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Files</dt><dd>{panelFiles.length}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">File kinds</dt><dd>{groupCount(panelFiles)}</dd></div>
                    </dl>

                    {renderFileList(panelNeighbours.imports, "Imports from outside")}
                    {renderFileList(panelNeighbours.importers, "Imported by outside")}

                    <div>
                        <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                            Inside this folder ({panelFiles.length})
                        </h4>
                        <ul className="space-y-1 max-h-48 overflow-y-auto">
                            {panelFiles.slice(0, MAX_VISIBLE_ROWS).map(f => <li key={f}>{renderPath(f)}</li>)}
                        </ul>
                        {panelFiles.length > MAX_VISIBLE_ROWS && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-1">
                                +{panelFiles.length - MAX_VISIBLE_ROWS} more, counted not listed
                            </p>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

/** Absolute local paths and GitHub URLs both end in the thing worth naming. */
function repoName(source: string): string {
    const parts = source.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
    return parts.slice(-2).join("/");
}

/**
 * Files the parser saw but could not read. They never reach ParseResult.files,
 * so the only honest source is the coverage counts.
 */
function unidentified(parseResult: ParseResult): number | string {
    const { totalFiles, skippedFiles } = parseResult.coverage;
    if (typeof totalFiles === "number") return totalFiles - parseResult.files.length;
    if (typeof skippedFiles === "number") return skippedFiles;
    return "unknown";
}

function groupCount(paths: string[]): string {
    const counts: Record<string, number> = {};
    for (const p of paths) {
        const ext = p.includes(".") ? p.slice(p.lastIndexOf(".")) : "(none)";
        counts[ext] = (counts[ext] ?? 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([e, n]) => `${e} ${n}`).join("  ");
}
