/**
 * File discovery and filtering.
 * Structural selection only: entry points walked outward, or whole directories.
 * Nothing here decides that two files are connected — that is resolve.ts.
 */

import * as fs from "fs";
import * as path from "path";
import { minimatch } from "minimatch";
import { createHash } from "crypto";
import { Project } from "ts-morph";
import { ParsedFile, ParserConfig, DEFAULT_CONFIG } from "./types.js";
import { PathAliasMap, addSourceFiles, extractImports } from "./import-resolver.js";
import { createRepoIndex } from "./resolve.js";

export function createConfig(rootDir: string, overrides?: Partial<ParserConfig>): ParserConfig {
    return {
        rootDir,
        ...DEFAULT_CONFIG,
        ...overrides,
    };
}

function posix(relPath: string): string {
    return relPath.replace(/\\/g, "/");
}

function excludedDir(relPath: string, config: ParserConfig): string | null {
    const normalized = posix(relPath);
    const segments = normalized.split("/");
    for (const dir of config.excludeDirs) {
        if (segments.includes(dir) || normalized.startsWith(dir + "/") || normalized === dir) {
            return dir;
        }
    }
    return null;
}

/** Why this file is out of scope, or null when the parser will read it. */
function skipReasonFor(relPath: string, config: ParserConfig): string | null {
    const normalized = posix(relPath);
    const dir = excludedDir(normalized, config);
    if (dir) return `excluded directory (${dir})`;

    for (const pattern of config.excludeFiles) {
        if (minimatch(normalized, pattern, { dot: true })) return `excluded pattern (${pattern})`;
    }

    const ext = path.posix.extname(normalized);
    if (!config.extensions.includes(ext)) return `unsupported extension (${ext || "none"})`;

    return null;
}

function getLanguageFromExt(ext: string): string {
    switch (ext) {
        case ".ts": case ".tsx": case ".mts": return "typescript";
        case ".js": case ".jsx": case ".mjs": case ".cjs": return "javascript";
        default: return "unknown";
    }
}

function countLines(content: string): { loc: number; totalLines: number } {
    const lines = content.split("\n");
    let loc = 0;
    let inBlockComment = false;

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith("//")) continue;
        if (trimmed.startsWith("/*") && trimmed.endsWith("*/")) continue;
        if (trimmed.startsWith("/*")) {
            inBlockComment = true;
            continue;
        }
        if (trimmed.endsWith("*/")) {
            inBlockComment = false;
            continue;
        }
        if (inBlockComment) continue;
        loc++;
    }

    return { loc, totalLines: lines.length };
}

function unread(relPath: string, config: ParserConfig, reason: string): ParsedFile {
    const fullPath = path.resolve(config.rootDir, relPath);
    const ext = path.posix.extname(posix(relPath));
    const folder = path.posix.dirname(posix(relPath));
    return {
        path: fullPath,
        relativePath: posix(relPath),
        folder: folder === "." ? "root" : folder,
        ext,
        loc: 0,
        totalLines: 0,
        hash: "",
        sizeBytes: 0,
        language: getLanguageFromExt(ext),
        parsed: false,
        skipReason: reason,
    };
}

function createParsedFile(relPath: string, config: ParserConfig): ParsedFile {
    const fullPath = path.resolve(config.rootDir, relPath);
    const ext = path.posix.extname(posix(relPath));
    const folder = path.posix.dirname(posix(relPath));

    let stat: fs.Stats;
    try {
        stat = fs.statSync(fullPath);
    } catch (error) {
        return unread(relPath, config, `unreadable (${error instanceof Error ? error.message : error})`);
    }

    if (stat.size > config.maxFileSize) {
        return unread(relPath, config, `file too large (${stat.size} bytes)`);
    }

    // shortcut: binary or huge files are read as UTF-8 text; upgrade if a
    // non-text supported extension is ever added.
    let content: string;
    try {
        content = fs.readFileSync(fullPath, "utf-8");
    } catch (error) {
        return unread(relPath, config, `unreadable (${error instanceof Error ? error.message : error})`);
    }

    const hash = createHash("sha256").update(content).digest("hex");
    const { loc, totalLines } = countLines(content);

    return {
        path: fullPath,
        relativePath: posix(relPath),
        folder: folder === "." ? "root" : folder,
        ext,
        loc,
        totalLines,
        hash,
        sizeBytes: stat.size,
        language: getLanguageFromExt(ext),
        parsed: true,
    };
}

