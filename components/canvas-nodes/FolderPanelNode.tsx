"use client";

import { useMemo } from "react";
import { Handle, Position, type NodeProps } from "reactflow";
import type { GraphNodeData } from "@/lib/graph-layout";

type FolderPanelNodeProps = NodeProps<GraphNodeData>;

export function FolderPanelNode({ data }: FolderPanelNodeProps) {
    const {
        label,
        folder,
        color,
        width,
        fileCount,
        fanIn,
        fanOut,
        files,
        expanded,
        dimmed,
        selectedFilePath,
        onSelectFile,
        onToggleFolder,
    } = data;

    const handleStyle = useMemo(() => ({
        width: 7,
        height: 7,
        backgroundColor: color,
        border: "none",
        borderRadius: "50%",
    }), [color]);

    if (!expanded || !files || files.length === 0) {
        const nodeHeight = Math.min(120, 36 + fanIn * 6);

        return (
            <div
                className={`relative rounded border flex items-center justify-between gap-2 px-3 font-mono text-xs cursor-pointer ${
                    dimmed ? "opacity-20" : "opacity-100"
                }`}
                style={{
                    width,
                    backgroundColor: color + "18",
                    borderColor: color,
                    height: nodeHeight,
                    minHeight: nodeHeight,
                }}
            >
                <Handle type="target" position={Position.Left} style={handleStyle} />
                <div className="flex items-center gap-2 min-w-0 flex-1">
                    <div className="w-2 h-2 rounded-sm flex-shrink-0" style={{ backgroundColor: color }} />
                    <span className="truncate text-zinc-900 dark:text-zinc-100 font-medium">{label}</span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400 font-mono flex-shrink-0">
                    <span>{fileCount}</span>
                    <span>↑{fanIn}</span>
                    <span>↓{fanOut}</span>
                </div>
                <Handle type="source" position={Position.Right} style={handleStyle} />
            </div>
        );
    }

    const visibleFiles = files.slice(0, 50);
    const panelHeight = Math.min(400, 52 + visibleFiles.length * 26);

    return (
        <div
            className={`relative ${dimmed ? "opacity-20" : "opacity-100"}`}
            style={{
                width: 320,
                minHeight: panelHeight,
                maxHeight: panelHeight,
            }}
        >
            <div
                className="rounded border overflow-hidden bg-white dark:bg-zinc-950"
                style={{
                    borderColor: color,
                    minHeight: panelHeight,
                }}
            >
                {/* Header — click closes panel */}
                <div
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleFolder?.(folder);
                    }}
                    className="flex items-center justify-between px-3 py-1.5 cursor-pointer border-b"
                    style={{
                        borderColor: color + "40",
                        backgroundColor: color + "18",
                    }}
                >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                        <div className="w-2 h-2 rounded-sm flex-shrink-0" style={{ backgroundColor: color }} />
                        <span className="truncate text-xs font-mono text-zinc-900 dark:text-zinc-100 font-semibold">
                            {label}
                        </span>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-zinc-500 dark:text-zinc-400 font-mono flex-shrink-0">
                        <span>{fileCount} files</span>
                        <span>↑{fanIn}</span>
                        <span>↓{fanOut}</span>
                    </div>
                </div>

                {/* File rows */}
                <div className="py-1 overflow-y-auto" style={{ maxHeight: panelHeight - 36 }}>
                    {visibleFiles.map((file) => {
                        const rowId = `${folder}::${file.path}`;
                        const isSelected = selectedFilePath === file.path;
                        const fileName = file.path.split("/").pop() || file.path;

                        return (
                            <div
                                key={rowId}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectFile?.(file.path);
                                }}
                                className={`relative flex items-center justify-between px-3 py-1 text-[11px] font-mono cursor-pointer ${
                                    isSelected
                                        ? "bg-zinc-200 dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 font-medium"
                                        : "hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                                }`}
                            >
                                <Handle
                                    type="target"
                                    position={Position.Left}
                                    id={rowId}
                                    style={{ ...handleStyle, width: 5, height: 5 }}
                                />
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
                                    <span className="truncate">{fileName}</span>
                                </div>
                                <div className="flex items-center gap-1.5 text-[9px] text-zinc-500 dark:text-zinc-400 font-mono flex-shrink-0">
                                    {file.fanIn > 0 && <span>↑{file.fanIn}</span>}
                                    {file.fanOut > 0 && <span>↓{file.fanOut}</span>}
                                </div>
                                <Handle
                                    type="source"
                                    position={Position.Right}
                                    id={rowId}
                                    style={{ ...handleStyle, width: 5, height: 5 }}
                                />
                            </div>
                        );
                    })}
                    {files.length > 50 && (
                        <div
                            className="px-3 py-1 text-[10px] text-zinc-500 dark:text-zinc-400 font-mono text-center border-t"
                            style={{ borderColor: color + "40" }}
                        >
                            +{files.length - 50} more files
                        </div>
                    )}
                </div>
            </div>

            {/* Fallback panel-level handles for edges whose file row wasn't matched */}
            <Handle type="target" position={Position.Left} style={handleStyle} />
            <Handle type="source" position={Position.Right} style={handleStyle} />
        </div>
    );
}
