"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import styles from "../progress.module.css";

interface AnalysisProgress {
    id: string;
    status: "pending" | "running" | "completed" | "failed";
    current_stage: string;
    stage_message: string;
    coverage_summary: {
        totalImports: number;
        resolved: number;
        external: number;
        unresolved: number;
        unresolvedByReason: Record<string, number>;
    } | null;
    error_message: string | null;
    commit_sha: string | null;
    updated_at: string;
    repository_url: string;
    repository_branch: string;
}

// The stage names the pipeline writes, in order. "pending" and "failed" are
// states, not stages, so they are not rows here.
const STAGES = ["fetching", "selecting", "parsing", "storing", "completed"];

export default function ProgressPage({ params }: { params: Promise<{ analysisId: string }> }) {
    const [analysis, setAnalysis] = useState<AnalysisProgress | null>(null);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    useEffect(() => {
        let mounted = true;
        let source: EventSource | null = null;
        let redirectTimer: ReturnType<typeof setTimeout> | null = null;

        async function loadAnalysis() {
            try {
                const { analysisId } = await params;

                // Same URL, changing answer: a cached read would stall the page.
                const response = await fetch(`/api/analyses/${analysisId}/status`, { cache: "no-store" });
                if (!response.ok) {
                    throw new Error((await response.json().catch(() => null))?.error || "Analysis not found");
                }
                const initial = (await response.json()) as AnalysisProgress;

                if (mounted) {
                    setAnalysis(initial);
                    // Opened on an analysis that already finished: still land on the map.
                    if (initial.status === "completed") {
                        redirectTimer = setTimeout(() => router.push(`/dashboard/canvas/${analysisId}`), 1500);
                    }
                }

                // Stage updates arrive from the DB trigger over SSE.
                source = new EventSource(`/api/analyses/${analysisId}/events`);
                source.onmessage = (event) => {
                    if (!mounted) return;
                    const update = JSON.parse(event.data) as Partial<AnalysisProgress>;
                    setAnalysis((previous) => (previous ? { ...previous, ...update } : previous));
                    if (update.status === "completed") {
                        redirectTimer = setTimeout(() => router.push(`/dashboard/canvas/${analysisId}`), 1500);
                    }
                };
                source.onerror = () => {
                    if (mounted) setError("Progress stream lost. Reload to see the latest state.");
                };
            } catch (err) {
                if (mounted) setError(err instanceof Error ? err.message : "Failed to load analysis");
            }
        }

        loadAnalysis();

        return () => {
            mounted = false;
            if (redirectTimer) clearTimeout(redirectTimer);
            source?.close();
        };
    }, [params, router]);

    if (!analysis) {
        return <div className={styles.centered}>{error ? `Failed to load: ${error}` : "Loading..."}</div>;
    }

    const currentIndex = STAGES.indexOf(analysis.current_stage);
    const failed = analysis.status === "failed";
    const repo = analysis.repository_url.split("/").slice(-2).join("/");

    return (
        <div className={styles.page}>
            <header className={styles.header}>
                <div>
                    <div className={styles.kicker}>
                        {analysis.status === "pending" ? "queued" : analysis.status}
                        {analysis.commit_sha && ` · commit ${analysis.commit_sha.slice(0, 8)}`}
                    </div>
                    <div className={styles.repo}>
                        {repo} @{analysis.repository_branch}
                    </div>
                </div>
                <div className={styles.stamp}>
                    {new Date(analysis.updated_at).toLocaleTimeString([], { hour12: false })}
                    {error && <> · {error}</>}
                </div>
            </header>

            <main className={styles.main}>
                <div className={styles.list}>
                    {STAGES.map((stage, index) => {
                        const isCurrent = index === currentIndex;
                        const isFailed = failed && isCurrent;
                        const isDone = !failed && (analysis.status === "completed" || index < currentIndex);
                        const isRunning = isCurrent && analysis.status === "running";

                        const row = [styles.stage];
                        const marker = [styles.marker];
                        if (isFailed) {
                            row.push(styles.stageFailed);
                            marker.push(styles.markerFailed);
                        } else if (isRunning) {
                            row.push(styles.stageRunning);
                            marker.push(styles.markerRunning);
                        } else if (isDone) {
                            row.push(styles.stageCompleted);
                            marker.push(styles.markerCompleted);
                        }

                        const message = isFailed ? analysis.error_message : isRunning ? analysis.stage_message : null;

                        return (
                            <div key={stage} className={row.join(" ")}>
                                <span className={marker.join(" ")} aria-hidden="true">
                                    {isFailed ? "x" : isDone ? "+" : isRunning ? ">" : "·"}
                                </span>
                                <span className={styles.label}>
                                    {stage}
                                    {message && <span className={styles.message}>{message}</span>}
                                </span>
                            </div>
                        );
                    })}
                </div>

                {analysis.coverage_summary && (
                    <div className={`${styles.notice} ${styles.noticeCoverage}`}>
                        coverage: {analysis.coverage_summary.resolved}/{analysis.coverage_summary.totalImports} imports
                        resolved · {analysis.coverage_summary.external} external ·{" "}
                        {analysis.coverage_summary.unresolved} unresolved
                    </div>
                )}

                {analysis.status === "completed" && (
                    <div className={styles.notice}>Opening the map...</div>
                )}
            </main>
        </div>
    );
}
