/**
 * Import resolution using ts-morph.
 * Resolves static imports, dynamic imports, re-exports, and require() calls.
 */

import { Project, SourceFile, SyntaxKind, StringLiteral } from "ts-morph";
import * as fs from "fs";
import * as path from "path";
import { ParsedFile, ImportKind, UnresolvedReason } from "./types.js";

export interface PathAliasMap {
    baseUrl: string;
    paths: Record<string, string[]>;
}

export function loadTsConfigPaths(rootDir: string): PathAliasMap {
    const tsconfigPath = path.join(rootDir, "tsconfig.json");
    const fallback: PathAliasMap = { baseUrl: rootDir, paths: {} };
    if (!fs.existsSync(tsconfigPath)) return fallback;
    try {
        const raw = fs.readFileSync(tsconfigPath, "utf-8");
        const parsed = JSON.parse(raw) as {
            compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
        };
        const baseUrl = parsed.compilerOptions?.baseUrl
            ? path.resolve(rootDir, parsed.compilerOptions.baseUrl)
            : rootDir;
        const paths = parsed.compilerOptions?.paths ?? {};
        return { baseUrl, paths };
    } catch {
        return fallback;
    }
}

function resolveAliasTargets(specifier: string, aliasMap?: PathAliasMap): string[] {
    if (!aliasMap) return [];
    const results: string[] = [];
    for (const [pattern, targets] of Object.entries(aliasMap.paths)) {
        if (pattern.endsWith("/*")) {
            const prefix = pattern.slice(0, -1);
            if (specifier.startsWith(prefix)) {
                const rest = specifier.slice(prefix.length);
                for (const t of targets) {
                    const targetPrefix = t.endsWith("/*") ? t.slice(0, -1) : t;
                    results.push(path.resolve(aliasMap.baseUrl, targetPrefix + rest));
                }
            }
        } else if (specifier === pattern) {
            for (const t of targets) {
                results.push(path.resolve(aliasMap.baseUrl, t));
            }
        }
    }
    return results;
}

interface ResolvedImport {
    specifier: string;
    kind: ImportKind;
    resolved: boolean;
    targetPath?: string;
    unresolvedReason?: UnresolvedReason;
    line: number;
}

export function addSourceFiles(project: Project, files: ParsedFile[]): Map<string, SourceFile> {
    const sourceFileMap = new Map<string, SourceFile>();

    for (const file of files) {
        if (!file.parsed) continue;
        try {
            const sourceFile = project.addSourceFileAtPath(file.path);
            // Normalize to forward slashes for consistent matching
            const normalizedRel = file.relativePath.replace(/\\/g, "/");
            sourceFileMap.set(normalizedRel, sourceFile);
        } catch (error) {
            console.warn(`Failed to add source file ${file.relativePath}:`, error);
        }
    }

    return sourceFileMap;
}

/**
 * Normalize path to forward slashes for consistent matching.
 */
function normalizePath(p: string): string {
    return p.replace(/\\/g, "/");
}

function tryMatchTarget(
    targetPath: string,
    sourceFileMap: Map<string, SourceFile>,
    rootDir: string
): string | null {
    const normalizedTarget = normalizePath(path.relative(rootDir, targetPath));

    if (sourceFileMap.has(normalizedTarget)) {
        return normalizedTarget;
    }

    const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
    for (const ext of extensions) {
        const withExt = normalizedTarget + ext;
        if (sourceFileMap.has(withExt)) {
            return withExt;
        }
    }

    for (const ext of extensions) {
        const indexPath = normalizePath(path.join(normalizedTarget, `index${ext}`));
        if (sourceFileMap.has(indexPath)) {
            return indexPath;
        }
    }

    return null;
}

/**
 * Resolve an import specifier to a file in the repository.
 */
