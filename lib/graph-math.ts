"use client";

import type { ImportEdge, ParsedFile } from "@/lib/parse-result";

export interface BlastRadiusResult {
    files: string[];
    depth: number;
    totalFiles: number;
}

export interface DependencyChainResult {
    files: string[];
    depth: number;
    totalFiles: number;
}

export interface Insight {
    kind: "unused" | "cycles" | "high-fan-in" | "oversized";
    title: string;
    description: string;
    files: string[];
}

export interface CycleResult {
    cycles: string[][];
}

/**
 * Build adjacency maps for efficient traversal
 */
function buildAdjacencyMaps(edges: ImportEdge[]): {
    forward: Map<string, Set<string>>;
    reverse: Map<string, Set<string>>;
} {
    const forward = new Map<string, Set<string>>();
    const reverse = new Map<string, Set<string>>();

    for (const edge of edges) {
        if (!edge.resolved || !edge.to) continue;
        if (!forward.has(edge.from)) forward.set(edge.from, new Set());
        if (!reverse.has(edge.to)) reverse.set(edge.to, new Set());
        forward.get(edge.from)!.add(edge.to);
        reverse.get(edge.to)!.add(edge.from);
    }

    return { forward, reverse };
}

/**
 * Iterative BFS to find all reachable nodes within depth limit
 */
function bfsWithinDepth(
    start: string,
    adjacency: Map<string, Set<string>>,
    maxDepth: number
): Map<string, number> {
    const visited = new Map<string, number>();
    const queue: Array<[string, number]> = [[start, 0]];
    visited.set(start, 0);

    while (queue.length > 0) {
        const [current, depth] = queue.shift()!;
        if (depth >= maxDepth) continue;

        const neighbors = adjacency.get(current);
        if (!neighbors) continue;

        for (const neighbor of neighbors) {
            if (!visited.has(neighbor)) {
                visited.set(neighbor, depth + 1);
                queue.push([neighbor, depth + 1]);
            }
        }
    }

    return visited;
}

/**
 * The files one file imports, and the files that import it, straight from the
 * parsed edge list. Pane counts and pane lists must come from here: the layout
 * drops edges whose ends are not drawn rows (folded and collapsed panels), so a
 * number built from drawn edges is not that file's real number.
 */
export function fileNeighbours(
    edges: ImportEdge[],
    filePath: string
): { imports: string[]; importers: string[] } {
    const { forward, reverse } = buildAdjacencyMaps(edges);
    return {
        imports: Array.from(forward.get(filePath) ?? []).sort(),
        importers: Array.from(reverse.get(filePath) ?? []).sort(),
    };
}

/**
 * Blast radius: everything that breaks if this file changes. That is the files
 * importing it, and what imports those, so it walks the reverse map.
 */
export function computeBlastRadius(
    filePath: string,
    edges: ImportEdge[],
    maxDepth: number = 2
): BlastRadiusResult {
    const { reverse } = buildAdjacencyMaps(edges);
    const visited = bfsWithinDepth(filePath, reverse, maxDepth);
    const files = Array.from(visited.keys()).filter(f => f !== filePath);
    return {
        files,
        depth: maxDepth,
        totalFiles: files.length,
    };
}

/**
 * Dependency chain: everything this file needs, so it walks what it imports.
 */
export function computeDependencyChain(
    filePath: string,
    edges: ImportEdge[],
    maxDepth: number = 2
): DependencyChainResult {
    const { forward } = buildAdjacencyMaps(edges);
    const visited = bfsWithinDepth(filePath, forward, maxDepth);
    const files = Array.from(visited.keys()).filter(f => f !== filePath);
    return {
        files,
        depth: maxDepth,
        totalFiles: files.length,
    };
}

/**
 * Iterative cycle detection using Tarjan's algorithm (iterative version)
 * Returns all cycles found in the graph
 */
