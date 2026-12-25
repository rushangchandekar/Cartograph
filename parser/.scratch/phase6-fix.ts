import { readParseResult } from "../src/index.js";
import { buildFolderTree, computeFolding, buildGraphNodes, filesInNode, topLevelFolder, filesInTopFolder } from "../../lib/graph-layout";
import { computeBlastRadius, computeDependencyChain, computeInsights, fileNeighbours } from "../../lib/graph-math";

const p = readParseResult("lib/preview-data/jose.json");
const ok: string[] = [];
function check(name: string, cond: boolean, detail: string) {
    if (!cond) { console.error(`FAIL ${name}: ${detail}`); process.exitCode = 1; }
    else ok.push(`${name}: ${detail}`);
}

// 1. Walk directions, against the real importers/imports counted off the edge list.
for (const path of ["src/lib/validate.ts", "tap/run.ts", "src/index.ts", "src/util/errors.ts"]) {
    const { imports, importers } = fileNeighbours(p.edges, path);
    const blast = computeBlastRadius(path, p.edges, 1);
    const chain = computeDependencyChain(path, p.edges, 1);
    check(`blast ${path}`, blast.totalFiles === importers.length,
        `blast=${blast.totalFiles} real importers=${importers.length}`);
    check(`chain ${path}`, chain.totalFiles === imports.length,
        `chain=${chain.totalFiles} real imports=${imports.length}`);
}

// Blast at depth 2 must be a superset of the direct importers, never smaller.
{
    const { importers } = fileNeighbours(p.edges, "src/lib/validate.ts");
    const blast2 = computeBlastRadius("src/lib/validate.ts", p.edges, 2);
    check("blast depth 2 grows", importers.every((i) => blast2.files.includes(i)),
        `depth1=${importers.length} depth2=${blast2.totalFiles}`);
}

// 2. Rail categories: real top-level folders, counts add up to the file count.
const rail = new Map<string, number>();
for (const f of p.files) {
    const t = topLevelFolder(f.relativePath);
    rail.set(t, (rail.get(t) ?? 0) + 1);
}
const sum = Array.from(rail.values()).reduce((a, b) => a + b, 0);
check("rail categories", rail.size === 7 && sum === p.files.length,
    `${rail.size} categories, sum ${sum}, files ${p.files.length} (${[...rail.entries()].map(([k, v]) => `${k}=${v}`).join(", ")})`);

// 3. Panel match counts add up to the rail's number for that category.
const folderToNode = computeFolding(buildFolderTree(p.files));
for (const [cat, catCount] of rail) {
    const nodes = buildGraphNodes(p.files, p.fanIn, p.fanOut, folderToNode, new Set(["src/jwt"]));
    let matched = 0;
    for (const node of nodes) {
        matched += filesInNode(p.files, folderToNode, node.id)
            .filter((x) => topLevelFolder(x) === cat).length;
    }
    check(`match ${cat}`, matched === catCount, `panels report ${matched}, rail shows ${catCount}`);
}
check("rail list is real paths", filesInTopFolder(p.files, "src/jwt").length === 0 && filesInTopFolder(p.files, "src").length === 46,
    `src/jwt is not a category, src holds ${filesInTopFolder(p.files, "src").length}`);

// 4. No severity field, descriptions state a count and nothing else.
const insights = computeInsights(p.files, p.edges, p.fanIn);
check("insights kinds", insights.map((i) => i.kind).sort().join(",") === "cycles,high-fan-in,oversized,unused",
    insights.map((i) => `${i.kind}(${i.files.length})`).join(", "));
for (const i of insights) {
    const raw = i as unknown as Record<string, unknown>;
    check(`no severity in ${i.kind}`, !("severity" in raw), JSON.stringify(Object.keys(raw)));
    const verdictish = /(harder to|critical infrastructure|may be|unusually|build issues|issues)/.test(i.description);
    check(`no verdict in ${i.kind}`, !verdictish, i.description);
}

console.log(ok.join("\n"));
console.log(process.exitCode ? "CHECKS FAILED" : "all phase-6 fix checks passed");
