import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { withOrgScope } from "@/lib/db";

export async function POST(
    request: Request,
    { params }: { params: Promise<{ analysisId: string }> }
) {
    const { userId, orgId } = await auth();

    if (!userId || !orgId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { analysisId } = await params;

    // null means nothing was requeued: the row is someone else's, missing, or still running.
    const queued = await withOrgScope(orgId, userId, async (client) => {
        const analysis = await client.query<{ repository_url: string; repository_branch: string; status: string }>(
            `SELECT repository_url, repository_branch, status FROM analyses WHERE id = $1`,
            [analysisId],
        );
        if (analysis.rows.length === 0) return null;

        const row = analysis.rows[0];
        if (row.status !== "completed" && row.status !== "failed") return null;

        const requeued = await client.query(
            `UPDATE analyses
                SET status = 'pending', current_stage = 'pending', stage_message = 'Queued',
                    started_at = NOW(), error_message = NULL, updated_at = NOW()
              WHERE id = $1`,
            [analysisId],
        );
        if (requeued.rowCount === 0) return null;

        return { url: row.repository_url, branch: row.repository_branch };
    });

    if (queued) {
        const { runPipeline } = await import("@/lib/pipeline");
        runPipeline(analysisId, orgId, userId, queued.url, queued.branch).catch((error) => {
            console.error("[pipeline] Unhandled error on rerun:", error);
        });
    }

    return NextResponse.redirect(new URL(`/dashboard/progress/${analysisId}`, request.url), 303);
}
