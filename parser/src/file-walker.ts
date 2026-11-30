/**
 * File discovery and filtering.
 * Structural selection — walks from entry points or keeps whole directories.
 */

import * as fs from "fs";
import * as path from "path";
import { minimatch } from "minimatch";
import { ParsedFile, ParserConfig, DEFAULT_CONFIG } from "./types.js";
import { createHash } from "crypto";
import { Project } from "ts-morph";

export function createConfig(rootDir: string, overrides?: Partial<ParserConfig>): ParserConfig {
    return {
        rootDir,
        ...DEFAULT_CONFIG,
        ...overrides,
    };
}

function shouldExclude(relPath: string, config: ParserConfig): boolean {
    const normalized = relPath.replace(/\\/g, "/");
    const segments = normalized.split("/");

    for (const dir of config.excludeDirs) {
        if (segments.includes(dir) || normalized.startsWith(dir + "/") || normalized === dir) {
            return true;
        }
    }

    for (const pattern of config.excludeFiles) {
        if (minimatch(normalized, pattern, { dot: true })) {
            return true;
        }
    }

    return false;
}

function isSupportedExtension(filePath: string, config: ParserConfig): boolean {
    const ext = path.extname(filePath);
    return config.extensions.includes(ext);
}

function getLanguageFromExt(ext: string): string {
    switch (ext) {
        case ".ts": return "typescript";
        case ".tsx": return "typescript";
        case ".js": return "javascript";
        case ".jsx": return "javascript";
        case ".mjs": return "javascript";
        case ".cjs": return "javascript";
        case ".vue": return "vue";
        case ".svelte": return "svelte";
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

function createParsedFile(fullPath: string, relPath: string, rootDir: string, config: ParserConfig, content?: string): ParsedFile {
    const folder = path.posix.dirname(relPath);
    const ext = path.extname(fullPath);
    const stat = content ? { size: Buffer.byteLength(content, "utf-8") } : fs.statSync(fullPath);

    if (stat.size > config.maxFileSize) {
        return {
            path: fullPath,
            relativePath: relPath,
            folder: folder === "." ? "root" : folder,
            ext,
            loc: 0,
            totalLines: 0,
            hash: "",
            language: getLanguageFromExt(ext),
            parsed: false,
            skipReason: `File too large (${stat.size} bytes)`,
        };
    }

    const fileContent = content ?? fs.readFileSync(fullPath, "utf-8");
    const hash = createHash("sha256").update(fileContent).digest("hex");
    const { loc, totalLines } = countLines(fileContent);

    return {
        path: fullPath,
        relativePath: relPath,
        folder: folder === "." ? "root" : folder,
        ext,
        loc,
        totalLines,
        hash,
        language: getLanguageFromExt(ext),
        parsed: true,
    };
}

/** Quick scan to find all supported files without parsing content */
function quickScan(config: ParserConfig): ParsedFile[] {
    const files: ParsedFile[] = [];
    const rootDir = path.resolve(config.rootDir);

    function walk(dir: string): void {
        const entries = fs.readdirSync(dir, { withFileTypes: true });

        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");

            if (shouldExclude(relPath, config)) {
                continue;
            }

            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && isSupportedExtension(fullPath, config)) {
                files.push(createParsedFile(fullPath, relPath, rootDir, config));
            }
        }
    }

    walk(rootDir);
    return files;
}

/** Find entry points for structural file selection */
export function findEntryPoints(files: ParsedFile[]): ParsedFile[] {
    const entryPatterns = [
        "index.ts", "index.tsx", "index.js", "index.jsx",
        "main.ts", "main.tsx", "main.js", "main.jsx",
        "app.ts", "app.tsx", "app.js", "app.jsx",
        "server.ts", "server.js",
        "cli.ts", "cli.js",
    ];

    return files.filter(f =>
        f.parsed &&
        entryPatterns.some(p =>
            f.relativePath === p ||
            f.relativePath.endsWith("/" + p) ||
            f.relativePath.endsWith("\\" + p)
        )
    );
}

