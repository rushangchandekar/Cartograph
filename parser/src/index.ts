/**
 * Main parser entry point.
 * Takes a directory path, returns structured data.
 * No web framework, no UI, no database - pure parsing logic.
 */

import * as fs from "fs";
import * as path from "path";
import {
    ParsedFile,
    ImportEdge,
    ParseResult,
    ParserConfig,
    UnresolvedReason,
} from "./types.js";
import { createConfig, walkRepository } from "./file-walker.js";
import {
    createParseProject,
    extractImports,
    addSourceFiles,
    loadTsConfigPaths,
} from "./import-resolver.js";
import { createRepoIndex } from "./resolve.js";
import { computeCoverage, computeFanIn, computeFanOut, deduplicateEdges } from "./coverage.js";

export type { ParseResult, ParserConfig };

export function parseRepository(rootDir: string, overrides?: Partial<ParserConfig>): ParseResult {
    const resolvedRoot = path.resolve(rootDir);
    const config = createConfig(resolvedRoot, overrides);
    const aliasMap = loadTsConfigPaths(resolvedRoot);
    const startTime = Date.now();

    console.log(`[parser] Walking repository: ${rootDir}`);

    // Step 1: Discover files, both in scope and left out of it
    const project = createParseProject();
    const scan = walkRepository(config, project, aliasMap);
    const unreadFiles = scan.inScope.filter((f: ParsedFile) => !f.parsed);
    const skippedFiles = [...unreadFiles, ...scan.outOfScope];

    console.log(`[parser] Files found: ${scan.inScope.length + scan.outOfScope.length}`);
    console.log(`[parser] Files parsed: ${scan.inScope.length - unreadFiles.length}`);
    console.log(`[parser] Files skipped: ${skippedFiles.length}`);

    if (skippedFiles.length > 0) {
        console.log("[parser] Skip reasons:");
        for (const f of skippedFiles) {
            console.log(`  - ${f.relativePath}: ${f.skipReason}`);
        }
    }

    // Step 2: One ts-morph project over the files that were read
    const sourceFileMap = addSourceFiles(project, scan.inScope);
    const index = createRepoIndex(config.rootDir, scan.inScope);

    // Step 3: Extract imports from each file
    const allImports: ImportEdge[] = [];

    for (const file of scan.inScope) {
        const normalizedRel = file.relativePath.replace(/\\/g, "/");
        const sourceFile = sourceFileMap.get(normalizedRel);
        if (!sourceFile) continue;

        const imports = extractImports(sourceFile, normalizedRel, index, config.rootDir, aliasMap);

        for (const imp of imports) {
            allImports.push({
                from: normalizedRel,
                to: imp.targetPath ?? "",
                specifier: imp.specifier,
                kind: imp.kind,
                resolved: imp.resolved,
                unresolvedReason: imp.unresolvedReason,
                line: imp.line,
            });
        }
    }

    // Step 4: Deduplicate edges
    const uniqueEdges = deduplicateEdges(allImports);

    // Step 5: Compute coverage
    const coverage = computeCoverage(uniqueEdges, {
        totalFiles: scan.inScope.length + scan.outOfScope.length,
        skippedFiles: skippedFiles.length,
    });

    // Step 6: Compute fan-in/fan-out
    const fanIn = computeFanIn(uniqueEdges);
    const fanOut = computeFanOut(uniqueEdges);

    // Step 7: Build result. files is what this parser took on: the ones it read
    // and the ones it found but could not read, each carrying why. What it
    // deliberately left out of scope is reported in the counts above.
    const result: ParseResult = {
        rootPath: config.rootDir,
        files: scan.inScope,
        edges: uniqueEdges,
        coverage,
        fanIn,
        fanOut,
        timestamp: new Date().toISOString(),
        parserVersion: "1.0.0",
    };

    const duration = Date.now() - startTime;
    console.log(`[parser] Completed in ${duration}ms`);
    const pct = coverage.totalImports > 0
        ? ((coverage.resolved / coverage.totalImports) * 100).toFixed(1)
        : "0.0";
    console.log(`[parser] Coverage: ${coverage.resolved}/${coverage.totalImports} resolved (${pct}%)`);

    return result;
}

export function writeParseResult(result: ParseResult, outputPath: string): void {
    fs.writeFileSync(outputPath, JSON.stringify(result, null, 2));
    console.log(`[parser] Written to ${outputPath}`);
}

export function readParseResult(inputPath: string): ParseResult {
    const content = fs.readFileSync(inputPath, "utf-8");
    return assertParseResult(JSON.parse(content), inputPath);
}

const UNRESOLVED_REASONS: UnresolvedReason[] = [
    "external", "missing", "ambiguous", "excluded", "unsupported", "not_a_module", "barrel_unresolved",
];

/**
 * The written shape is a contract, so reading it back checks the shape rather
 * than trusting it. A file that does not match fails here, loudly, with the
 * path it failed on.
 */
