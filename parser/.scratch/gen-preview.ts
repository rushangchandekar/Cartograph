// Scratch: regenerate the checked-in preview parse (lib/preview-data/jose.json).
// Run from the repo root:
//   ./parser/node_modules/.bin/tsx parser/.scratch/gen-preview.ts <dir> <url> <out.json>
// rootPath becomes the repository URL because that is what the app's real flow
// puts there (the analyses route uses repository_url), and the pane prints the
// repo name from it. An absolute machine path is not a repo name.
import { parseRepository, writeParseResult } from "../src/index.js";

const [dir, url, out] = process.argv.slice(2);
if (!dir || !url || !out) {
    console.error("usage: gen-preview.ts <dir> <url> <out.json>");
    process.exit(1);
}

const result = parseRepository(dir);
writeParseResult({ ...result, rootPath: url }, out);
