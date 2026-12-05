import { createClient } from "@supabase/supabase-js";
import { type ParseResult } from "@/lib/parse-result";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY!;

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

export type PipelineStage = 
    | "fetching"
    | "selecting"
    | "parsing"
    | "storing"
    | "completed"
    | "failed";

interface StageUpdate {
    status: "pending" | "running" | "completed" | "failed";
    stage: PipelineStage;
    message: string;
    coverageSummary?: ParseResult["coverage"];
    errorMessage?: string;
    commitSha?: string;
}

async function updateAnalysisStage(
    analysisId: string,
    update: StageUpdate
): Promise<void> {
    const { error } = await supabaseAdmin
        .from("analyses")
        .update({
            status: update.status,
            current_stage: update.stage,
            stage_message: update.message,
            coverage_summary: update.coverageSummary ?? null,
            error_message: update.errorMessage ?? null,
            commit_sha: update.commitSha ?? null,
            started_at: update.status === "running" && update.stage === "fetching" ? new Date().toISOString() : null,
            completed_at: update.status === "completed" || update.status === "failed" ? new Date().toISOString() : null,
            updated_at: new Date().toISOString(),
        })
        .eq("id", analysisId);

    if (error) {
        console.error("[pipeline] Failed to update analysis stage:", error);
    }
}

function normalizeGitHubUrl(url: string): { owner: string; repo: string; branch: string } | null {
    const match = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)(?:\/tree\/([^/]+))?/);
    if (!match) return null;
    return {
        owner: match[1],
        repo: match[2].replace(/\.git$/, ""),
        branch: match[3] || "main",
    };
}

async function fetchRepositoryArchive(
    owner: string,
    repo: string,
    branch: string
): Promise<{ tempDir: string; commitSha: string }> {
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/zipball/${branch}`;
    
    const response = await fetch(apiUrl, {
        headers: {
            "Accept": "application/vnd.github+json",
            "User-Agent": "Cartograph",
        },
    });

    if (!response.ok) {
        if (response.status === 404) {
            throw new Error("Repository not found");
        }
        throw new Error(`Failed to fetch repository: ${response.status} ${response.statusText}`);
    }

    const commitSha = response.headers.get("x-github-commit-sha") || "";
    
    const tempDir = path.join(process.cwd(), "tmp", `repo-${owner}-${repo}-${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });

    const zipPath = path.join(tempDir, "repo.zip");
    const arrayBuffer = await response.arrayBuffer();
    fs.writeFileSync(zipPath, Buffer.from(arrayBuffer));

    // Extract using unzip command
    try {
        spawnSync("unzip", ["-q", zipPath, "-d", tempDir], { stdio: "ignore" });
    } catch {
        throw new Error("Failed to extract repository archive");
    }

    const extractedItems = fs.readdirSync(tempDir);
    const repoFolder = extractedItems.find(item => 
        item.startsWith(`${owner}-${repo}-`) && fs.statSync(path.join(tempDir, item)).isDirectory()
    );

    if (!repoFolder) {
        throw new Error("Could not find extracted repository folder");
    }

    const repoPath = path.join(tempDir, repoFolder);
    fs.rmSync(zipPath);

    return { tempDir: repoPath, commitSha };
}

async function runParser(repoPath: string): Promise<ParseResult> {
    const parserPath = path.join(process.cwd(), "parser", "src", "index.ts");
    const outputPath = path.join(process.cwd(), "tmp", `parse-result-${Date.now()}.json`);
    
    const result = spawnSync("npx", ["tsx", parserPath, repoPath, outputPath], {
        cwd: process.cwd(),
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf-8",
        timeout: 120000,
    });

    if (result.status !== 0) {
        const errorMsg = result.stderr?.toString() || "Parser failed";
        throw new Error(`Parser failed: ${errorMsg}`);
    }

    const content = fs.readFileSync(outputPath, "utf-8");
    const parseResult = JSON.parse(content);
    
    // Cleanup
    fs.rmSync(outputPath, { force: true });

    return parseResult;
}

