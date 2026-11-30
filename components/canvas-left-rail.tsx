"use client";

import { useMemo } from "react";
import type { GraphData } from "@/lib/graph-layout";

interface Category {
    folder: string;
    fileCount: number;
    color: string;
    expanded: boolean;
    isFocused: boolean;
    isDimmed: boolean;
    matchCount: number;
}

interface CanvasLeftRailProps {
    graphData: GraphData;
    expandedFolders: Set<string>;
    onToggleFolder: (folder: string) => void;
    focusSet: Set<string>;
    selectedNodeId: string | null;
    activeCategory: string | null;
    onCategoryClick: (folder: string | null) => void;
}

export function CanvasLeftRail({
    graphData,
    expandedFolders,
    onToggleFolder,
    focusSet,
    selectedNodeId,
    activeCategory,
    onCategoryClick,
}: CanvasLeftRailProps) {
    const categories = useMemo((): Category[] => {
        const folderMap = new Map<string, { count: number; color: string }>();

        for (const node of graphData.nodes) {
            const folder = node.data.folder || "root";
            const fileCount = node.data.fileCount ?? 1;
            const existing = folderMap.get(folder);
            if (existing) {
                existing.count += fileCount;
            } else {
                folderMap.set(folder, {
                    count: fileCount,
                    color: node.data.color || "#888"
                });
            }
        }

        return Array.from(folderMap.entries())
            .map(([folder, { count, color }]) => {
                const isFocused = focusSet.has(folder);
                const isDimmed = selectedNodeId !== null && !isFocused;
                // Count how many files in this category match the active filter
                let matchCount = 0;
                if (activeCategory) {
                    const activeCategoryNode = graphData.nodes.find(n => n.data.folder === activeCategory);
                    if (activeCategoryNode) {
                        // This is a simplification - in reality we'd match files
                        matchCount = folder === activeCategory ? count : 0;
                    }
                } else {
                    matchCount = count;
                }
                return {
                    folder,
                    fileCount: count,
                    color,
                    expanded: expandedFolders.has(folder),
                    isFocused,
                    isDimmed: activeCategory !== null && folder !== activeCategory,
                    matchCount,
                };
            })
            .sort((a, b) => b.fileCount - a.fileCount);
    }, [graphData.nodes, expandedFolders, focusSet, selectedNodeId, activeCategory]);

    if (categories.length === 0) {
        return (
            <div className="w-48 flex-shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-3 overflow-y-auto">
                <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                    No categories
                </p>
            </div>
        );
    }

    const dimmedStyle = (isDimmed: boolean) => ({
        opacity: isDimmed ? 0.35 : 1,
        filter: isDimmed ? "grayscale(0.8)" : "none",
        transition: "opacity 150ms ease, filter 150ms ease",
    });

    const activeStyle = (folder: string) => activeCategory === folder
        ? { borderLeft: "2px solid var(--accent-blue)", marginLeft: "-2px" }
        : {};

    return (
        <div className="w-48 flex-shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-3 overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider font-mono">
                    Categories
                </h3>
                {activeCategory && (
                    <button
                        onClick={() => onCategoryClick(null)}
                        className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 px-1.5 py-0.5 border border-zinc-200 dark:border-zinc-800 rounded"
                    >
                        Clear
                    </button>
                )}
            </div>
            <div className="space-y-2">
                {categories.map((cat) => (
                    <div key={cat.folder} className="group" style={dimmedStyle(cat.isDimmed)}>
                        <button
                            onClick={() => onCategoryClick(activeCategory === cat.folder ? null : cat.folder)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left transition-colors ${
                                activeCategory === cat.folder
                                    ? "bg-zinc-200 dark:bg-zinc-800"
                                    : "hover:bg-zinc-200 dark:hover:bg-zinc-800"
                            }`}
                            style={activeStyle(cat.folder)}
                            aria-expanded={cat.expanded}
                            aria-pressed={activeCategory === cat.folder}
                        >
                            <span
                                className="w-3 h-3 rounded flex-shrink-0"
                                style={{ backgroundColor: cat.color }}
                            />
                            <span className="text-sm font-mono text-zinc-900 dark:text-zinc-100 truncate flex-1">
                                {cat.folder === "root" ? "(root)" : cat.folder}
                            </span>
                            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                                {cat.matchCount}/{cat.fileCount}
                            </span>
                        </button>
                        {cat.expanded && (
                            <div className="ml-6 mt-1 space-y-1 border-l border-zinc-300 dark:border-zinc-700 pl-2" style={dimmedStyle(cat.isDimmed)}>
                                {graphData.nodes
                                    .filter(n => n.data.folder === cat.folder)
                                    .slice(0, 10)
                                    .map((node) => (
                                        <div key={node.id} className="text-xs text-zinc-600 dark:text-zinc-300 font-mono truncate">
                                            {node.data.label}
                                        </div>
                                    ))}
                                {graphData.nodes.filter(n => n.data.folder === cat.folder).length > 10 && (
                                    <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                                        +{graphData.nodes.filter(n => n.data.folder === cat.folder).length - 10} more
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}