-- Fix current_org_id() to read org_id from PostgREST's JSON request.jwt.claims
CREATE OR REPLACE FUNCTION current_org_id() RETURNS TEXT AS $$
BEGIN
    RETURN COALESCE(
        NULLIF(current_setting('request.jwt.claims', TRUE), '')::jsonb ->> 'org_id',
        NULLIF(current_setting('request.jwt.claims.org_id', TRUE), ''),
        NULLIF(current_setting('request.jwt.claims.org.id', TRUE), ''),
        ''
    );
EXCEPTION WHEN OTHERS THEN
    RETURN '';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
