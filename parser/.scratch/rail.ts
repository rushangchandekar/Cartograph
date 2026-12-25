import { readParseResult } from "../src/index.js";
import { buildFolderTree, computeFolding, buildGraphNodes } from "../../lib/graph-layout";

const p = readParseResult("lib/preview-data/jose.json");
const folding = computeFolding(buildFolderTree(p.files));
const nodes = buildGraphNodes(p.files, p.fanIn, p.fanOut, folding, new Set(["src/jwt"]));
let sum = 0;
const cats = new Map<string, number>();
for (const n of nodes) {
    const f = (n.data.folder ?? "root") as string;
    const c = n.data.fileCount ?? 1;
    sum += c;
    cats.set(f, (cats.get(f) ?? 0) + c);
}
console.log("panels:", nodes.length, "rail fileCount sum:", sum, "real files:", p.files.length);
console.log("categories:", [...cats.entries()].map(([k, v]) => `${k}=${v}`).join(", "));
// what the rail would show if categories were real top-level folders instead
const top = new Map<string, number>();
for (const f of p.files) {
    const rel = f.relativePath;
    const t = rel.includes("/") ? rel.split("/")[0] : "(root)";
    top.set(t, (top.get(t) ?? 0) + 1);
}
console.log("real top-level:", [...top.entries()].sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k}=${v}`).join(", "));
