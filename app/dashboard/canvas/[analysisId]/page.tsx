"use client";

import { useState, useEffect, use } from "react";
import { CanvasShell } from "@/components/canvas-shell";
import { CoverageBanner } from "@/components/coverage-banner";
import { parseResultSchema, type ParseResult } from "@/lib/parse-result";

interface CanvasPageProps {
    params: Promise<{ analysisId: string }>;
}

export default function CanvasPage({ params }: CanvasPageProps) {
    const { analysisId } = use(params);
    const [parseResult, setParseResult] = useState<ParseResult | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [coverage, setCoverage] = useState<ParseResult["coverage"] | null>(null);

    useEffect(() => {
        async function loadParseResult() {
            if (!analysisId) return;
            
            try {
                const res = await fetch(`/api/analyses/${analysisId}`, {
  cache: 'no-store',
});
                if (!res.ok) {
                    const err = await res.json();
                    throw new Error(err.error || `Failed to load analysis: ${res.status}`);
                }
                const data = await res.json();
                const validated = parseResultSchema.parse(data);
                setParseResult(validated);
                setCoverage(validated.coverage);
            } catch (err) {
                setError(err instanceof Error ? err.message : "Unknown error");
            } finally {
                setLoading(false);
            }
        }
        loadParseResult();
    }, [analysisId]);

    if (loading) {
        return (
            <div className="flex h-full items-center justify-center bg-zinc-50 dark:bg-zinc-950">
                <div className="text-center p-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent mx-auto mb-4" />
                    <p className="text-sm text-zinc-500 dark:text-zinc-400 font-mono">Loading analysis...</p>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="flex h-full items-center justify-center bg-zinc-50 dark:bg-zinc-950">
                <div className="text-center p-8">
                    <p className="text-sm text-red-600 dark:text-red-400 font-mono mb-2">
                        Failed to load analysis
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
                        {error}
                    </p>
                </div>
            </div>
        );
    }

    if (!parseResult) {
        return null;
    }

    return (
        <div className="flex h-full flex-col bg-zinc-50 dark:bg-zinc-950">
            <CoverageBanner coverage={coverage} />
            <div className="flex-1 flex h-full w-full overflow-hidden">
                <CanvasShell parseResult={parseResult} />
            </div>
        </div>
    );
}
