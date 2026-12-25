/**
 * Import extraction and resolution.
 * Reads static imports, re-exports and dynamic imports out of a ts-morph
 * SourceFile; the path-matching rules themselves live in resolve.ts.
 */

import { Project, SourceFile, SyntaxKind, StringLiteral } from "ts-morph";
import * as fs from "fs";
import * as path from "path";
import { ParsedFile, ImportKind, UnresolvedReason } from "./types.js";
import { RepoIndex, isAssetSpecifier, matchTarget } from "./resolve.js";

export interface PathAliasMap {
    baseUrl: string;
    paths: Record<string, string[]>;
    nested?: PathAliasMap[];
}

function stripJsonComments(raw: string): string {
    return raw
        .replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/.*$/gm, (match) =>
            match.startsWith('"') ? match : ""
        )
        .replace(/,\s*([}\]])/g, "$1");
}

function parseTsConfigFile(tsconfigPath: string): PathAliasMap | null {
    if (!fs.existsSync(tsconfigPath)) return null;
    try {
        const raw = fs.readFileSync(tsconfigPath, "utf-8");
        const parsed = JSON.parse(stripJsonComments(raw)) as {
            compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
        };
        const dir = path.dirname(tsconfigPath);
        const baseUrl = parsed.compilerOptions?.baseUrl
            ? path.resolve(dir, parsed.compilerOptions.baseUrl)
            : dir;
        const paths = parsed.compilerOptions?.paths ?? {};
        if (Object.keys(paths).length === 0) return null;
        return { baseUrl, paths };
    } catch {
        return null;
    }
}

export function loadTsConfigPaths(rootDir: string): PathAliasMap {
    const rootConfig = parseTsConfigFile(path.join(rootDir, "tsconfig.json"))
        ?? parseTsConfigFile(path.join(rootDir, "tsconfig.app.json"))
        ?? { baseUrl: rootDir, paths: {} };

    const nested: PathAliasMap[] = [];
    const skipDirs = new Set(["node_modules", ".git", ".next", "dist", "build", "tmp"]);
    try {
        for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || skipDirs.has(entry.name)) continue;
            const subDir = path.join(rootDir, entry.name);
            for (const name of ["tsconfig.json", "tsconfig.app.json"]) {
                const subConfig = parseTsConfigFile(path.join(subDir, name));
                if (subConfig) nested.push(subConfig);
            }
        }
    } catch {
        // Ignore unreadable directories
    }

    return nested.length > 0 ? { ...rootConfig, nested } : rootConfig;
}

function collectAliasTargets(specifier: string, config: PathAliasMap, results: string[]): void {
    for (const [pattern, targets] of Object.entries(config.paths)) {
        if (pattern.endsWith("/*")) {
            const prefix = pattern.slice(0, -1);
            if (specifier.startsWith(prefix)) {
                const rest = specifier.slice(prefix.length);
                for (const t of targets) {
                    const targetPrefix = t.endsWith("/*") ? t.slice(0, -1) : t;
                    results.push(path.resolve(config.baseUrl, targetPrefix + rest));
                }
            }
        } else if (specifier === pattern) {
            for (const t of targets) {
                results.push(path.resolve(config.baseUrl, t));
            }
        }
    }
}

/** Absolute paths a tsconfig alias could name. */
function aliasTargetsFor(specifier: string, aliasMap?: PathAliasMap): string[] {
    if (!aliasMap) return [];
    const results: string[] = [];
    collectAliasTargets(specifier, aliasMap, results);
    for (const sub of aliasMap.nested ?? []) {
        collectAliasTargets(specifier, sub, results);
    }
    return results;
}

export interface ResolvedImport {
    specifier: string;
    kind: ImportKind;
    resolved: boolean;
    targetPath?: string;
    unresolvedReason?: UnresolvedReason;
    line: number;
}

/** The one ts-morph configuration the parser uses. 99/4 are ESNext and react-jsx. */
export function createParseProject(): Project {
    return new Project({
        useInMemoryFileSystem: false,
        compilerOptions: {
            target: 99,
            module: 99,
            moduleResolution: 2, // bundler: lets ./x.js name x.ts
            allowJs: true,
            jsx: 4,
            resolveJsonModule: true,
            allowSyntheticDefaultImports: true,
            esModuleInterop: true,
            skipLibCheck: true,
            noEmit: true,
        },
    });
}

