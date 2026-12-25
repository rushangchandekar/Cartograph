import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { withOrgScope } from "@/lib/db";
import { parseResultSchema, type ParseResult } from "@/lib/parse-result";

interface AnalysisRow {
    repository_url: string;
    status: string;
    coverage_summary: ParseResult["coverage"] | null;
    updated_at: string;
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ analysisId: string }> }
) {
    const { userId, orgId } = await auth();

    if (!userId || !orgId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { analysisId } = await params;

    // RLS decides which rows come back; nothing here filters by org.
    const payload = await withOrgScope(orgId, userId, async (client) => {
        const analysis = await client.query<AnalysisRow>(
            "SELECT repository_url, status, coverage_summary, updated_at FROM analyses WHERE id = $1",
            [analysisId],
        );
        if (analysis.rows.length === 0) return null;
        if (analysis.rows[0].status !== "completed") return { analysis: analysis.rows[0], incomplete: true };

        const files = await client.query<{ id: string; path: string; language: string | null; loc: number | null; hash: string | null; size_bytes: number | null }>(
            `SELECT id, path, language, loc, hash, size_bytes FROM files WHERE analysis_id = $1 ORDER BY path`,
            [analysisId],
        );
        // Join in SQL so the response carries paths, not ids to look up in JS.
        const edges = await client.query<{
            from_path: string;
            to_path: string;
            specifier: string;
            import_type: string;
            resolved: boolean;
        }>(
            `SELECT ff.path AS from_path, tf.path AS to_path, e.specifier, e.import_type, e.resolved
               FROM edges e
               JOIN files ff ON ff.id = e.from_file_id
               JOIN files tf ON tf.id = e.to_file_id
              WHERE e.analysis_id = $1`,
            [analysisId],
        );

        return { analysis: analysis.rows[0], files: files.rows, edges: edges.rows };
    });

    if (!payload) {
        return NextResponse.json({ error: "Analysis not found" }, { status: 404 });
    }
    if ("incomplete" in payload) {
        return NextResponse.json(
            { error: "Analysis not complete", status: payload.analysis.status },
            { status: 400 }
        );
    }

    const { analysis, files, edges } = payload;

    const result: ParseResult = {
        rootPath: analysis.repository_url,
        files: files.map((f) => ({
            path: f.path,
            relativePath: f.path,
            folder: f.path.split("/").slice(0, -1).join("/") || "root",
            ext: "." + (f.path.split(".").pop() ?? "").toLowerCase(),
            loc: f.loc ?? 0,
            totalLines: f.loc ?? 0,
            hash: f.hash ?? "",
            sizeBytes: f.size_bytes ?? 0,
            language: f.language ?? "",
            parsed: true,
        })),
        edges: edges.map((e) => {
            const kind = ((): "static" | "dynamic" | "reexport" | "require" => {
                switch (e.import_type) {
                    case "static":
                    case "dynamic":
                    case "reexport":
                    case "require":
                        return e.import_type;
                    default:
                        return "static";
                }
            })();
            return {
                from: e.from_path,
                to: e.to_path,
                specifier: e.specifier,
                kind,
                resolved: e.resolved,
                unresolvedReason: undefined,
                line: 0,
            };
        }),
        // No coverage_summary means the row was written before the parser counted
        // files. totalFiles and skippedFiles stay absent so the pane says the
        // unidentified count is unknown, rather than inventing zero.
        coverage: analysis.coverage_summary ?? {
            totalImports: 0,
            resolved: 0,
            external: 0,
            unresolved: 0,
            unresolvedByReason: {
                external: 0,
                missing: 0,
                ambiguous: 0,
                excluded: 0,
                unsupported: 0,
                not_a_module: 0,
                barrel_unresolved: 0,
            },
            unresolvedExamples: [],
        },
        fanIn: {},
        fanOut: {},
        timestamp: analysis.updated_at,
        parserVersion: "1.0.0",
    };

    for (const edge of result.edges) {
        if (!edge.resolved || !edge.to) continue;
        result.fanIn[edge.to] = (result.fanIn[edge.to] ?? 0) + 1;
        result.fanOut[edge.from] = (result.fanOut[edge.from] ?? 0) + 1;
    }

    const validated = parseResultSchema.parse(result);
    return NextResponse.json(validated);
}