export interface FileScan {
    /** Files this parser read. */
    inScope: ParsedFile[];
    /** Files it saw and left out, each with the reason it was left out. */
    outOfScope: ParsedFile[];
}

function scanAll(config: ParserConfig): FileScan {
    const rootDir = path.resolve(config.rootDir);
    const inScope: ParsedFile[] = [];
    const outOfScope: ParsedFile[] = [];

    function walk(dir: string): void {
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (error) {
            console.warn(`[parser] Unreadable directory ${dir}: ${error instanceof Error ? error.message : error}`);
            return;
        }

        for (const entry of entries) {
            const relPath = path.relative(rootDir, path.join(dir, entry.name));

            if (entry.isDirectory()) {
                if (!excludedDir(relPath, config)) walk(path.join(dir, entry.name));
                continue;
            }
            if (!entry.isFile()) continue;

            const reason = skipReasonFor(relPath, config);
            if (reason) outOfScope.push(unread(relPath, config, reason));
            else inScope.push(createParsedFile(relPath, config));
        }
    }

    walk(rootDir);
    return { inScope, outOfScope };
}

/** Named files a repository starts from. */
export function findEntryPoints(files: ParsedFile[]): ParsedFile[] {
    const entryNames = new Set(["index", "main", "app", "server", "cli"]);
    return files.filter(f =>
        f.parsed && entryNames.has(path.posix.basename(f.relativePath, path.extname(f.relativePath)))
    );
}

/**
 * Seed from entry points and walk outward. Files no import reaches stay in the
 * output as skipped, with a reason and a count — never silently dropped.
 */
function walkFromEntryPoints(config: ParserConfig, project: Project, aliasMap?: PathAliasMap): FileScan {
    const scan = scanAll(config);
    const entryPoints = findEntryPoints(scan.inScope);

    if (entryPoints.length === 0) {
        console.log("[parser] No entry points found, falling back to whole-directories");
        return scan;
    }

    console.log(`[parser] Entry points: ${entryPoints.map(f => f.relativePath).join(", ")}`);

    const sourceFileMap = addSourceFiles(project, scan.inScope);
    const index = createRepoIndex(config.rootDir, scan.inScope);

    const visited = new Set<string>();
    const queue = entryPoints.map(f => f.relativePath);

    while (queue.length > 0) {
        const currentRel = queue.shift()!;
        if (visited.has(currentRel)) continue;
        visited.add(currentRel);

        const sourceFile = sourceFileMap.get(currentRel);
        if (!sourceFile) continue;

        for (const imp of extractImports(sourceFile, currentRel, index, config.rootDir, aliasMap)) {
            if (imp.targetPath && !visited.has(imp.targetPath)) queue.push(imp.targetPath);
        }
    }

    const reachable = scan.inScope.filter(f => visited.has(f.relativePath));
    const unreachable = scan.inScope
        .filter(f => !visited.has(f.relativePath))
        .map(f => unread(f.relativePath, config, "not reachable from an entry point"));

    console.log(`[parser] Reachable from entry points: ${reachable.length}/${scan.inScope.length}`);

    return { inScope: reachable, outOfScope: [...unreachable, ...scan.outOfScope] };
}

export function walkRepository(
    config: ParserConfig,
    project: Project,
    aliasMap?: PathAliasMap
): FileScan {
    switch (config.selectionStrategy) {
        case "entry-points":
            return walkFromEntryPoints(config, project, aliasMap);
        case "whole-directories":
        default:
            return scanAll(config);
    }
}
