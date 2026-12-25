"use client";

import { useMemo } from "react";
import { filesInTopFolder, getFolderColor, topLevelFolder } from "@/lib/graph-layout";
import type { ParseResult } from "@/lib/parse-result";

interface CanvasLeftRailProps {
    parseResult: ParseResult;
    activeCategory: string | null;
    onCategoryClick: (folder: string | null) => void;
}

export function CanvasLeftRail({
    parseResult,
    activeCategory,
    onCategoryClick,
}: CanvasLeftRailProps) {
    const categories = useMemo(() => {
        const counts = new Map<string, number>();
        for (const file of parseResult.files) {
            const folder = topLevelFolder(file.relativePath);
            counts.set(folder, (counts.get(folder) ?? 0) + 1);
        }
        return Array.from(counts.entries())
            .map(([folder, fileCount]) => ({ folder, fileCount, color: getFolderColor(folder) }))
            .sort((a, b) => b.fileCount - a.fileCount);
    }, [parseResult.files]);

    const openFiles = useMemo(
        () => (activeCategory ? filesInTopFolder(parseResult.files, activeCategory) : []),
        [parseResult.files, activeCategory]
    );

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
                {categories.map((cat) => {
                    const isActive = activeCategory === cat.folder;
                    return (
                        <div
                            key={cat.folder}
                            className="group"
                            style={dimmedStyle(activeCategory !== null && !isActive)}
                        >
                            <button
                                onClick={() => onCategoryClick(isActive ? null : cat.folder)}
                                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left transition-colors ${
                                    isActive
                                        ? "bg-zinc-200 dark:bg-zinc-800"
                                        : "hover:bg-zinc-200 dark:hover:bg-zinc-800"
                                }`}
                                style={isActive
                                    ? { borderLeft: "2px solid var(--accent-blue)", marginLeft: "-2px" }
                                    : {}}
                                aria-pressed={isActive}
                            >
                                <span
                                    className="w-3 h-3 rounded flex-shrink-0"
                                    style={{ backgroundColor: cat.color }}
                                />
                                <span className="text-sm font-mono text-zinc-900 dark:text-zinc-100 truncate flex-1">
                                    {cat.folder === "root" ? "(root)" : cat.folder}
                                </span>
                                <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                                    {cat.fileCount}
                                </span>
                            </button>
                            {isActive && (
                                <div className="ml-6 mt-1 space-y-1 border-l border-zinc-300 dark:border-zinc-700 pl-2">
                                    {openFiles.slice(0, 10).map((path) => (
                                        <div key={path} className="text-xs text-zinc-600 dark:text-zinc-300 font-mono truncate">
                                            {path}
                                        </div>
                                    ))}
                                    {openFiles.length > 10 && (
                                        <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                                            +{openFiles.length - 10} more
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