/** Extract imports from a file using ts-morph (for entry-point traversal) */
function extractImportsFromFile(
    filePath: string,
    project: Project
): Array<{ specifier: string; resolved: boolean; targetPath?: string; reason?: string }> {
    const results: Array<{ specifier: string; resolved: boolean; targetPath?: string; reason?: string }> = [];
    try {
        const sourceFile = project.addSourceFileAtPath(filePath);
        for (const importDecl of sourceFile.getImportDeclarations()) {
            const specifier = importDecl.getModuleSpecifierValue();
            results.push({ specifier, resolved: false, reason: "external" });
        }
    } catch {
        // Ignore parse errors
    }
    return results;
}

/** Walk repository using entry-point strategy */
function walkFromEntryPoints(config: ParserConfig): ParsedFile[] {
    const rootDir = path.resolve(config.rootDir);

    // Quick scan to find all candidate files and entry points
    const allFiles = quickScan(config);
    const entryPoints = findEntryPoints(allFiles);

    if (entryPoints.length === 0) {
        console.log("[parser] No entry points found, falling back to whole-directories");
        return walkWholeDirectories(config);
    }

    console.log(`[parser] Found ${entryPoints.length} entry point(s)`);
    for (const ep of entryPoints) {
        console.log(`  - ${ep.relativePath}`);
    }

    // Create ts-morph project for import extraction
    const project = new Project({
        useInMemoryFileSystem: false,
        compilerOptions: {
            target: 99, module: 99, moduleResolution: 2,
            allowJs: true, jsx: 4, resolveJsonModule: true,
            allowSyntheticDefaultImports: true, esModuleInterop: true,
            skipLibCheck: true, noEmit: true,
        },
    });

    // Build file map for quick lookup
    const fileMap = new Map(allFiles.map(f => [f.relativePath, f]));

    // BFS from entry points following imports
    const visited = new Set<string>();
    const queue = [...entryPoints.map(f => f.relativePath)];
    const reachableFiles: ParsedFile[] = [];

    function tryResolveImport(specifier: string, fromFile: string): string | null {
        if (!specifier.startsWith(".") && !specifier.startsWith("/")) return null; // external

        const fromDir = path.posix.dirname(fromFile);
        let targetPath: string;
        if (specifier.startsWith("/")) {
            targetPath = path.posix.join(rootDir, specifier);
        } else {
            targetPath = path.resolve(rootDir, fromDir, specifier);
        }

        // Try with extensions
        const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
        for (const ext of extensions) {
            const withExt = targetPath + ext;
            const relWithExt = path.relative(rootDir, withExt).replace(/\\/g, "/");
            if (fileMap.has(relWithExt)) return relWithExt;
        }
        // Try index files
        for (const ext of extensions) {
            const indexPath = path.posix.join(targetPath, `index${ext}`);
            const relIndex = path.relative(rootDir, indexPath).replace(/\\/g, "/");
            if (fileMap.has(relIndex)) return relIndex;
        }
        return null;
    }

    while (queue.length > 0) {
        const currentRel = queue.shift()!;
        if (visited.has(currentRel)) continue;
        visited.add(currentRel);

        const file = fileMap.get(currentRel);
        if (!file || !file.parsed) continue;

        reachableFiles.push(file);

        // Extract imports from this file
        const imports = extractImportsFromFile(file.path, project);
        for (const imp of imports) {
            const resolved = tryResolveImport(imp.specifier, currentRel);
            if (resolved && !visited.has(resolved)) {
                queue.push(resolved);
            }
        }
    }

    console.log(`[parser] Reachable from entry points: ${reachableFiles.length} files`);

    // Parse content for reachable files
    return reachableFiles.map(f => createParsedFile(f.path, f.relativePath, rootDir, config));
}

/** Walk repository using whole-directories strategy (current behavior) */
function walkWholeDirectories(config: ParserConfig): ParsedFile[] {
    const files: ParsedFile[] = [];
    const rootDir = path.resolve(config.rootDir);

    function walk(dir: string): void {
        const entries = fs.readdirSync(dir, { withFileTypes: true });

        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");

            if (shouldExclude(relPath, config)) {
                continue;
            }

            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && isSupportedExtension(fullPath, config)) {
                files.push(createParsedFile(fullPath, relPath, rootDir, config));
            }
        }
    }

    walk(rootDir);
    return files;
}

export function walkRepository(config: ParserConfig): ParsedFile[] {
    switch (config.selectionStrategy) {
        case "entry-points":
            return walkFromEntryPoints(config);
        case "whole-directories":
        default:
            return walkWholeDirectories(config);
    }
}