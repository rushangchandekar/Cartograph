-- Phase 7 — Pipeline: realtime channels, stages, coverage, commit tracking
-- Adds per-analysis realtime channels, stage tracking, commit SHA, coverage summary

-- Enable realtime for analyses table (for live progress)
ALTER PUBLICATION supabase_realtime ADD TABLE analyses;

-- Add commit_sha and coverage_summary to analyses
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS commit_sha TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS coverage_summary JSONB;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS current_stage TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS stage_message TEXT;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE analyses ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

-- Index for finding existing analysis by repo
CREATE INDEX IF NOT EXISTS idx_analyses_repo_branch ON analyses(org_id, repository_url, repository_branch);

-- Create trigger function to publish stage changes to realtime channel
CREATE OR REPLACE FUNCTION publish_analysis_stage()
RETURNS TRIGGER AS $$
DECLARE
    channel_name TEXT;
    payload JSONB;
BEGIN
    -- Channel name pattern: analysis:{analysis_id}
    channel_name := 'analysis:' || NEW.id;

    -- Build payload with only stage info (not whole row)
    payload := jsonb_build_object(
        'analysis_id', NEW.id,
        'status', NEW.status,
        'stage', NEW.current_stage,
        'message', NEW.stage_message,
        'coverage_summary', NEW.coverage_summary,
        'error_message', NEW.error_message,
        'updated_at', NEW.updated_at
    );

    -- Publish to the channel
    PERFORM pg_notify(channel_name, payload::text);

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Trigger on analyses table for stage changes
DROP TRIGGER IF EXISTS trigger_publish_analysis_stage ON analyses;
CREATE TRIGGER trigger_publish_analysis_stage
    AFTER UPDATE ON analyses
    FOR EACH ROW
    WHEN (OLD.status IS DISTINCT FROM NEW.status
          OR OLD.current_stage IS DISTINCT FROM NEW.current_stage
          OR OLD.stage_message IS DISTINCT FROM NEW.stage_message
          OR OLD.coverage_summary IS DISTINCT FROM NEW.coverage_summary)
    EXECUTE FUNCTION publish_analysis_stage();

-- Grant permissions
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;