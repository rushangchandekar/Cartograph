import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getSupabaseClientWithToken } from "@/lib/supabase-client";
import { supabaseAdmin } from "@/lib/pipeline";
import { v4 as uuidv4 } from "uuid";

export async function POST(request: Request) {
    const { userId, orgId, orgRole } = await auth();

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

    const supabase = await getSupabaseClientWithToken();

    // Ensure organization exists
    const { data: existingOrg } = await supabase
        .from("organizations")
        .select("id")
        .eq("id", orgId)
        .single();

    if (!existingOrg) {
        await supabase.from("organizations").insert({
            id: orgId,
            name: orgId,
            slug: orgId,
        });
    }

    // Get or create project
    const { data: existingProject } = await supabase
        .from("projects")
        .select("id")
        .eq("org_id", orgId)
        .single();

    let projectId = existingProject?.id;

    if (!projectId) {
        const newProjectId = uuidv4();
        await supabase.from("projects").insert({
            id: newProjectId,
            org_id: orgId,
            name: repo,
            description: `Analysis of ${cleanRepoUrl}`,
        });
        projectId = newProjectId;
    }

    // Check for existing analysis (one per repo per project)
    const { data: existingAnalysis } = await supabase
        .from("analyses")
        .select("id")
        .eq("org_id", orgId)
        .eq("project_id", projectId)
        .eq("repository_url", cleanRepoUrl)
        .eq("repository_branch", branch)
        .single();

    if (existingAnalysis) {
        // 303 converts the browser's POST into a GET on the redirect target;
        // 307 (default) would re-POST to a page route and 404.
        return NextResponse.redirect(new URL(`/dashboard/canvas/${existingAnalysis.id}`, request.url), 303);
    }

    // Create new analysis
    const analysisId = uuidv4();
    let insertError: Error | null = null;
    try {
        await supabase.from("analyses").insert({
            id: analysisId,
            org_id: orgId,
            project_id: projectId,
            repository_url: cleanRepoUrl,
            repository_branch: branch,
            status: "pending",
            current_stage: "pending",
            stage_message: "Queued",
        });
    } catch (e) {
        insertError = e instanceof Error ? e : new Error(String(e));
    }

    // Fallback if new columns don't exist
    if (insertError) {
        console.warn("New analysis columns not found, inserting without them");
        await supabase.from("analyses").insert({
            id: analysisId,
            org_id: orgId,
            project_id: projectId,
            repository_url: cleanRepoUrl,
            repository_branch: branch,
            status: "pending",
        });
    }

    // Start pipeline asynchronously (fire and forget)
    const { runPipeline } = await import("@/lib/pipeline");
    runPipeline(analysisId, orgId, projectId, cleanRepoUrl, branch).catch((error) => {
        console.error("[pipeline] Unhandled error:", error);
    });

    return NextResponse.redirect(new URL(`/dashboard/canvas/${analysisId}`, request.url), 303);
}