"use client";

import { useState, useEffect } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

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

const STAGE_ORDER: Array<{ key: string; label: string }> = [
    { key: "fetching", label: "Fetching repository" },
    { key: "selecting", label: "Selecting files" },
    { key: "parsing", label: "Parsing code" },
    { key: "storing", label: "Storing results" },
    { key: "completed", label: "Complete" },
];

export default function ProgressPage({ params }: { params: Promise<{ analysisId: string }> }) {
    const [analysis, setAnalysis] = useState<AnalysisProgress | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    useEffect(() => {
        let mounted = true;
        let channel: ReturnType<typeof createBrowserClient>["channel"] | null = null;

        async function loadAnalysis() {
            try {
                const { analysisId } = await params;
                const supabase = createBrowserClient(supabaseUrl, supabaseKey);

                // Initial fetch
                const { data, error: fetchError } = await supabase
                    .from("analyses")
                    .select("*")
                    .eq("id", analysisId)
                    .single();

                if (fetchError || !data) {
                    throw new Error(fetchError?.message || "Analysis not found");
                }

                if (mounted) {
                    setAnalysis(data as AnalysisProgress);
                    setLoading(false);
                }

                // Subscribe to realtime updates
                channel = supabase
                    .channel(`analysis:${analysisId}`)
                    .on(
                        "postgres_changes",
                        {
                            event: "UPDATE",
                            schema: "public",
                            table: "analyses",
                            filter: `id=eq.${analysisId}`,
                        },
                        (payload) => {
                            if (mounted) {
                                setAnalysis(payload.new as AnalysisProgress);
                                // Navigate to canvas on completion
                                if (payload.new.status === "completed") {
                                    setTimeout(() => {
                                        router.push(`/dashboard/canvas/${analysisId}`);
                                    }, 1500);
                                }
                            }
                        }
                    )
                    .subscribe();

            } catch (err) {
                if (mounted) {
                    setError(err instanceof Error ? err.message : "Failed to load analysis");
                    setLoading(false);
                }
            }
        }

        loadAnalysis();

        return () => {
            mounted = false;
            if (channel) {
                supabaseUrl && channel.unsubscribe();
            }
        };
    }, [params, router]);

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950">
                <div className="text-center p-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent mx-auto mb-4" />
                    <p className="text-sm text-zinc-500 dark:text-zinc-400 font-mono">Loading...</p>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="flex h-screen items-center justify-center bg-zinc-50 dark:bg-zinc-950">
                <div className="text-center p-8">
                    <p className="text-sm text-red-600 dark:text-red-400 font-mono mb-2">Failed to load</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">{error}</p>
                </div>
            </div>
        );
    }

    if (!analysis) {
        return null;
    }

    const currentStageIndex = STAGE_ORDER.findIndex(s => s.key === analysis.current_stage);
    const progress = analysis.status === "completed" ? 100 : 
        analysis.status === "failed" ? 0 : 
        Math.max(10, (currentStageIndex / (STAGE_ORDER.length - 1)) * 100);

    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr);
        return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
    };

    return (
        <div className="flex h-screen flex-col bg-zinc-50 dark:bg-zinc-950">
            {/* Header */}
            <header className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-6 py-4">
                <div className="max-w-4xl mx-auto flex items-center justify-between">
                    <div>
                        <h1 className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider font-mono mb-1">
                            Analysis Progress
                        </h1>
                        <p className="text-sm font-mono text-zinc-900 dark:text-zinc-100 truncate max-w-md">
                            {analysis.repository_url.split("/").slice(-2).join("/")} @{analysis.repository_branch}
                        </p>
                    </div>
                    <div className="text-right">
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                            Updated {formatDate(analysis.updated_at)}
                        </p>
                        {analysis.commit_sha && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-1">
                                Commit {analysis.commit_sha.slice(0, 8)}
                            </p>
                        )}
                    </div>
                </div>
            </header>

            {/* Progress Bar */}
            <div className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-6 py-3">
                <div className="max-w-4xl mx-auto">
                    <div className="h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                        <div
                            className={`h-full transition-all duration-500 ${
                                analysis.status === "failed" ? "bg-red-500" : "bg-blue-500"
                            }`}
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                </div>
            </div>

            {/* Stages */}
            <main className="flex-1 overflow-y-auto px-6 py-6">
                <div className="max-w-4xl mx-auto space-y-4">
                    {STAGE_ORDER.map((stage, index) => {
                        const isCurrent = stage.key === analysis.current_stage;
                        const isCompleted = analysis.status === "completed" || 
                            (analysis.status === "running" && index < currentStageIndex) ||
                            (analysis.status === "failed" && index < currentStageIndex);
                        const isFailed = analysis.status === "failed" && index === currentStageIndex;

                        return (
                            <div
                                key={stage.key}
                                className={`flex items-start gap-4 p-4 rounded border transition-colors ${
                                    isCurrent ? "bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800" :
                                    isFailed ? "bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800" :
                                    isCompleted ? "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800" :
                                    "bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800"
                                }`}
                            >
                                <div className="flex-shrink-0 w-10 h-10 rounded-full flex items-center justify-center font-mono text-xs">
                                    {isCompleted ? (
                                        <svg className="w-5 h-5 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                        </svg>
                                    ) : isFailed ? (
                                        <svg className="w-5 h-5 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    ) : isCurrent ? (
                                        <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                                    ) : (
                                        <span className="text-zinc-400 dark:text-zinc-600">{index + 1}</span>
                                    )}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className={`font-mono text-sm ${isCurrent ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500 dark:text-zinc-400"}`}>
                                        {stage.label}
                                    </p>
                                    {isCurrent && analysis.stage_message && (
                                        <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono mt-1 truncate">
                                            {analysis.stage_message}
                                        </p>
                                    )}
                                </div>
                                {isCurrent && (
                                    <div className="flex-shrink-0 w-8 h-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
                                )}
                            </div>
                        );
                    })}

                    {/* Coverage banner (shown when parsing complete) */}
                    {analysis.coverage_summary && analysis.status !== "pending" && (
                        <div className="p-4 rounded border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20">
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider font-mono">
                                    Coverage
                                </span>
                                <span className="text-xs font-mono text-amber-700 dark:text-amber-300">
                                    {analysis.coverage_summary.resolved}/{analysis.coverage_summary.totalImports} resolved ({(analysis.coverage_summary.totalImports > 0 ? ((analysis.coverage_summary.resolved / analysis.coverage_summary.totalImports) * 100).toFixed(1) : "0")}%)
                                </span>
                            </div>
                            <div className="flex gap-4 text-xs font-mono text-zinc-500 dark:text-zinc-400">
                                <span>External: {analysis.coverage_summary.external}</span>
                                <span>Unresolved: {analysis.coverage_summary.unresolved}</span>
                            </div>
                        </div>
                    )}

                    {/* Error message */}
                    {analysis.error_message && (
                        <div className="p-4 rounded border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20">
                            <p className="text-xs font-semibold text-red-700 dark:text-red-300 font-mono mb-1">Error</p>
                            <p className="text-xs text-red-600 dark:text-red-400 font-mono">{analysis.error_message}</p>
                        </div>
                    )}

                    {/* Redirect message */}
                    {analysis.status === "completed" && (
                        <div className="p-4 text-center">
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                                Redirecting to map...
                            </p>
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
}