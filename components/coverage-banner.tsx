"use client";

import type { CoverageReport } from "@/lib/parse-result";

interface CoverageBannerProps {
    coverage: CoverageReport | null;
}

export function CoverageBanner({ coverage }: CoverageBannerProps) {
    if (!coverage || coverage.totalImports === 0) {
        return null;
    }

    const resolvedPct = coverage.totalImports > 0
        ? ((coverage.resolved / coverage.totalImports) * 100).toFixed(1)
        : "0.0";

    const isLowCoverage = coverage.totalImports > 0 && (coverage.resolved / coverage.totalImports) < 0.95;

    return (
        <div
            className={`border-b px-4 py-2 text-xs font-mono ${
                isLowCoverage
                    ? "bg-amber-50 dark:bg-amber-900/30 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300"
                    : "bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800 text-green-700 dark:text-green-300"
            }`}
            role="status"
            aria-live="polite"
        >
            <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
                <span>
                    Coverage: <strong>{resolvedPct}%</strong> ({coverage.resolved}/{coverage.totalImports} resolved)
                </span>
                <span>
                    External: {coverage.external}
                </span>
                {coverage.unresolved > 0 && (
                    <span className={isLowCoverage ? "font-semibold" : ""}>
                        Unresolved: {coverage.unresolved}
                    </span>
                )}
                {isLowCoverage && (
                    <span className="ml-auto px-2 py-0.5 bg-amber-100 dark:bg-amber-900 rounded text-[10px] font-mono">
                        Partial graph
                    </span>
                )}
            </div>
        </div>
    );
}