function resolveSpecifier(
    specifier: string,
    fromFile: string,
    sourceFileMap: Map<string, SourceFile>,
    rootDir: string,
    aliasMap?: PathAliasMap
): { resolved: boolean; targetPath?: string; reason?: UnresolvedReason } {
    // Try tsconfig path aliases first (e.g. @/lib/env)
    const aliasTargets = resolveAliasTargets(specifier, aliasMap);
    if (aliasTargets.length > 0) {
        for (const candidate of aliasTargets) {
            const matched = tryMatchTarget(candidate, sourceFileMap, rootDir);
            if (matched) {
                return { resolved: true, targetPath: matched };
            }
        }
        return { resolved: false, reason: "missing" };
    }

    // External package
    if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
        return { resolved: false, reason: "external" };
    }

    const fromDir = path.dirname(fromFile);
    const targetPath = specifier.startsWith("/")
        ? path.join(rootDir, specifier)
        : path.resolve(rootDir, fromDir, specifier);

    const matched = tryMatchTarget(targetPath, sourceFileMap, rootDir);
    if (matched) {
        return { resolved: true, targetPath: matched };
    }

    // File doesn't exist
    return { resolved: false, reason: "missing" };
}

/**
 * Extract all imports from a source file.
 */
export function extractImports(
    sourceFile: SourceFile,
    fromFile: string,
    sourceFileMap: Map<string, SourceFile>,
    rootDir: string,
    aliasMap?: PathAliasMap
): ResolvedImport[] {
    const imports: ResolvedImport[] = [];
    const normalizedFromFile = normalizePath(fromFile);

    // Static imports: import ... from "specifier"
    for (const importDecl of sourceFile.getImportDeclarations()) {
        const specifier = importDecl.getModuleSpecifierValue();
        const line = importDecl.getStartLineNumber();

        const { resolved, targetPath, reason } = resolveSpecifier(specifier, normalizedFromFile, sourceFileMap, rootDir, aliasMap);

        imports.push({
            specifier,
            kind: "static",
            resolved,
            targetPath,
            unresolvedReason: reason,
            line,
        });
    }

    // Re-exports: export ... from "specifier"
    for (const exportDecl of sourceFile.getExportDeclarations()) {
        const moduleSpecifier = exportDecl.getModuleSpecifier();
        if (!moduleSpecifier) continue; // export { foo } from "./bar" vs export { foo }

        const specifier = moduleSpecifier.getText().slice(1, -1); // Remove quotes
        const line = exportDecl.getStartLineNumber();

        const { resolved, targetPath, reason } = resolveSpecifier(specifier, normalizedFromFile, sourceFileMap, rootDir, aliasMap);

        imports.push({
            specifier,
            kind: "reexport",
            resolved,
            targetPath,
            unresolvedReason: reason,
            line,
        });
    }

    // Dynamic imports: import("specifier") or await import("specifier")
    for (const callExpr of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const expression = callExpr.getExpression();
        if (expression.getKind() === SyntaxKind.ImportKeyword) {
            const args = callExpr.getArguments();
            if (args.length === 1 && args[0] instanceof StringLiteral) {
                const specifier = args[0].getLiteralValue();
                const line = callExpr.getStartLineNumber();

                const { resolved, targetPath, reason } = resolveSpecifier(specifier, normalizedFromFile, sourceFileMap, rootDir);

                imports.push({
                    specifier,
                    kind: "dynamic",
                    resolved,
                    targetPath,
                    unresolvedReason: reason,
                    line,
                });
            }
        }
    }

    // Require() calls: require("specifier")
    for (const callExpr of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const expression = callExpr.getExpression();
        if (expression.getText() === "require") {
            const args = callExpr.getArguments();
            if (args.length === 1 && args[0] instanceof StringLiteral) {
                const specifier = args[0].getLiteralValue();
                const line = callExpr.getStartLineNumber();

                const { resolved, targetPath, reason } = resolveSpecifier(specifier, normalizedFromFile, sourceFileMap, rootDir);

                imports.push({
                    specifier,
                    kind: "require",
                    resolved,
                    targetPath,
                    unresolvedReason: reason,
                    line,
                });
            }
        }
    }

    return imports;
}