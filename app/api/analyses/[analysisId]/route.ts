import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getSupabaseClientWithToken } from "@/lib/supabase-client";
import { parseResultSchema, type ParseResult } from "@/lib/parse-result";

export async function GET(
    request: Request,
    { params }: { params: Promise<{ analysisId: string }> }
) {
    const { userId, orgId } = await auth();

    if (!userId || !orgId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { analysisId } = await params;

    const supabase = await getSupabaseClientWithToken();

    // Fetch analysis - try with new columns first
    let { data: analysis, error: analysisError } = await supabase
        .from("analyses")
        .select("*")
        .eq("id", analysisId)
        .eq("org_id", orgId)
        .single();

    // Fallback if new columns don't exist
    if (analysisError && analysisError.code === "42703") {
        const result = await supabase
            .from("analyses")
            .select("*")
            .eq("id", analysisId)
            .eq("org_id", orgId)
            .single();
        analysis = result.data;
        analysisError = result.error;
    }

    if (analysisError || !analysis) {
        return NextResponse.json({ error: "Analysis not found" }, { status: 404 });
    }

    if (analysis.status !== "completed") {
        return NextResponse.json(
            { error: "Analysis not complete", status: analysis.status },
            { status: 400 }
        );
    }

    // Fetch files
    const { data: files, error: filesError } = await supabase
        .from("files")
        .select("*")
        .eq("analysis_id", analysisId)
        .eq("org_id", orgId);

    if (filesError) {
        return NextResponse.json({ error: "Failed to fetch files" }, { status: 500 });
    }

    // Fetch edges
    const { data: edges, error: edgesError } = await supabase
        .from("edges")
        .select("*")
        .eq("analysis_id", analysisId)
        .eq("org_id", orgId);

    if (edgesError) {
        return NextResponse.json({ error: "Failed to fetch edges" }, { status: 500 });
    }

    // Build ParseResult format
    const fileMap = new Map(files!.map(f => [f.path, f.id]));

    const result: ParseResult = {
        rootPath: analysis.repository_url,
        files: files!.map(f => ({
            path: f.path,
            relativePath: f.path,
            folder: f.path.split("/").slice(0, -1).join("/") || "root",
            ext: "." + f.path.split(".").pop()?.toLowerCase() || "",
            loc: f.loc,
            totalLines: f.loc,
            hash: f.hash,
            language: f.language,
            parsed: true,
        })),
        edges: edges!.map(e => ({
            from: files!.find(f => f.id === e.from_file_id)?.path || "",
            to: files!.find(f => f.id === e.to_file_id)?.path || "",
            specifier: e.specifier,
            kind: e.import_type as "static" | "dynamic" | "reexport" | "require",
            resolved: e.resolved,
            unresolvedReason: undefined,
            line: 0,
        })),
        coverage: analysis.coverage_summary || {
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
                barrel_unresolved: 0,
            },
            unresolvedExamples: [],
        },
        fanIn: {},
        fanOut: {},
        timestamp: analysis.updated_at,
        parserVersion: "1.0.0",
    };

    // Compute fan-in/fan-out
    for (const edge of result.edges) {
        if (edge.resolved && edge.to) {
            result.fanIn[edge.to] = (result.fanIn[edge.to] ?? 0) + 1;
        }
        result.fanOut[edge.from] = (result.fanOut[edge.from] ?? 0) + 1;
    }

    const validated = parseResultSchema.parse(result);
    return NextResponse.json(validated);
}