export function addSourceFiles(project: Project, files: ParsedFile[]): Map<string, SourceFile> {
    const sourceFileMap = new Map<string, SourceFile>();

    for (const file of files) {
        if (!file.parsed) continue;
        // Normalized to forward slashes for consistent matching, and an entry
        // already here means the walk added this file while following imports.
        const normalizedRel = file.relativePath.replace(/\\/g, "/");
        if (sourceFileMap.has(normalizedRel)) continue;
        try {
            const sourceFile = project.addSourceFileAtPath(file.path);
            sourceFileMap.set(normalizedRel, sourceFile);
        } catch (error) {
            console.warn(`Failed to add source file ${file.relativePath}:`, error);
        }
    }

    return sourceFileMap;
}

interface Resolution {
    resolved: boolean;
    targetPath?: string;
    reason?: UnresolvedReason;
}

/**
 * Resolve one specifier to a file this parser holds, or report why it can't.
 * Alias specifiers go through tsconfig paths; anything bare is external.
 */
export function resolveSpecifier(
    specifier: string,
    fromFile: string,
    index: RepoIndex,
    rootDir: string,
    aliasMap?: PathAliasMap
): Resolution {
    // Assets (CSS, images, fonts) are real imports but not code this parser
    // reads, whatever else happens to be on disk at that path.
    if (isAssetSpecifier(specifier)) {
        return { resolved: false, reason: "not_a_module" };
    }

    const candidates = aliasTargetsFor(specifier, aliasMap);

    if (candidates.length === 0) {
        // External package
        if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
            return { resolved: false, reason: "external" };
        }
        const fromDir = path.dirname(fromFile);
        const target = specifier.startsWith("/")
            ? path.resolve(rootDir, specifier)
            : path.resolve(rootDir, fromDir, specifier);
        candidates.push(target);
    }

    let fallback: UnresolvedReason = "missing";
    for (const candidate of candidates) {
        const rel = path.relative(rootDir, candidate).replace(/\\/g, "/");
        const match = matchTarget(rel, index);
        if (match.target) return { resolved: true, targetPath: match.target };
        // A file that exists but was excluded outranks "missing".
        if (match.reason && fallback === "missing") fallback = match.reason;
    }

    return { resolved: false, reason: fallback };
}

/**
 * Extract every import this phase understands from a source file.
 * require() is out of this phase, so it is not read at all.
 */
export function extractImports(
    sourceFile: SourceFile,
    fromFile: string,
    index: RepoIndex,
    rootDir: string,
    aliasMap?: PathAliasMap
): ResolvedImport[] {
    const imports: ResolvedImport[] = [];
    const normalizedFromFile = fromFile.replace(/\\/g, "/");

    const add = (
        specifier: string,
        kind: ImportKind,
        line: number,
        literal = true
    ): void => {
        if (!literal) {
            // The import is real but its target is only known at runtime.
            imports.push({ specifier, kind, resolved: false, unresolvedReason: "unsupported", line });
            return;
        }
        const { resolved, targetPath, reason } = resolveSpecifier(
            specifier,
            normalizedFromFile,
            index,
            rootDir,
            aliasMap
        );
        imports.push({ specifier, kind, resolved, targetPath, unresolvedReason: reason, line });
    };

    // Static imports: import ... from "specifier"
    for (const importDecl of sourceFile.getImportDeclarations()) {
        add(importDecl.getModuleSpecifierValue(), "static", importDecl.getStartLineNumber());
    }

    // Re-exports: export ... from "specifier"
    for (const exportDecl of sourceFile.getExportDeclarations()) {
        const moduleSpecifier = exportDecl.getModuleSpecifier();
        if (!moduleSpecifier) continue; // export { foo } without a target
        add(moduleSpecifier.getText().slice(1, -1), "reexport", exportDecl.getStartLineNumber());
    }

    // Dynamic imports: import("specifier"); a computed target is reported, not skipped
    for (const callExpr of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        if (callExpr.getExpression().getKind() !== SyntaxKind.ImportKeyword) continue;
        const args = callExpr.getArguments();
        const arg = args[0];
        if (arg instanceof StringLiteral) {
            add(arg.getLiteralValue(), "dynamic", callExpr.getStartLineNumber());
        } else {
            add(arg ? arg.getText() : "", "dynamic", callExpr.getStartLineNumber(), false);
        }
    }

    return imports;
}