async function storeParseResult(
    analysisId: string,
    orgId: string,
    projectId: string,
    result: ParseResult
): Promise<void> {
    const fileRecords = result.files.map(f => ({
        org_id: orgId,
        analysis_id: analysisId,
        path: f.relativePath,
        language: f.language,
        size_bytes: Buffer.byteLength(f.hash, "utf-8"),
        loc: f.loc,
        hash: f.hash,
    }));

    const { data: insertedFiles, error: filesError } = await supabaseAdmin
        .from("files")
        .insert(fileRecords)
        .select("id, path");

    if (filesError) {
        throw new Error(`Failed to store files: ${filesError.message}`);
    }

    const fileIdMap = new Map<string, string>();
    for (const f of insertedFiles!) {
        fileIdMap.set(f.path, f.id);
    }

    const edgeRecords = result.edges
        .filter(e => e.resolved && e.to)
        .map(e => ({
            org_id: orgId,
            analysis_id: analysisId,
            from_file_id: fileIdMap.get(e.from),
            to_file_id: fileIdMap.get(e.to!),
            import_type: e.kind,
            specifier: e.specifier,
            resolved: e.resolved,
        }))
        .filter(e => e.from_file_id && e.to_file_id);

    if (edgeRecords.length > 0) {
        const { error: edgesError } = await supabaseAdmin
            .from("edges")
            .insert(edgeRecords);

        if (edgesError) {
            throw new Error(`Failed to store edges: ${edgesError.message}`);
        }
    }

    await supabaseAdmin
        .from("analyses")
        .update({
            coverage_summary: result.coverage,
        })
        .eq("id", analysisId);
}

export async function runPipeline(
    analysisId: string,
    orgId: string,
    projectId: string,
    repositoryUrl: string,
    repositoryBranch: string
): Promise<void> {
    await updateAnalysisStage(analysisId, {
        status: "running",
        stage: "fetching",
        message: "Fetching repository archive...",
    });

    const repoInfo = normalizeGitHubUrl(repositoryUrl);
    if (!repoInfo) {
        await updateAnalysisStage(analysisId, {
            status: "failed",
            stage: "fetching",
            message: "Invalid GitHub URL",
            errorMessage: "Invalid GitHub URL format",
        });
        return;
    }

    let repoPath: string;
    let commitSha: string;

    try {
        const fetched = await fetchRepositoryArchive(repoInfo.owner, repoInfo.repo, repositoryBranch);
        repoPath = fetched.tempDir;
        commitSha = fetched.commitSha;

        await updateAnalysisStage(analysisId, {
            status: "running",
            stage: "fetching",
            message: "Repository fetched, preparing to parse...",
            commitSha,
        });
    } catch (error) {
        await updateAnalysisStage(analysisId, {
            status: "failed",
            stage: "fetching",
            message: "Failed to fetch repository",
            errorMessage: error instanceof Error ? error.message : "Unknown error",
        });
        return;
    }

    await updateAnalysisStage(analysisId, {
        status: "running",
        stage: "selecting",
        message: "Selecting files to parse...",
        commitSha,
    });

    await updateAnalysisStage(analysisId, {
        status: "running",
        stage: "parsing",
        message: "Parsing repository...",
        commitSha,
    });

    let result: ParseResult;
    try {
        result = await runParser(repoPath);
    } catch (error) {
        await updateAnalysisStage(analysisId, {
            status: "failed",
            stage: "parsing",
            message: "Failed to parse repository",
            errorMessage: error instanceof Error ? error.message : "Unknown error",
            commitSha,
        });
        fs.rmSync(path.dirname(repoPath), { recursive: true, force: true });
        return;
    }

    await updateAnalysisStage(analysisId, {
        status: "running",
        stage: "storing",
        message: "Storing analysis results...",
        coverageSummary: result.coverage,
        commitSha,
    });

    try {
        await storeParseResult(analysisId, orgId, projectId, result);
    } catch (error) {
        await updateAnalysisStage(analysisId, {
            status: "failed",
            stage: "storing",
            message: "Failed to store results",
            errorMessage: error instanceof Error ? error.message : "Unknown error",
            commitSha,
        });
        fs.rmSync(path.dirname(repoPath), { recursive: true, force: true });
        return;
    }

    fs.rmSync(path.dirname(repoPath), { recursive: true, force: true });

    await updateAnalysisStage(analysisId, {
        status: "completed",
        stage: "completed",
        message: "Analysis complete",
        coverageSummary: result.coverage,
        commitSha,
    });
}