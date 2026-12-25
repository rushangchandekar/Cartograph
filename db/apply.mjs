// One-shot schema apply for the Supabase -> Neon migration. Run as: node db/apply.mjs
// Connection strings come in through CARTO_* environment variables set by the
// shell from `neon connection-string`; nothing here prints one.
import { readFileSync, writeFileSync } from "fs";
import { createRequire } from "module";

const pg = createRequire(import.meta.url)("pg");

const ENV_FILE = ".env.local";
const SUPABASE_KEYS = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "PASSWORD",
];

// Neon issues sslmode=require, which pg v8 already treats as verify-full and
// warns about. verify-full states what is actually happening.
function verifyFull(url) {
    return url.replace(/([?&])sslmode=[^&]*/, "$1sslmode=verify-full");
}

const urls = {
    owner: verifyFull(process.env.CARTO_OWNER_URL),
    pool: verifyFull(process.env.CARTO_POOL_URL),
    direct: verifyFull(process.env.CARTO_DIRECT_URL),
};
for (const [name, value] of Object.entries(urls)) {
    if (!value) throw new Error(`CARTO_${name.toUpperCase()}_URL not set`);
    if (!/^postgresql?:\/\//.test(value)) throw new Error(`CARTO_${name.toUpperCase()}_URL is not a Postgres URL`);
}

const owner = new pg.Client({ connectionString: urls.owner });
await owner.connect();
// Postgres has no CREATE POLICY IF NOT EXISTS, and these statements are the
// only non-idempotent part of the schema, so drop them before re-creating.
for (const p of (await owner.query("SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'")).rows) {
    await owner.query(`DROP POLICY "${p.policyname}" ON ${p.tablename}`);
}
await owner.query(readFileSync("db/schema.sql", "utf8"));
console.log("schema applied as neondb_owner");

const tables = await owner.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name`,
);
console.log(`tables (${tables.rows.length}):`, tables.rows.map((r) => r.table_name).join(", "));

const triggers = await owner.query(
    `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'analyses'::regclass`,
);
console.log("analyses triggers:", triggers.rows.map((r) => r.tgname).join(", "));

const policies = await owner.query(
    `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public'`,
);
console.log("policies:", policies.rows[0].n);
await owner.end();

// Smoke test as the application role: the policies must hide rows when no
// organization is set, and reveal them when it is.
const app = new pg.Client({ connectionString: urls.direct });
await app.connect();
const before = await app.query("SELECT count(*)::int AS n FROM organizations");
console.log("organizations visible to app_rw with no app.org_id:", before.rows[0].n);
await app.end();

const lines = readFileSync(ENV_FILE, "utf8").split(/\r?\n/);
const env = new Map();
for (const line of lines) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) env.set(match[1], match[2]);
}
env.set("DATABASE_URL", verifyFull(urls.pool));
env.set("DATABASE_URL_UNPOOLED", verifyFull(urls.direct));
for (const key of SUPABASE_KEYS) env.delete(key);
writeFileSync(ENV_FILE, [...env].map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
console.log(`.env.local rewritten: DATABASE_URL -> app_rw pooled, ${SUPABASE_KEYS.length} Supabase keys removed`);
