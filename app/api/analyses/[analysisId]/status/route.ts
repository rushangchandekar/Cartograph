import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { withOrgScope } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
    request: Request,
    { params }: { params: Promise<{ analysisId: string }> },
) {
    const { userId, orgId } = await auth();
    if (!userId || !orgId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { analysisId } = await params;

    const rows = await withOrgScope(orgId, userId, async (client) => {
        const result = await client.query(
            `SELECT id, status, current_stage, stage_message, coverage_summary, error_message,
                    commit_sha, updated_at, repository_url, repository_branch
               FROM analyses
              WHERE id = $1`,
            [analysisId],
        );
        return result.rows;
    });

    if (rows.length === 0) {
        return NextResponse.json({ error: "Analysis not found" }, { status: 404 });
    }

    return NextResponse.json(rows[0]);
}
