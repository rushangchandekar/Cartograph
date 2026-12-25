"use client";

import { useMemo } from "react";
import { Handle, Position, type NodeProps } from "reactflow";
import { collapsedHeight, panelHeight, visibleRows, type GraphNodeData } from "@/lib/graph-layout";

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
        matchedCount,
        selectedFilePath,
        hoveredPath,
        onSelectFile,
        onToggleFolder,
        onHoverFile,
    } = data;

    const handleStyle = useMemo(() => ({
        width: 7,
        height: 7,
        backgroundColor: color,
        border: "none",
        borderRadius: "50%",
    }), [color]);

    // A category is on: the panel says how much of it it holds, folded files
    // included. Off, it says how many files it holds at all.
    const countText = matchedCount === undefined
        ? `${fileCount}`
        : `${matchedCount}/${fileCount}`;

    if (!expanded || !files || files.length === 0) {
        const nodeHeight = collapsedHeight(fanIn);
        // No row to light here, so the panel itself takes the highlight.
        const hovered = hoveredPath !== null;

        return (
            <div
                className={`relative rounded border flex items-center justify-between gap-2 px-3 font-mono text-xs cursor-pointer ${
                    dimmed ? "opacity-20" : "opacity-100"
                }`}
                style={{
                    width,
                    backgroundColor: hovered ? "#3b82f618" : color + "18",
                    borderColor: hovered ? "#3b82f6" : color,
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
                    <span>{countText}</span>
                    <span>↑{fanIn}</span>
                    <span>↓{fanOut}</span>
                </div>
                <Handle type="source" position={Position.Right} style={handleStyle} />
            </div>
        );
    }

    const panelRows = visibleRows(data);
    const hiddenFiles = (files?.length ?? 0) - panelRows.length;
    const height = panelHeight(files?.length ?? 0);

    return (
        <div
            className={`relative ${dimmed ? "opacity-20" : "opacity-100"}`}
            style={{
                width: 320,
                minHeight: height,
                maxHeight: height,
            }}
        >
            <div
                className="rounded border overflow-hidden bg-white dark:bg-zinc-950"
                style={{
                    borderColor: color,
                    minHeight: height,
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
                        <span>{countText} files</span>
                        <span>↑{fanIn}</span>
                        <span>↓{fanOut}</span>
                    </div>
                </div>

                {/* File rows */}
                <div className="py-1 overflow-y-auto" style={{ maxHeight: height - 36 }}>
                    {panelRows.map((file) => {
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
                                onMouseEnter={() => onHoverFile?.(file.path)}
                                onMouseLeave={() => onHoverFile?.(null)}
                                className={`relative flex items-center justify-between px-3 py-1 text-[11px] font-mono cursor-pointer ${
                                    isSelected
                                        ? "bg-zinc-200 dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 font-medium"
                                        : hoveredPath === file.path
                                          ? "bg-blue-100 dark:bg-blue-950 text-zinc-900 dark:text-zinc-100"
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
                    {hiddenFiles > 0 && (
                        <div
                            className="px-3 py-1 text-[10px] text-zinc-500 dark:text-zinc-400 font-mono text-center border-t"
                            style={{ borderColor: color + "40" }}
                        >
                            +{hiddenFiles} more files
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
