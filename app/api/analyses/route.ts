import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { withOrgScope } from "@/lib/db";

export async function POST(request: Request) {
    const { userId, orgId } = await auth();

    if (!userId || !orgId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const repositoryUrl = formData.get("repository_url") as string;

    if (!repositoryUrl) {
        return NextResponse.json({ error: "Repository URL is required" }, { status: 400 });
    }

    const urlMatch = repositoryUrl.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)(?:\/tree\/([^/]+))?/);
    if (!urlMatch) {
        return NextResponse.json(
            { error: "Invalid GitHub URL. Expected format: https://github.com/owner/repo" },
            { status: 400 }
        );
    }

    const [, owner, repo, branch = "main"] = urlMatch;
    const cleanRepoUrl = `https://github.com/${owner}/${repo}`;

    const { analysisId, requeue } = await withOrgScope(orgId, userId, async (client) => {
        // The organization row is tracked only for the FKs; Clerk owns it.
        await client.query(
            `INSERT INTO organizations (id, name, slug)
             VALUES ($1, $1, $1)
             ON CONFLICT (id) DO NOTHING`,
            [orgId],
        );

        const project = await client.query<{ id: string }>(
            `INSERT INTO projects (org_id, name, description)
             VALUES ($1, $2, $3)
             ON CONFLICT (org_id, name) DO UPDATE SET updated_at = NOW()
             RETURNING id`,
            [orgId, repo, `Analysis of ${cleanRepoUrl}`],
        );
        const projectId = project.rows[0].id;

        const existing = await client.query<{ id: string; status: string }>(
            `SELECT id, status FROM analyses
              WHERE org_id = $1 AND project_id = $2 AND repository_url = $3 AND repository_branch = $4
              ORDER BY created_at DESC LIMIT 1`,
            [orgId, projectId, cleanRepoUrl, branch],
        );
        // If an analysis already exists, do not re-run. The user must explicitly
        // click "Re-analyse" on the dashboard card to trigger a new run.
        if (existing.rows.length > 0) {
            return { analysisId: existing.rows[0].id, requeue: false };
        }

        const inserted = await client.query<{ id: string }>(
            `INSERT INTO analyses (org_id, project_id, repository_url, repository_branch, status, current_stage, stage_message)
             VALUES ($1, $2, $3, $4, 'pending', 'pending', 'Queued')
             RETURNING id`,
            [orgId, projectId, cleanRepoUrl, branch],
        );
        return { analysisId: inserted.rows[0].id, requeue: true };
    });

    // Fire and forget: the progress page follows it through LISTEN/NOTIFY.
    if (requeue) {
        const { runPipeline } = await import("@/lib/pipeline");
        runPipeline(analysisId, orgId, userId, cleanRepoUrl, branch).catch((error) => {
            console.error("[pipeline] Unhandled error:", error);
        });
    }

    return NextResponse.redirect(new URL(`/dashboard/progress/${analysisId}`, request.url), 303);
}
