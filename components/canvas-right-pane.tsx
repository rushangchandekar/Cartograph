"use client";

import { useMemo, useState } from "react";
import type { GraphData } from "@/lib/graph-layout";
import type { Node, Edge } from "reactflow";
import type { ParseResult } from "@/lib/parse-result";

interface CanvasRightPaneProps {
    selectedNodeId: string | null;
    selectedFilePath?: string | null;
    graphData: GraphData;
    layout: { nodes: Node[]; edges: Edge[] };
    parseResult: ParseResult;
    onSelectFile: (nodeId: string, filePath: string) => void;
    onSelectNode: (nodeId: string) => void;
    hoveredKey: string | null;
    onHoverKey: (key: string | null) => void;
}

type Tab = "structure" | "explanation";

export function CanvasRightPane({
    selectedNodeId,
    selectedFilePath,
    graphData,
    layout,
    parseResult,
    onSelectFile,
    onSelectNode,
    hoveredKey,
    onHoverKey,
}: CanvasRightPaneProps) {
    const [tab, setTab] = useState<Tab>("structure");

    const selectedNode = useMemo(() => {
        if (!selectedNodeId) return null;
        return layout.nodes.find(n => n.id === selectedNodeId) || null;
    }, [selectedNodeId, layout.nodes]);

    const isFile = Boolean(selectedFilePath);
    const selectedFileMeta = useMemo(() => {
        if (!isFile || !selectedNode) return null;
        const data = selectedNode.data as { files?: Array<{ path: string; fanIn: number; fanOut: number }> };
        return data.files?.find(f => f.path === selectedFilePath) || null;
    }, [isFile, selectedNode, selectedFilePath]);

    const connectedEdges = useMemo(() => {
        if (!selectedNode) return { incoming: [] as Edge[], outgoing: [] as Edge[] };
        const handle = selectedFilePath ? `${selectedNode.id}::${selectedFilePath}` : null;
        return {
            incoming: layout.edges.filter(e => e.target === selectedNode.id && (!handle || e.targetHandle === handle)),
            outgoing: layout.edges.filter(e => e.source === selectedNode.id && (!handle || e.sourceHandle === handle)),
        };
    }, [selectedNode, layout.edges, selectedFilePath]);

    const repoSummary = useMemo(() => {
        const files = parseResult.files;
        const totalFiles = files.length;
        const totalImports = parseResult.edges.length;
        const routes = files.filter(f => /\/(page|route)\.(tsx?|jsx?)$/.test(f.relativePath)).length;
        const framework = detectFramework(files);
        const byFanIn = [...files].sort((a, b) => (parseResult.fanIn[b.relativePath] ?? 0) - (parseResult.fanIn[a.relativePath] ?? 0));
        const mostDepended = byFanIn.filter(f => (parseResult.fanIn[f.relativePath] ?? 0) > 0).slice(0, 8);
        const noImports = files.filter(f => (parseResult.fanIn[f.relativePath] ?? 0) === 0).slice(0, 12);
        const unidentified = files.filter(f => !f.parsed || f.skipReason).length;
        return { totalFiles, totalImports, routes, framework, mostDepended, noImports, unidentified };
    }, [parseResult]);

    const tabButton = (t: Tab, label: string) => (
        <button
            onClick={() => setTab(t)}
            className={`text-xs font-mono px-2 py-1 border-b-2 ${tab === t ? "border-blue-500 text-zinc-900 dark:text-zinc-100" : "border-transparent text-zinc-500 dark:text-zinc-400"}`}
        >
            {label}
        </button>
    );

    const renderPath = (path: string, onClick?: () => void) => (
        <button
            onClick={onClick}
            onMouseEnter={() => onHoverKey(path)}
            onMouseLeave={() => onHoverKey(null)}
            className={`block text-xs font-mono truncate text-left w-full ${hoveredKey === path ? "text-blue-500" : "text-zinc-600 dark:text-zinc-300"} hover:text-blue-500`}
        >
            {path}
        </button>
    );

    return (
        <div className="w-72 flex-shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-4 overflow-y-auto">
            <div className="flex gap-2 mb-3 border-b border-zinc-200 dark:border-zinc-800">
                {tabButton("structure", "Structure")}
                {tabButton("explanation", "Explanation")}
            </div>

            {tab === "explanation" ? (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">No explanation yet.</p>
            ) : !selectedNode ? (
                <div className="space-y-4">
                    <div>
                        <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                            Repository
                        </h3>
                        <p className="text-sm font-mono text-zinc-900 dark:text-zinc-100 truncate">{parseResult.rootPath.split("/").pop()}</p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-1">Framework: {repoSummary.framework}</p>
                    </div>
                    <dl className="space-y-1 text-xs font-mono">
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Files</dt><dd>{repoSummary.totalFiles}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Imports</dt><dd>{repoSummary.totalImports}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Routes</dt><dd>{repoSummary.routes}</dd></div>
                        <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Unidentified</dt><dd>{repoSummary.unidentified}</dd></div>
                    </dl>
                    <div>
                        <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">Most depended on</h4>
                        <ul className="space-y-1">
                            {repoSummary.mostDepended.map(f => (
                                <li key={f.relativePath}>
                                    {renderPath(f.relativePath, () => {
                                        const node = layout.nodes.find(n => (n.data as { files?: Array<{ path: string }> }).files?.some(x => x.path === f.relativePath));
                                        if (node) onSelectFile(node.id, f.relativePath);
                                    })}
                                    <span className="text-xs text-zinc-400 font-mono"> ({parseResult.fanIn[f.relativePath] ?? 0})</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div>
                        <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">Start reading here</h4>
                        <ul className="space-y-1">
                            {repoSummary.noImports.map(f => (
                                <li key={f.relativePath}>
                                    {renderPath(f.relativePath, () => {
                                        const node = layout.nodes.find(n => (n.data as { files?: Array<{ path: string }> }).files?.some(x => x.path === f.relativePath));
                                        if (node) onSelectFile(node.id, f.relativePath);
                                    })}
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            ) : (
                <div className="space-y-4">
                    <div>
                        <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                            {isFile ? "File" : "Folder"}
                        </h3>
                        <span className="text-sm font-mono text-zinc-900 dark:text-zinc-100 break-all">
                            {isFile ? selectedFilePath : (selectedNode.data as { folder?: string }).folder}
                        </span>
                    </div>

                    {isFile && selectedFileMeta ? (
                        <dl className="space-y-1 text-xs font-mono">
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Kind</dt><dd>{selectedFilePath!.split(".").pop()}</dd></div>
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Lines</dt><dd>{parseResult.files.find(f => f.relativePath === selectedFilePath)?.totalLines ?? 0}</dd></div>
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Depends on</dt><dd>{connectedEdges.outgoing.length}</dd></div>
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Depended on by</dt><dd>{connectedEdges.incoming.length}</dd></div>
                        </dl>
                    ) : (
                        <dl className="space-y-1 text-xs font-mono">
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Files</dt><dd>{(selectedNode.data as { fileCount?: number }).fileCount ?? 1}</dd></div>
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Fan-in</dt><dd>{(selectedNode.data as { fanIn?: number }).fanIn ?? 0}</dd></div>
                            <div className="flex justify-between"><dt className="text-zinc-500 dark:text-zinc-400">Fan-out</dt><dd>{(selectedNode.data as { fanOut?: number }).fanOut ?? 0}</dd></div>
                        </dl>
                    )}

                    {!isFile && (
                        <div>
                            <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">File kinds</h4>
                            <ul className="space-y-1 text-xs font-mono">
                                {Object.entries(groupByExt(parseResult.files.filter(f => f.folder === (selectedNode.data as { folder?: string }).folder))).map(([ext, n]) => (
                                    <li key={ext} className="flex justify-between"><span>{ext || "(none)"}</span><span>{n}</span></li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {connectedEdges.outgoing.length > 0 && (
                        <div>
                            <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                                Depends on ({connectedEdges.outgoing.length})
                            </h4>
                            <ul className="space-y-1 max-h-40 overflow-y-auto">
                                {connectedEdges.outgoing.map(e => (
                                    <li key={e.id}>{renderPath(e.target, () => {
                                        const node = layout.nodes.find(n => n.id === e.target);
                                        if (node) onSelectNode(node.id);
                                    })}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {connectedEdges.incoming.length > 0 && (
                        <div>
                            <h4 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-2 font-mono">
                                Depended on by ({connectedEdges.incoming.length})
                            </h4>
                            <ul className="space-y-1 max-h-40 overflow-y-auto">
                                {connectedEdges.incoming.map(e => (
                                    <li key={e.id}>{renderPath(e.source, () => {
                                        const node = layout.nodes.find(n => n.id === e.source);
                                        if (node) onSelectNode(node.id);
                                    })}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function detectFramework(files: ParseResult["files"]): string {
    const paths = files.map(f => f.relativePath);
    if (paths.some(p => p.startsWith("app/"))) return "Next.js (App Router)";
    if (paths.some(p => p.startsWith("pages/"))) return "Next.js (Pages Router)";
    if (paths.some(p => p.includes("src/main."))) return "Vite/SPA";
    return "Unknown";
}

function groupByExt(files: ParseResult["files"]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const f of files) {
        out[f.ext || "(none)"] = (out[f.ext || "(none)"] ?? 0) + 1;
    }
    return out;
}