export function findImportCycles(edges: ImportEdge[]): string[][] {
    const { forward } = buildAdjacencyMaps(edges);
    const allNodes = new Set<string>();
    for (const key of forward.keys()) {
        allNodes.add(key);
    }
    for (const targets of forward.values()) {
        for (const t of targets) {
            allNodes.add(t);
        }
    }
    const nodes = Array.from(allNodes);

    const index = new Map<string, number>();
    const lowlink = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const cycles: string[][] = [];
    let idx = 0;

    // Iterative implementation to avoid stack overflow
    for (const startNode of nodes) {
        if (index.has(startNode)) continue;

        const callStack: Array<{ node: string; neighbors: string[]; neighborIndex: number }> = [];

        callStack.push({
            node: startNode,
            neighbors: Array.from(forward.get(startNode) ?? []),
            neighborIndex: 0,
        });

        while (callStack.length > 0) {
            const frame = callStack[callStack.length - 1];
            const { node, neighbors, neighborIndex } = frame;

            if (!index.has(node)) {
                index.set(node, idx);
                lowlink.set(node, idx);
                idx++;
                stack.push(node);
                onStack.add(node);
            }

            if (neighborIndex < neighbors.length) {
                const neighbor = neighbors[neighborIndex];
                frame.neighborIndex++;

                if (!index.has(neighbor)) {
                    callStack.push({
                        node: neighbor,
                        neighbors: Array.from(forward.get(neighbor) ?? []),
                        neighborIndex: 0,
                    });
                } else if (onStack.has(neighbor)) {
                    lowlink.set(node, Math.min(lowlink.get(node)!, index.get(neighbor)!));
                }
            } else {
                // All neighbors processed, pop frame
                callStack.pop();

                if (callStack.length > 0) {
                    const parentFrame = callStack[callStack.length - 1];
                    lowlink.set(parentFrame.node, Math.min(
                        lowlink.get(parentFrame.node)!,
                        lowlink.get(node)!
                    ));
                }

                if (lowlink.get(node) === index.get(node)) {
                    // Found a strongly connected component
                    const scc: string[] = [];
                    let popped: string;
                    do {
                        popped = stack.pop()!;
                        onStack.delete(popped);
                        scc.push(popped);
                    } while (popped !== node);

                    if (scc.length > 1) {
                        cycles.push(scc);
                    }
                }
            }
        }
    }

    // Sort cycles by length (shortest first) then alphabetically
    cycles.sort((a, b) => a.length - b.length || a.join("").localeCompare(b.join("")));

    return cycles;
}

/**
 * Check if a file is a framework entry point (page, route, layout, middleware, config)
 * These are reached by the framework, not by imports
 */
function isFrameworkEntryPoint(filePath: string, files: ParsedFile[]): boolean {
    const file = files.find(f => f.relativePath === filePath);
    if (!file) return false;

    const path = filePath.toLowerCase();
    // Pages, routes, layouts, middleware, config files
    if (/\/(page|route|layout|middleware)\.(tsx?|jsx?)$/.test(path)) return true;
    if (/(next|tailwind|tsconfig|eslint|prettier|jest|vitest)\.config\.(ts|js)$/.test(path)) return true;
    if (/(dockerfile|makefile|justfile)$/i.test(path)) return true;
    if (/\.github\/workflows\//.test(path)) return true;

    return false;
}

/**
 * Compute all insights from the graph data
 */
export function computeInsights(
    files: ParsedFile[],
    edges: ImportEdge[],
    fanIn: Record<string, number>
): Insight[] {
    const insights: Insight[] = [];

    // 1. Files nothing imports (excluding framework entry points)
    const noImports = files
        .filter(f => (fanIn[f.relativePath] ?? 0) === 0)
        .filter(f => !isFrameworkEntryPoint(f.relativePath, files))
        .map(f => f.relativePath);

    if (noImports.length > 0) {
        insights.push({
            kind: "unused",
            title: "Files nothing imports",
            description: `${noImports.length} file${noImports.length !== 1 ? "s" : ""} are not imported by any other file in the repository.`,
            files: noImports,
        });
    }

    // 2. Import cycles
    const cycles = findImportCycles(edges);
    if (cycles.length > 0) {
        // Flatten cycles to unique files involved
        const cycleFiles = Array.from(new Set(cycles.flat()));
        insights.push({
            kind: "cycles",
            title: "Import cycles",
            description: `${cycles.length} circular import cycle${cycles.length !== 1 ? "s" : ""} detected: each file in the list takes part in one.`,
            files: cycleFiles,
        });
    }

    // 3. High fan-in files (unusual number of things import them)
    // Use statistical approach: files with fan-in > mean + 2*stddev, or top 5% if enough data
    const fanInValues = Object.values(fanIn).filter(v => v > 0);
    if (fanInValues.length > 5) {
        const mean = fanInValues.reduce((a, b) => a + b, 0) / fanInValues.length;
        const variance = fanInValues.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / fanInValues.length;
        const stddev = Math.sqrt(variance);
        const threshold = Math.max(mean + 2 * stddev, 10);

        const highFanIn = Object.entries(fanIn)
            .filter(([, count]) => count >= threshold)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([file]) => file);

        if (highFanIn.length > 0) {
            insights.push({
                kind: "high-fan-in",
                title: "Highly depended-on files",
                description: `${highFanIn.length} file${highFanIn.length !== 1 ? "s" : ""} are imported by at least ${Math.round(threshold)} other files.`,
                files: highFanIn,
            });
        }
    }

    // 4. Oversized files
    const oversized = files
        .filter(f => f.totalLines > 500)
        .sort((a, b) => b.totalLines - a.totalLines)
        .slice(0, 10)
        .map(f => f.relativePath);

    if (oversized.length > 0) {
        insights.push({
            kind: "oversized",
            title: "Oversized files",
            description: `${oversized.length} file${oversized.length !== 1 ? "s" : ""} are longer than 500 lines.`,
            files: oversized,
        });
    }

    return insights;
}