export function assertParseResult(value: unknown, source: string): ParseResult {
    const problems: string[] = [];
    const bad = (where: string, what: string): void => {
        problems.push(`${where}: ${what}`);
    };
    const str = (v: unknown): v is string => typeof v === "string";
    const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
    const countIn = (map: unknown, key: string): number => {
        const v = (map as Record<string, unknown>)[key];
        return num(v) ? v : 0;
    };

    if (!value || typeof value !== "object") {
        throw new Error(`Parse result in ${source} is not an object`);
    }
    const r = value as Record<string, unknown>;

    if (!str(r.rootPath)) bad("rootPath", "not a string");
    if (!str(r.timestamp)) bad("timestamp", "not a string");
    if (!str(r.parserVersion)) bad("parserVersion", "not a string");

    if (!Array.isArray(r.files)) {
        bad("files", "not an array");
    } else {
        r.files.forEach((f, i) => {
            const at = (k: string, ok: boolean) => { if (!ok) bad(`files[${i}].${k}`, "wrong type"); };
            if (!f || typeof f !== "object") { bad(`files[${i}]`, "not an object"); return; }
            const file = f as Record<string, unknown>;
            at("relativePath", str(file.relativePath));
            at("folder", str(file.folder));
            at("ext", str(file.ext));
            at("language", str(file.language));
            at("hash", str(file.hash));
            at("path", str(file.path));
            at("loc", num(file.loc));
            at("totalLines", num(file.totalLines));
            at("sizeBytes", num(file.sizeBytes));
            at("parsed", typeof file.parsed === "boolean");
            if (!file.parsed && !str(file.skipReason)) bad(`files[${i}].skipReason`, "skipped file has no reason");
        });
    }

    if (!Array.isArray(r.edges)) {
        bad("edges", "not an array");
    } else {
        r.edges.forEach((e, i) => {
            const at = (k: string, ok: boolean) => { if (!ok) bad(`edges[${i}].${k}`, "wrong type"); };
            if (!e || typeof e !== "object") { bad(`edges[${i}]`, "not an object"); return; }
            const edge = e as Record<string, unknown>;
            at("from", str(edge.from));
            at("to", str(edge.to));
            at("specifier", str(edge.specifier));
            at("line", num(edge.line));
            at("resolved", typeof edge.resolved === "boolean");
            at("kind", ["static", "dynamic", "reexport", "require"].includes(String(edge.kind)));
            if (edge.resolved && !edge.to) bad(`edges[${i}].to`, "resolved edge has no target file");
            if (!edge.resolved) {
                const reason = edge.unresolvedReason;
                const named = str(reason) && UNRESOLVED_REASONS.some((r) => r === reason);
                if (!named) {
                    bad(`edges[${i}].unresolvedReason`, "unresolved edge has no named reason");
                }
            }
        });
    }

    if (!r.coverage || typeof r.coverage !== "object") {
        bad("coverage", "not an object");
    } else {
        const c = r.coverage as Record<string, unknown>;
        const count = (k: string): number => (num(c[k]) ? c[k] : NaN);
        for (const k of ["totalFiles", "skippedFiles", "totalImports", "resolved", "external", "unresolved"]) {
            if (!num(c[k])) bad(`coverage.${k}`, "not a number");
        }
        if (count("skippedFiles") > count("totalFiles")) {
            bad("coverage.skippedFiles", `${count("skippedFiles")} skipped is more than ${count("totalFiles")} files found`);
        }
        const totalImports = count("totalImports");
        const resolvedCount = count("resolved");
        const externalCount = count("external");
        const unresolvedCount = count("unresolved");
        if (Number.isFinite(totalImports) && Number.isFinite(unresolvedCount)) {
            const byReason = c.unresolvedByReason;
            if (!byReason || typeof byReason !== "object") {
                bad("coverage.unresolvedByReason", "not an object");
            } else {
                const tally = UNRESOLVED_REASONS.reduce(
                    (sum, reason) => sum + countIn(byReason, reason),
                    0,
                );
                if (tally !== unresolvedCount + externalCount) {
                    bad("coverage.unresolvedByReason", `tally ${tally} does not add up to ${unresolvedCount} unresolved + ${externalCount} external`);
                }
            }
            if (resolvedCount + externalCount + unresolvedCount !== totalImports) {
                bad("coverage", `${resolvedCount} resolved + ${externalCount} external + ${unresolvedCount} unresolved does not equal ${totalImports} imports`);
            }
        }
    }

    for (const k of ["fanIn", "fanOut"]) {
        const map = r[k];
        if (!map || typeof map !== "object" || Array.isArray(map)) {
            bad(k, "not an object");
        } else {
            for (const [file, count] of Object.entries(map)) {
                if (!num(count)) bad(`${k}.${file}`, "count is not a number");
            }
        }
    }

    if (problems.length > 0) {
        throw new Error(`Parse result in ${source} does not match the contract:\n  ${problems.join("\n  ")}`);
    }

    return value as ParseResult;
}

/** CLI entry point - works with both tsx and compiled node */
const isMainModule = import.meta.url === `file://${process.argv[1]}` ||
    process.argv[1]?.endsWith("index.js") ||
    process.argv[1]?.endsWith("index.ts");

if (isMainModule) {
    const args = process.argv.slice(2);
    const rootDir = args[0] || process.cwd();
    const outputPath = args[1];
    const strategyArg = args.find(a => a.startsWith("--strategy="));
    const strategy = strategyArg ? strategyArg.split("=")[1] : undefined;

    try {
        const result = parseRepository(rootDir, strategy ? { selectionStrategy: strategy as "entry-points" | "whole-directories" } : undefined);
        if (outputPath) {
            writeParseResult(result, outputPath);
        }
        process.exit(0);
    } catch (error) {
        console.error("[parser] Error:", error);
        process.exit(1);
    }
}