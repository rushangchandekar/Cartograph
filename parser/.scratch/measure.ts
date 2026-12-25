// Scratch: real node/edge numbers for the Phase 4 acceptance list, driven
// through the shipped layout code. Run from the repo root:
//   npx tsx parser/.scratch/measure.ts <dir> [opened,folders]
import { parseRepository } from "../src/index.js";
import {
    applyDagreLayout,
    buildFolderTree,
    buildGraphEdges,
    buildGraphNodes,
    collapsedHeight,
    computeFolding,
    MAX_VISIBLE_ROWS,
    panelHeight,
} from "../../lib/graph-layout";

const args = process.argv.slice(2);
const repoDir = args[0] ?? process.env["TEMP"] + "\\jose";
const expanded = new Set((args[1] ?? "").split(",").filter(Boolean));

const result = parseRepository(repoDir);
const files = result.files;
const edges = result.edges;

const folderToNode = computeFolding(buildFolderTree(files));
const nodes = buildGraphNodes(files, result.fanIn, result.fanOut, folderToNode, expanded);
const graphEdges = buildGraphEdges(edges, folderToNode, expanded, nodes);
const laid = applyDagreLayout(nodes, graphEdges);

const byId = new Map(nodes.map((n) => [n.id, n]));
let dangling = 0;
let internalDrawn = 0;
let nodeToNode = 0;
let badHandle = 0;
for (const e of graphEdges) {
    if (!byId.has(e.from) || !byId.has(e.to)) dangling++;
    if (e.internal) internalDrawn++;
    else nodeToNode++;
    // A handle id that no row renders makes React Flow draw nothing (error 008).
    for (const [nodeId, handle] of [[e.from, e.sourceHandle], [e.to, e.targetHandle]] as const) {
        if (!handle) continue;
        const data = byId.get(nodeId)?.data;
        const file = handle.slice(nodeId.length + 2);
        const drawn = data?.expanded
            ? (data.files ?? []).slice(0, MAX_VISIBLE_ROWS).some((r) => r.path === file)
            : false;
        if (!drawn) badHandle++;
    }
}

console.log(`repo ${repoDir}`);
console.log(`files ${files.length}, imports ${edges.length}, resolved ${result.coverage.resolved}`);
console.log(`ACCEPTANCE 1 - nodes: ${nodes.length} (target: under ~24, ~1 per 10 files)`);
console.log(`ACCEPTANCE 2 - single-file nodes: ${nodes.filter((n) => (n.data.fileCount ?? 0) < 2).length}`);
console.log(`ACCEPTANCE 3 - edges with a missing end: ${dangling}`);
console.log(`  drawn lines: internal ${internalDrawn} + node-to-node ${nodeToNode} = ${internalDrawn + nodeToNode}`);
console.log(`  handle ids no row renders: ${badHandle}`);
// Real imports inside an opened panel that fall past the rows that fit: no line,
// only the panel's own counts. Counted here so the number is not lost.
let pastRows = 0;
for (const e of edges) {
    if (!e.resolved || !e.to) continue;
    const a = folderToNode[e.from] ?? e.from;
    const b = folderToNode[e.to] ?? e.to;
    if (a !== b || !expanded.has(a)) continue;
    const node = byId.get(a);
    const rows = new Set((node?.data.files ?? []).slice(0, MAX_VISIBLE_ROWS).map((r) => r.path));
    if (!rows.has(e.from) || !rows.has(e.to)) pastRows++;
}
console.log(`  resolved imports past the drawn rows (no line): ${pastRows}`);
const heights = nodes.map((n) => (n.data.expanded ? panelHeight(n.data.files?.length ?? 0) : collapsedHeight(n.data.fanIn)));
console.log(`  node heights min ${Math.min(...heights)} max ${Math.max(...heights)}`);
console.log(`  extent x ${Math.min(...laid.nodes.map((n) => n.position.x))} -> ${Math.max(...laid.nodes.map((n) => n.position.x))}, y ${Math.min(...laid.nodes.map((n) => n.position.y))} -> ${Math.max(...laid.nodes.map((n) => n.position.y))}`);
console.log(`  nodes: ` + nodes.map((n) => `${n.data.label}=${n.data.fileCount ?? 0} fanIn ${n.data.fanIn} w${n.data.width}`).join(", "));

for (const folder of expanded) {
    const total = byId.get(folder)?.data.fileCount ?? 0;
    const drawn = Math.min(total, MAX_VISIBLE_ROWS);
    const rowsTouched = new Set<string>();
    for (const e of graphEdges) {
        if (e.sourceHandle?.startsWith(`${folder}::`)) rowsTouched.add(e.sourceHandle);
        if (e.targetHandle?.startsWith(`${folder}::`)) rowsTouched.add(e.targetHandle);
    }
    console.log(`ACCEPTANCE 4 - ${folder}: ${total} files, ${drawn} rows shown, "+${total - drawn} more", ${rowsTouched.size}/${drawn} rows carry an edge`);
}
