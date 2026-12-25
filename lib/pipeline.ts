import { type ParseResult } from "@/lib/parse-result";
import { withOrgScope } from "@/lib/db";
import { parseResultSchema } from "@/lib/parse-result";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";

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

interface StageTarget {
    analysisId: string;
    orgId: string;
    userId: string;
}

// COALESCE keeps values an earlier stage already wrote: started_at and commit_sha
// are set once, and must survive the later stage updates.
async function updateAnalysisStage(target: StageTarget, update: StageUpdate): Promise<void> {
    await withOrgScope(target.orgId, target.userId, async (client) => {
        await client.query(
            `UPDATE analyses
                SET status          = $2,
                    current_stage   = $3,
                    stage_message   = $4,
                    coverage_summary = COALESCE($5, coverage_summary),
                    error_message   = COALESCE($6, error_message),
                    commit_sha      = COALESCE($7, commit_sha),
                    started_at      = COALESCE($8, started_at),
                    completed_at    = COALESCE($9, completed_at),
                    updated_at      = NOW()
              WHERE id = $1`,
            [
                target.analysisId,
                update.status,
                update.stage,
                update.message,
                update.coverageSummary ?? null,
                update.errorMessage ?? null,
                update.commitSha ?? null,
                update.status === "running" && update.stage === "fetching" ? new Date() : null,
                update.status === "completed" || update.status === "failed" ? new Date() : null,
            ],
        );
    });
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

    const tempDir = path.join(process.cwd(), "tmp", `repo-${owner}-${repo}-${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });

    const zipPath = path.join(tempDir, "repo.zip");
    const arrayBuffer = await response.arrayBuffer();
    fs.writeFileSync(zipPath, Buffer.from(arrayBuffer));

    // Extract using tar (bsdtar on Windows, GNU tar on Linux/macOS). tar -xf handles .zip
    // natively on all three platforms — no unzip dependency.
    const extracted = spawnSync("tar", ["-xf", zipPath, "-C", tempDir], { stdio: "ignore", shell: true });
    if (extracted.error || extracted.status !== 0) {
        throw new Error(`Failed to extract repository archive: ${extracted.error?.message || `tar exited ${extracted.status}`}`);
    }

    const extractedItems = fs.readdirSync(tempDir);
    const repoFolder = extractedItems.find(item =>
        item.startsWith(`${owner}-${repo}-`) && fs.statSync(path.join(tempDir, item)).isDirectory()
    );

    if (!repoFolder) {
        throw new Error("Could not find extracted repository folder");
    }

    // GitHub zipball folder format: owner-repo-commitSha (e.g., panva-jose-58bb92a)
    // Extract the commit SHA from the folder name.
    const shaMatch = repoFolder.match(/-([a-f0-9]{7,40})$/);
    const commitSha = shaMatch ? shaMatch[1] : "";

    const repoPath = path.join(tempDir, repoFolder);
    fs.rmSync(zipPath);

    return { tempDir: repoPath, commitSha };
}

async function runParser(repoPath: string): Promise<ParseResult> {
    const parserPath = path.join(process.cwd(), "parser", "src", "index.ts");
    const outputPath = path.join(process.cwd(), "tmp", `parse-result-${Date.now()}.json`);

    // shortcut: tsx lives only in parser/node_modules, so invoke its CLI with
    // node directly — spawnSync("npx") ENOENTs on Windows without a shell.
    // Upgrade to a root `tsx` dep if the parser package is merged.
    const tsx = path.join(process.cwd(), "parser", "node_modules", "tsx", "dist", "cli.mjs");
    const result = spawnSync(process.execPath, [tsx, parserPath, repoPath, outputPath], {
        cwd: process.cwd(),
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf-8",
        timeout: 120000,
    });

    if (result.error || result.status !== 0) {
        const errorMsg = result.error?.message || result.stderr?.toString() || `parser exited ${result.status}`;
        throw new Error(`Parser failed: ${errorMsg}`);
    }

    const content = fs.readFileSync(outputPath, "utf-8");
    const parseResult = parseResultSchema.parse(JSON.parse(content));

    // Cleanup
    fs.rmSync(outputPath, { force: true });

    return parseResult;
}

// unnest() rather than a long VALUES list: a big repo would blow Postgres'
// 65 535-parameter limit.
async function storeParseResult(target: StageTarget, result: ParseResult): Promise<void> {
    await withOrgScope(target.orgId, target.userId, async (client) => {
        // Clear prior rows so re-running or requeuing an analysis replaces rather than appends.
        await client.query("DELETE FROM edges WHERE analysis_id = $1", [target.analysisId]);
        await client.query("DELETE FROM files WHERE analysis_id = $1", [target.analysisId]);

        const files = await client.query<{ id: string; path: string }>(
            `INSERT INTO files (analysis_id, org_id, path, language, size_bytes, loc, hash)
             SELECT a, b, c, d, e, f, g
               FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::text[])
                    AS t(a, b, c, d, e, f, g)
             RETURNING id, path`,
            [
                result.files.map(() => target.analysisId),
                result.files.map(() => target.orgId),
                result.files.map((f) => f.relativePath),
                result.files.map((f) => f.language),
                result.files.map((f) => f.sizeBytes),
                result.files.map((f) => f.loc),
                result.files.map((f) => f.hash),
            ],
        );

        const fileIdByPath = new Map(files.rows.map((f) => [f.path, f.id]));

        const edges = result.edges.filter((e) => e.resolved && e.to).map((e) => ({
            fromFileId: fileIdByPath.get(e.from),
            toFileId: fileIdByPath.get(e.to!),
            importType: e.kind,
            specifier: e.specifier,
        }));
        // An edge is stored only when the parser resolved it to a file that exists.
        const resolvedEdges = edges.filter((e) => e.fromFileId && e.toFileId);

        if (resolvedEdges.length > 0) {
            await client.query(
                `INSERT INTO edges (analysis_id, org_id, from_file_id, to_file_id, import_type, specifier, resolved)
                 SELECT a, b, c, d, e, f, TRUE
                   FROM unnest($1::uuid[], $2::text[], $3::uuid[], $4::uuid[], $5::text[], $6::text[])
                        AS t(a, b, c, d, e, f)`,
                [
                    resolvedEdges.map(() => target.analysisId),
                    resolvedEdges.map(() => target.orgId),
                    resolvedEdges.map((e) => e.fromFileId!),
                    resolvedEdges.map((e) => e.toFileId!),
                    resolvedEdges.map((e) => e.importType),
                    resolvedEdges.map((e) => e.specifier),
                ],
            );
        }

        await client.query("UPDATE analyses SET coverage_summary = $2 WHERE id = $1", [
            target.analysisId,
            result.coverage,
        ]);
    });
}

export async function runPipeline(
    analysisId: string,
    orgId: string,
    userId: string,
    repositoryUrl: string,
    repositoryBranch: string
): Promise<void> {
    const target = { analysisId, orgId, userId };

    let repoPath: string | null = null;
    let commitSha = "";

    try {
        await updateAnalysisStage(target, {
            status: "running",
            stage: "fetching",
            message: "Fetching repository archive...",
        });

        const repoInfo = normalizeGitHubUrl(repositoryUrl);
        if (!repoInfo) {
            await updateAnalysisStage(target, {
                status: "failed",
                stage: "fetching",
                message: "Invalid GitHub URL",
                errorMessage: "Invalid GitHub URL format",
            });
            return;
        }

        const fetched = await fetchRepositoryArchive(repoInfo.owner, repoInfo.repo, repositoryBranch);
        repoPath = fetched.tempDir;
        commitSha = fetched.commitSha;

        await updateAnalysisStage(target, {
            status: "running",
            stage: "fetching",
            message: "Repository fetched, preparing to parse...",
            commitSha,
        });

        await updateAnalysisStage(target, {
            status: "running",
            stage: "selecting",
            message: "Selecting files to parse...",
            commitSha,
        });

        await updateAnalysisStage(target, {
            status: "running",
            stage: "parsing",
            message: "Parsing repository...",
            commitSha,
        });

        const result = await runParser(repoPath);

        await updateAnalysisStage(target, {
            status: "running",
            stage: "storing",
            message: "Storing analysis results...",
            coverageSummary: result.coverage,
            commitSha,
        });

        await storeParseResult(target, result);

        await updateAnalysisStage(target, {
            status: "completed",
            stage: "completed",
            message: "Analysis complete",
            coverageSummary: result.coverage,
            commitSha,
        });
    } catch (error) {
        await updateAnalysisStage(target, {
            status: "failed",
            stage: repoPath ? "storing" : "fetching",
            message: "Pipeline failed",
            errorMessage: error instanceof Error ? error.message : "Unknown error",
            commitSha: commitSha || undefined,
        });
        throw error;
    } finally {
        if (repoPath) {
            fs.rmSync(path.dirname(repoPath), { recursive: true, force: true });
        }
    }
}
