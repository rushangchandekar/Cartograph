// Throwaway check of the Neon write path: org-scoped insert, stage update,
// NOTIFY delivery, and that a different organization cannot see the row.
import { createRequire } from "module";
const pg = createRequire(import.meta.url)("pg");

const ORG = "org_selfcheck_zzz";
const USER = "user_selfcheck_zzz";
const ANALYSIS_ID = "00000000-0000-4000-8000-000000000001";
const channel = `"analysis:${ANALYSIS_ID}"`;

import { readFileSync } from "fs";
// Read the file directly: a stale DATABASE_URL_UNPOOLED in the shell would win
// over .env.local and send this check at the wrong server.
function fromEnvFile(key) {
    const match = new RegExp(`^${key}=(.*)$`, "m").exec(readFileSync(".env.local", "utf8"));
    return match?.[1];
}
const url = process.env.CARTO_DIRECT_URL ?? fromEnvFile("DATABASE_URL_UNPOOLED");
if (!/^postgresql?:\/\//.test(url ?? "")) throw new Error("no Postgres URL in CARTO_DIRECT_URL / DATABASE_URL_UNPOOLED");

// No ssl option here: the connection string carries its own sslmode.
const client = new pg.Client({ connectionString: url });
await client.connect();

await client.query(`LISTEN ${channel}`);
const notified = new Promise((resolve) => client.once("notification", (m) => resolve(m.payload)));

await client.query("BEGIN");
await client.query("SELECT set_config('app.user_id', $1, true)", [USER]);
await client.query("SELECT set_config('app.org_id', $1, true)", [ORG]);
await client.query("INSERT INTO organizations (id, name, slug) VALUES ($1, $1, $1)", [ORG]);
const project = await client.query(
    "INSERT INTO projects (org_id, name) VALUES ($1, $2) ON CONFLICT (org_id, name) DO UPDATE SET updated_at = NOW() RETURNING id",
    [ORG, "selfcheck-repo"],
);
await client.query(
    "INSERT INTO analyses (id, org_id, project_id, repository_url, status, current_stage, stage_message, started_at) VALUES ($1, $2, $3, $4, 'running', 'parsing', 'Parsing files', NOW())",
    [ANALYSIS_ID, ORG, project.rows[0].id, "https://github.com/selfcheck/repo"],
);
await client.query(
    "UPDATE analyses SET status = 'completed', current_stage = 'completed', stage_message = 'Done', completed_at = NOW() WHERE id = $1",
    [ANALYSIS_ID],
);
await client.query("COMMIT");

const payload = JSON.parse(await notified);
console.log("notify payload:", Object.keys(payload).sort().join(", "));

// set_config(..., true) is transaction local, so the read-back needs its own
// org-scoped transaction, exactly as withOrgScope does.
await client.query("BEGIN");
await client.query("SELECT set_config('app.org_id', $1, true)", [ORG]);
const row = await client.query("SELECT status, current_stage FROM analyses WHERE id = $1", [ANALYSIS_ID]);
await client.query("COMMIT");
console.log("read back as own org:", row.rows.length, row.rows[0]?.status, "/", row.rows[0]?.current_stage);

// Same connection, different organization: the row must vanish.
await client.query("BEGIN");
await client.query("SELECT set_config('app.org_id', $1, true)", ["org_other_zzz"]);
const other = await client.query("SELECT count(*)::int AS n FROM analyses WHERE id = $1", [ANALYSIS_ID]);
await client.query("ROLLBACK");
console.log("visible to another org:", other.rows[0].n);

await client.query("BEGIN");
await client.query("SELECT set_config('app.org_id', $1, true)", [ORG]);
await client.query("DELETE FROM organizations WHERE id = $1", [ORG]);
await client.query("COMMIT");
await client.end();
console.log("cleanup done");
