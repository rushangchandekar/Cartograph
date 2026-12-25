// Checks the Phase 6 maths against the spec, on the checked-in parse of panva/jose.
//   ./parser/node_modules/.bin/tsx parser/.scratch/phase6.ts
import { readParseResult } from "../src/index.js";
import {
    computeBlastRadius,
    computeDependencyChain,
    computeInsights,
    fileNeighbours,
    findImportCycles,
} from "../../lib/graph-math";
import { buildFolderTree, buildGraphNodes, computeFolding } from "../../lib/graph-layout";

const parse = readParseResult("lib/preview-data/jose.json");
const edges = parse.edges.filter((e) => e.resolved && e.to);

console.log(`files ${parse.files.length}, resolved edges ${edges.length}`);
console.log("\n--- blast radius vs dependency chain ---");
const probes = ["src/lib/validate.ts", "src/util/encode_base64url.ts", "tap/run.ts", "src/util/oauth_timestamp_validation_error.ts"];
for (const p of probes) {
    const nb = fileNeighbours(parse.edges, p);
    const importers = new Set(nb.importers);
    const imports = new Set(nb.imports);
    const br = computeBlastRadius(p, edges, 2);
    const dc = computeDependencyChain(p, edges, 2);
    const brSet = new Set(br.files);
    const dcSet = new Set(dc.files);
    const brIsImporters = brSet.size === importers.size && [...importers].every((f) => brSet.has(f));
    const dcIsImports = dcSet.size === imports.size && [...imports].every((f) => dcSet.has(f));
    console.log(`\n${p}`);
    console.log(`  really imported by ${importers.size}, really imports ${imports.size}`);
    console.log(`  computeBlastRadius ("Breaks if changed") -> ${br.files.length}: ${br.files.slice(0, 3).join(", ")}`);
    console.log(`  computeDependencyChain ("Needed to build") -> ${dc.files.length}: ${dc.files.slice(0, 3).join(", ")}`);
    console.log(`  blast radius == files that IMPORT it: ${brIsImporters}; chain == files it IMPORTS: ${dcIsImports}`);
}

console.log("\n--- rail categories ---");
const nodes = buildGraphNodes(parse.files, parse.fanIn, parse.fanOut, computeFolding(buildFolderTree(parse.files)), new Set());
console.log(`panels ${nodes.length}: ${nodes.map((n) => `${n.id}=${n.data.fileCount}`).join(", ")}`);

console.log("\n--- insights ---");
const insights = computeInsights(parse.files, parse.edges, parse.fanIn);
for (const i of insights) console.log(`${i.kind}: ${i.files.length} files — "${i.description}"`);

const fanInValues = Object.values(parse.fanIn);
const nz = fanInValues.filter((v) => v > 0);
const mean = nz.reduce((a, b) => a + b, 0) / nz.length;
const sd = Math.sqrt(nz.reduce((a, b) => a + (b - mean) ** 2, 0) / nz.length);
console.log(`fanIn: nonzero files ${nz.length}, gate (needs >5) ${nz.length > 5}, threshold max(${mean.toFixed(2)} + 2*${sd.toFixed(2)}, 10) = ${Math.max(mean + 2 * sd, 10).toFixed(2)}`);
console.log(`fanIn sum ${fanInValues.reduce((a, b) => a + b, 0)} vs resolved edges ${edges.length} — duplicates counted`);

console.log("\n--- files nothing imports ---");
const zero = parse.files.filter((f) => (parse.fanIn[f.relativePath] ?? 0) === 0);
const unused = insights.find((i) => i.kind === "unused");
console.log(`fanIn 0: ${zero.length}; in the "unused" insight: ${unused ? unused.files.length : 0}`);
console.log(zero.map((f) => f.relativePath).join("\n"));

console.log("\n--- cycles in the checked-in repo ---");
const cycles = findImportCycles(parse.edges);
console.log(`cycles found: ${cycles.length}`);
for (const c of cycles.slice(0, 6)) console.log(`  (${c.length}) ${c.join(" -> ")}`);
let mirrored = 0;
const seen = new Set<string>();
for (const e of edges) {
    if (seen.has(`${e.to}=>${e.from}`)) {
        mirrored++;
        if (mirrored <= 5) console.log(`  mirrored pair: ${e.from} <-> ${e.to}`);
    }
    seen.add(`${e.from}=>${e.to}`);
}
console.log(`mirrored import pairs (A imports B and B imports A): ${mirrored}`);
