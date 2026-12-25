// Scratch: what the Phase 5 right pane really shows, driven through the shipped
// layout and graph-maths code. Run from the repo root:
//   ./parser/node_modules/.bin/tsx parser/.scratch/pane.ts <dir> [opened,folders]
import { parseRepository } from "../src/index.js";
import {
    buildFolderTree,
    buildGraphNodes,
    computeFolding,
    filesInNode,
    MAX_VISIBLE_ROWS,
    nodeForFile,
} from "../../lib/graph-layout";
import { fileNeighbours } from "../../lib/graph-math";

const args = process.argv.slice(2);
const repoDir = args[0] ?? process.env["TEMP"] + "\\jose";
const expanded = new Set((args[1] ?? "").split(",").filter(Boolean));

const result = parseRepository(repoDir);
const { files, edges, fanIn, fanOut, coverage } = result;

const folderToNode = computeFolding(buildFolderTree(files));
const nodes = buildGraphNodes(files, fanIn, fanOut, folderToNode, expanded);
const byId = new Map(nodes.map((n) => [n.id, n]));

let failures = 0;
function check(label: string, ok: boolean, detail: string) {
    if (!ok) failures++;
    console.log(`  ${ok ? "ok" : "MISMATCH"} ${label} ${detail}`);
}

// Pane file view: counts come from fileNeighbours and the lists render that same
// array, so the acceptance check is that the count equals the distinct real neighbours.
function distinctReal(filePath: string) {
    const out = edges.filter((e) => e.resolved && e.to && e.from === filePath && e.to !== filePath).map((e) => e.to);
    const inc = edges.filter((e) => e.resolved && e.to && e.to === filePath && e.from !== filePath).map((e) => e.from);
    return { imports: new Set(out).size, importers: new Set(inc).size };
}

console.log(`\nevery selectable row in [${[...expanded].join(", ")}]: pane count vs parser truth`);
for (const folder of expanded) {
    const rows = (byId.get(folder)?.data.files ?? []).slice(0, MAX_VISIBLE_ROWS);
    for (const r of rows) {
        const pane = fileNeighbours(edges, r.path);
        const real = distinctReal(r.path);
        check(
            `${r.path}`,
            pane.imports.length === real.imports && pane.importers.length === real.importers,
            `pane ${pane.imports.length}/${pane.importers.length} vs real ${real.imports}/${real.importers}`
        );
    }
}

// Pane clickability: selectPath resolves any path through nodeForFile, with no
// panel open at all. A click is only real if the node it names exists.
const nodeIds = new Set(nodes.map((n) => n.id));
const ranked = [...files].sort((a, b) => (fanIn[b.relativePath] ?? 0) - (fanIn[a.relativePath] ?? 0));
const summaryPaths = [
    ...ranked.filter((f) => (fanIn[f.relativePath] ?? 0) > 0).slice(0, 8).map((f) => f.relativePath),
    ...files.filter((f) => (fanIn[f.relativePath] ?? 0) === 0).slice(0, 12).map((f) => f.relativePath),
];
const clickable = summaryPaths.filter((p) => nodeIds.has(nodeForFile(folderToNode, p)));
console.log(`\nsummary list paths: ${summaryPaths.length}, clickable with nothing open: ${clickable.length}`);

// Pane folder view: filesInNode must cover the files a folded panel swallowed.
console.log(`\nfolder view: filesInNode vs every file that belongs to the panel`);
for (const n of nodes) {
    const listed = filesInNode(files, folderToNode, n.id);
    const belongs = files.filter((f) => nodeForFile(folderToNode, f.relativePath) === n.id);
    check(`node ${n.id}`, listed.length === belongs.length && listed.length === (n.data.fileCount ?? 0),
        `listed ${listed.length} vs files ${belongs.length} vs node fileCount ${n.data.fileCount ?? 0}`);
}

// The count the pane prints for "Unidentified".
const unidentified =
    typeof coverage.totalFiles === "number" ? coverage.totalFiles - files.length
    : typeof coverage.skippedFiles === "number" ? coverage.skippedFiles
    : "unknown";
console.log(`\nfiles ${files.length}, edges ${edges.length}, coverage resolved ${coverage.resolved}`);
console.log(`totalFiles ${coverage.totalFiles}, skippedFiles ${coverage.skippedFiles} -> unidentified ${unidentified}`);

console.log(`\n${failures === 0 ? "all pane checks passed" : `${failures} MISMATCHES`}`);
process.exit(failures === 0 ? 0 : 1);
