import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { withOrgScope } from "@/lib/db";
import styles from "./dashboard.module.css";

interface AnalysisRow {
    id: string;
    repository_url: string;
    repository_branch: string;
    status: string;
    error_message: string | null;
    started_at: string | null;
    completed_at: string | null;
    created_at: string;
    current_stage: string | null;
    stage_message: string | null;
    project_name: string | null;
    is_stale: boolean;
}

export default async function Dashboard() {
    const { userId, orgId, orgRole } = await auth();

    if (!userId) {
        redirect("/sign-in");
    }

    if (!orgId) {
        redirect("/select-org");
    }

    const { clerkClient } = await import("@clerk/nextjs/server");
    const client = await clerkClient();
    const organization = orgId ? await client.organizations.getOrganization({ organizationId: orgId }) : null;

    const analyses = await withOrgScope(orgId, userId, async (db) => {
        const result = await db.query<AnalysisRow>(
            `SELECT a.id, a.repository_url, a.repository_branch, a.status, a.error_message,
                    a.started_at, a.completed_at, a.created_at, a.current_stage, a.stage_message,
                    p.name AS project_name,
                    COALESCE(a.status IN ('pending', 'running')
                      AND a.started_at < NOW() - INTERVAL '5 minutes', false) AS is_stale
               FROM analyses a
               LEFT JOIN projects p ON p.id = a.project_id
              ORDER BY a.created_at DESC
              LIMIT 50`,
        );
        return result.rows;
    });

    return (
        <div className={styles.container}>
            <header className={styles.header}>
                <h1 className={styles.title}>Dashboard</h1>
                <div className={styles.orgBadge}>
                    <span className={styles.orgLabel}>Org</span>
                    <span className={styles.orgValue}>{organization?.name ?? orgId}</span>
                    <span className={styles.orgRole}>{orgRole}</span>
                </div>
            </header>

            <section className={styles.submitSection} aria-label="Submit repository">
                <form className={styles.submitForm} action="/api/analyses" method="POST">
                    <div className={styles.submitRow}>
                        <label htmlFor="repo-url" className={styles.submitLabel}>
                            Repository URL
                        </label>
                        <input
                            id="repo-url"
                            name="repository_url"
                            type="url"
                            className={styles.submitInput}
                            placeholder="https://github.com/owner/repo"
                            required
                            pattern="https://github\.com/.+/.+"
                        />
                        <button type="submit" className={styles.submitButton}>
                            Analyse
                        </button>
                    </div>
                    <p className={styles.submitHint}>
                        Public GitHub repositories only. Branch defaults to <code>main</code>.
                    </p>
                </form>
            </section>

            {analyses.length === 0 ? (
                <div className={styles.emptyState}>
                    <svg className={styles.emptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                        <path d="M9 12h6M9 16h6M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1-2-2z" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M9 8v8M15 8v8" strokeLinecap="round" />
                    </svg>
                    <h2 className={styles.emptyTitle}>No analyses</h2>
                    <p className={styles.emptyDesc}>
                        Your team has not run any repository analyses yet.
                        <br />
                        <span className={styles.emptyHint}>Submit a repository URL above to create your first analysis.</span>
                    </p>
                </div>
            ) : (
                <div className={styles.list} role="list">
                    {analyses.map((analysis) => (
                        <AnalysisCard key={analysis.id} analysis={analysis} />
                    ))}
                </div>
            )}
        </div>
    );
}

function AnalysisCard({ analysis }: { analysis: AnalysisRow }) {
    const repoName = analysis.repository_url.split("/").slice(-2).join("/");
    const projectName = analysis.project_name ?? "—";

    const formatRelative = (dateStr: string | null) => {
        if (!dateStr) return "—";
        const d = new Date(dateStr);
        const now = new Date();
        const diffMs = now.getTime() - d.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);
        if (diffMins < 1) return "now";
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        return `${diffDays}d ago`;
    };

    const isRunning = analysis.status === "running" || analysis.status === "pending";
    // Whether a run is stale is the database's judgement, made in the same read
    // as the row, so the card does no clock arithmetic of its own.
    const isStale = analysis.is_stale;

    // Link to progress page for running/pending, canvas for completed
    const linkHref = isRunning ? `/dashboard/progress/${analysis.id}` : `/dashboard/canvas/${analysis.id}`;
    const linkLabel = isRunning ? "View progress" : "View map";

    const canReRun = analysis.status === "completed" || analysis.status === "failed";

    const statusClass = `${styles.status} ${styles[analysis.status]}${isStale ? ` ${styles.stale}` : ""}`;

    return (
        <article className={styles.card} role="listitem">
            <div className={styles.cardMain}>
                <div className={styles.repoRow}>
                    <a
                        href={linkHref}
                        className={styles.repoLink}
                        aria-label={`${linkLabel} for ${repoName}`}
                    >
                        <span className={styles.repoName}>{repoName}</span>
                        <span className={styles.branch}>@{analysis.repository_branch}</span>
                    </a>
                    <span className={statusClass}>
                        {analysis.status}{isStale && " (stale)"}
                    </span>
                </div>
                <div className={styles.metaRow}>
                    <span className={styles.metaItem}>
                        <span className={styles.metaLabel}>Project</span>
                        <span className={styles.metaValue}>{projectName}</span>
                    </span>
                    <span className={styles.metaItem}>
                        <span className={styles.metaLabel}>Created</span>
                        <time className={styles.metaValue} dateTime={analysis.created_at}>
                            {formatRelative(analysis.created_at)}
                        </time>
                    </span>
                    {analysis.started_at && (
                        <span className={styles.metaItem}>
                            <span className={styles.metaLabel}>Started</span>
                            <time className={styles.metaValue} dateTime={analysis.started_at}>
                                {formatRelative(analysis.started_at)}
                            </time>
                        </span>
                    )}
                    {analysis.completed_at && (
                        <span className={styles.metaItem}>
                            <span className={styles.metaLabel}>Completed</span>
                            <time className={styles.metaValue} dateTime={analysis.completed_at}>
                                {formatRelative(analysis.completed_at)}
                            </time>
                        </span>
                    )}
                    {analysis.current_stage && isRunning && (
                        <span className={styles.metaItem}>
                            <span className={styles.metaLabel}>Stage</span>
                            <span className={styles.metaValue}>{analysis.stage_message || analysis.current_stage}</span>
                        </span>
                    )}
                    {analysis.error_message && (
                        <span className={styles.metaItem} style={{ gridColumn: "1 / -1" }}>
                            <span className={styles.errorLabel}>Error</span>
                            <span className={styles.errorValue}>{analysis.error_message}</span>
                        </span>
                    )}
                </div>
            </div>
            {canReRun && (
                <form action={`/api/analyses/${analysis.id}/rerun`} method="POST" className={styles.rerunForm}>
                    <button type="submit" className={styles.rerunButton}>
                        Re-analyse
                    </button>
                </form>
            )}
        </article>
    );
}
