-- Cartograph schema, ported from the Supabase migrations onto plain Postgres
-- (Neon). Differences from the original, all deliberate:
--   * gen_random_uuid() instead of uuid-ossp.
--   * RLS reads app.org_id, set per transaction by lib/db.ts, instead of
--     current_org_id() pulling org out of a PostgREST JWT claim.
--   * coverage_report is gone; coverage_summary is the column actually written.
--   * No supabase_realtime publication, no anon/authenticated grants, no seed rows.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The API upserts a project by (org, repo name), so that pair has to be unique.
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_org_name ON projects (org_id, name);

CREATE TABLE IF NOT EXISTS analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    repository_url TEXT NOT NULL,
    repository_branch TEXT NOT NULL DEFAULT 'main',
    status TEXT NOT NULL DEFAULT 'pending',
    current_stage TEXT NOT NULL DEFAULT 'pending',
    stage_message TEXT NOT NULL DEFAULT 'Queued',
    commit_sha TEXT,
    coverage_summary JSONB,
    error_message TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    language TEXT,
    size_bytes INTEGER,
    loc INTEGER,
    hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS edges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    from_file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    to_file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    import_type TEXT NOT NULL,
    specifier TEXT NOT NULL,
    resolved BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS routes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    framework TEXT NOT NULL,
    route_type TEXT NOT NULL,
    method TEXT,
    path TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS explanations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    detail TEXT,
    model TEXT NOT NULL,
    prompt_hash TEXT NOT NULL,
    tokens_used INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS file_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 1.0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS insights (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    analysis_id UUID NOT NULL REFERENCES analyses(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projects_org_id ON projects (org_id);
CREATE INDEX IF NOT EXISTS idx_analyses_org_id ON analyses (org_id);
CREATE INDEX IF NOT EXISTS idx_analyses_project_id ON analyses (project_id);
CREATE INDEX IF NOT EXISTS idx_analyses_status ON analyses (status);
CREATE INDEX IF NOT EXISTS idx_analyses_created_at ON analyses (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analyses_repo_branch ON analyses (org_id, repository_url, repository_branch);
CREATE INDEX IF NOT EXISTS idx_files_analysis_id ON files (analysis_id);
CREATE INDEX IF NOT EXISTS idx_files_org_id ON files (org_id);
CREATE INDEX IF NOT EXISTS idx_files_path ON files (analysis_id, path);
CREATE INDEX IF NOT EXISTS idx_edges_analysis_id ON edges (analysis_id);
CREATE INDEX IF NOT EXISTS idx_edges_from_file_id ON edges (from_file_id);
CREATE INDEX IF NOT EXISTS idx_edges_to_file_id ON edges (to_file_id);
CREATE INDEX IF NOT EXISTS idx_edges_org_id ON edges (org_id);
CREATE INDEX IF NOT EXISTS idx_routes_analysis_id ON routes (analysis_id);
CREATE INDEX IF NOT EXISTS idx_routes_path ON routes (path);
CREATE INDEX IF NOT EXISTS idx_explanations_analysis_id ON explanations (analysis_id);
CREATE INDEX IF NOT EXISTS idx_explanations_file_id ON explanations (file_id);
CREATE INDEX IF NOT EXISTS idx_explanations_prompt_hash ON explanations (prompt_hash);
CREATE INDEX IF NOT EXISTS idx_file_roles_analysis_id ON file_roles (analysis_id);
CREATE INDEX IF NOT EXISTS idx_file_roles_file_id ON file_roles (file_id);
CREATE INDEX IF NOT EXISTS idx_insights_analysis_id ON insights (analysis_id);
CREATE INDEX IF NOT EXISTS idx_insights_kind ON insights (kind);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE files ENABLE ROW LEVEL SECURITY;
ALTER TABLE edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE explanations ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE insights ENABLE ROW LEVEL SECURITY;

-- Every table except organizations is scoped by org. The setting is transaction
-- local, so an unset app.org_id matches nothing.
CREATE POLICY organizations_member ON organizations FOR ALL TO app_rw
    USING (id = current_setting('app.org_id', true))
    WITH CHECK (id = current_setting('app.org_id', true));

CREATE POLICY projects_org ON projects FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY analyses_org ON analyses FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY files_org ON files FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY edges_org ON edges FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY routes_org ON routes FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY explanations_org ON explanations FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY file_roles_org ON file_roles FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

CREATE POLICY insights_org ON insights FOR ALL TO app_rw
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));

-- Stage changes go out over NOTIFY; the SSE route listens on that channel.
CREATE OR REPLACE FUNCTION publish_analysis_stage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    channel_name TEXT := 'analysis:' || NEW.id;
    payload JSONB;
BEGIN
    payload := jsonb_build_object(
        'analysis_id', NEW.id,
        'status', NEW.status,
        'current_stage', NEW.current_stage,
        'stage_message', NEW.stage_message,
        'coverage_summary', NEW.coverage_summary,
        'error_message', NEW.error_message,
        'updated_at', NEW.updated_at
    );
    PERFORM pg_notify(channel_name, payload::text);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_publish_analysis_stage ON analyses;
CREATE TRIGGER trigger_publish_analysis_stage
    AFTER UPDATE ON analyses
    FOR EACH ROW
    WHEN (
        OLD.status IS DISTINCT FROM NEW.status
        OR OLD.current_stage IS DISTINCT FROM NEW.current_stage
        OR OLD.stage_message IS DISTINCT FROM NEW.stage_message
        OR OLD.coverage_summary IS DISTINCT FROM NEW.coverage_summary
    )
    EXECUTE FUNCTION publish_analysis_stage();

GRANT USAGE ON SCHEMA public TO app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT EXECUTE ON FUNCTION publish_analysis_stage() TO app_rw;
