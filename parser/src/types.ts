/**
 * Core types for the parser output.
 * This is the contract between parsing and everything downstream.
 */

/** Extensions the parser claims as source it can read. */
export const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".cjs"];

export interface ParsedFile {
    /** Absolute path to the file */
    path: string;
    /** Path relative to the repository root */
    relativePath: string;
    /** Folder this file belongs to (relative to repo root) */
    folder: string;
    /** File extension */
    ext: string;
    /** Lines of code (non-empty, non-comment) */
    loc: number;
    /** Total lines */
    totalLines: number;
    /** SHA-256 hash of file contents */
    hash: string;
    /** Size on disk, in bytes (0 when the file could not be read) */
    sizeBytes: number;
    /** Language detected from extension */
    language: string;
    /** Whether this file was parsed successfully */
    parsed: boolean;
    /** Why this file was not read, when it wasn't */
    skipReason?: string;
}

export interface ImportEdge {
    /** Source file relative path */
    from: string;
    /** Target file relative path (empty if unresolved) */
    to: string;
    /** The import specifier as written in source */
    specifier: string;
    /** Type of import */
    kind: ImportKind;
    /** Whether the target was resolved to a file in the repo */
    resolved: boolean;
    /** Reason if not resolved */
    unresolvedReason?: UnresolvedReason;
    /** Line number of the import */
    line: number;
}

export type ImportKind = "static" | "dynamic" | "reexport" | "require";

export type UnresolvedReason =
    | "external"           // Points to a package outside the repo
    | "missing"            // No file like it exists
    | "ambiguous"          // Multiple possible targets
    | "excluded"           // The file exists but this parser dropped it
    | "unsupported"        // Target only known at runtime (e.g. variable dynamic import)
    | "not_a_module"       // Real import of a non-code asset (CSS, image, font)
    | "barrel_unresolved"; // Barrel file export couldn't be traced

export interface CoverageReport {
    /** Everything the walk found, in scope and out of it */
    totalFiles: number;
    /** Files this parser did not read, each one left out for a stated reason */
    skippedFiles: number;
    /** Total imports seen */
    totalImports: number;
    /** Imports resolved to a file in the repo */
    resolved: number;
    /** Imports pointing outside the repo (node_modules, etc.) */
    external: number;
    /** Imports that couldn't be resolved */
    unresolved: number;
    /** Breakdown of unresolved reasons */
    unresolvedByReason: Record<UnresolvedReason, number>;
    /** Example unresolved imports (max 20) */
    unresolvedExamples: Array<{
        from: string;
        specifier: string;
        reason: UnresolvedReason;
        line: number;
    }>;
}

export interface ParseResult {
    /** Repository root path */
    rootPath: string;
    /** All files discovered */
    files: ParsedFile[];
    /** All import edges */
    edges: ImportEdge[];
    /** Coverage statistics */
    coverage: CoverageReport;
    /** Fan-in counts per file (how many files import this file) */
    fanIn: Record<string, number>;
    /** Fan-out counts per file (how many files this file imports) */
    fanOut: Record<string, number>;
    /** Timestamp of parse */
    timestamp: string;
    /** Parser version */
    parserVersion: string;
}

/** Framework adapter interface */
export interface FrameworkAdapter {
    /** Unique identifier for this adapter */
    name: string;
    /** Whether this adapter handles the given file */
    matches(filePath: string, content: string): boolean;
    /** Extract framework-specific info (routes, components, etc.) */
    analyze(file: ParsedFile, sourceFile: unknown): FrameworkAnalysis;
}

export interface FrameworkAnalysis {
    /** Framework-specific routes found */
    routes: FrameworkRoute[];
    /** Framework-specific roles for files */
    fileRoles: FrameworkFileRole[];
    /** Any other metadata */
    metadata: Record<string, unknown>;
}

export interface FrameworkRoute {
    file: string;
    framework: string;
    routeType: string;
    method?: string;
    path: string;
}

export interface FrameworkFileRole {
    file: string;
    role: string;
    confidence: number;
}

/** File selection strategy */
export type FileSelectionStrategy = "entry-points" | "whole-directories";

/** Configuration for the parser */
export interface ParserConfig {
    /** Repository root directory */
    rootDir: string;
    /** File extensions to parse */
    extensions: string[];
    /** Directories to exclude */
    excludeDirs: string[];
    /** Files to exclude */
    excludeFiles: string[];
    /** Maximum file size to parse (bytes) */
    maxFileSize: number;
    /** Whether to follow symlinks */
    followSymlinks: boolean;
    /** Framework adapters to use */
    adapters: FrameworkAdapter[];
    /** File selection strategy */
    selectionStrategy: FileSelectionStrategy;
}

export const DEFAULT_CONFIG: Omit<ParserConfig, "rootDir"> = {
    // ts-morph only reads JavaScript and TypeScript, so nothing else is claimed.
    extensions: SOURCE_EXTENSIONS,
    excludeDirs: [
        "node_modules",
        ".git",
        "dist",
        "build",
        ".next",
        ".turbo",
        "coverage",
        ".vercel",
        ".netlify",
        "out",
        "tmp",
    ],
    // minimatch's * does not cross "/", so these need the ** prefix to hit nested files.
    excludeFiles: [
        "**/*.d.ts",
        "**/*.test.ts",
        "**/*.test.tsx",
        "**/*.spec.ts",
        "**/*.spec.tsx",
        "**/*.stories.ts",
        "**/*.stories.tsx",
    ],
    maxFileSize: 1024 * 1024, // 1MB
    followSymlinks: false,
    adapters: [],
    selectionStrategy: "whole-directories",
};