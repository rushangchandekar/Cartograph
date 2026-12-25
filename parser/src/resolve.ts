/**
 * Specifier -> repository file matching, used by every part of the parser.
 *
 * TypeScript's `moduleResolution: bundler` lets a specifier written `./x.js`
 * name the real source file `x.ts`. That rule lives here and nowhere else, so
 * import extraction and entry-point traversal cannot drift apart.
 *
 * shortcut: no package.json `exports` or node_modules deep resolution — bare
 * specifiers stay external. Upgrade if a vendored dependency must be mapped.
 */

import { existsSync } from "fs";
import * as path from "path";
import { SOURCE_EXTENSIONS, UnresolvedReason } from "./types.js";

/** Written extensions TypeScript rewrites to a TS sibling. */
const SWAPPABLE_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];
const TS_EXTENSIONS = [".ts", ".tsx", ".mts"];

/** Imports that name something which is not importable code. */
const ASSET_EXTENSIONS = new Set([
    ".css", ".scss", ".sass", ".less", ".styl",
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".avif",
    ".woff", ".woff2", ".ttf", ".otf",
    ".mp3", ".mp4", ".webm", ".wav",
    ".pdf", ".graphql", ".gql",
]);

export function isAssetSpecifier(specifier: string): boolean {
    return ASSET_EXTENSIONS.has(path.posix.extname(specifier));
}

/** Every repo-relative path a specifier could name, most literal first. */
function candidatesFor(rel: string): string[] {
    const ext = path.posix.extname(rel);
    if (!ext) {
        return [
            ...SOURCE_EXTENSIONS.map((e) => rel + e),
            ...SOURCE_EXTENSIONS.map((e) => path.posix.join(rel, `index${e}`)),
        ];
    }

    const stem = rel.slice(0, -ext.length);
    const candidates = [rel];
    if (SWAPPABLE_EXTENSIONS.includes(ext)) {
        candidates.push(...TS_EXTENSIONS.map((e) => stem + e));
    }
    return candidates;
}

export interface RepoIndex {
    /** Repo-relative, forward-slashed paths this parser actually holds. */
    known: ReadonlySet<string>;
    existsOnDisk(rel: string): boolean;
}

export function createRepoIndex(rootDir: string, files: Iterable<{ relativePath: string }>): RepoIndex {
    const root = path.resolve(rootDir);
    const known = new Set<string>();
    for (const file of files) known.add(file.relativePath.replace(/\\/g, "/"));
    return {
        known,
        existsOnDisk: (rel) => existsSync(path.resolve(root, rel)),
    };
}

export interface TargetMatch {
    target?: string;
    reason?: UnresolvedReason;
}

/**
 * Which repo file does a relative path name — or why it does not:
 * `excluded` when the file exists but this parser dropped it,
 * `missing` when nothing like it exists. Never a guess.
 */
export function matchTarget(rel: string, index: RepoIndex): TargetMatch {
    const normalized = rel.replace(/\\/g, "/");
    if (normalized.startsWith("../")) return { reason: "external" };

    const candidates = candidatesFor(normalized);
    for (const candidate of candidates) {
        if (index.known.has(candidate)) return { target: candidate };
    }
    for (const candidate of candidates) {
        if (index.existsOnDisk(candidate)) return { reason: "excluded" };
    }
    return { reason: "missing" };
}
