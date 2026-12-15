BEGIN;

CREATE TABLE mcp_servers (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    url text NOT NULL,
    description text,
    enabled boolean,
    exposure text,
    timeout_seconds integer CHECK (timeout_seconds BETWEEN 1 AND 600),
    headers jsonb,
    tool_exposure jsonb,
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT mcp_servers_name_key UNIQUE (name) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE mcp_catalog_revision (
    id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    version integer NOT NULL CHECK (version >= 0)
);

-- Freeze the source even when the config row does not yet exist. Keep legacy
-- writers paused through application cutover; the source remains a backup.
LOCK TABLE ap_kv IN SHARE MODE;
DO $$
DECLARE
    doc jsonb;
    n text;
    e jsonb;
    modes text[] := ARRAY['codemode','codemode-deferred','deferred','direct','hidden'];
    reserved text[] := ARRAY['prototype','constructor','__proto__','toString','toLocaleString','valueOf','hasOwnProperty','isPrototypeOf','propertyIsEnumerable','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__'];
BEGIN
    SELECT payload INTO doc FROM ap_kv
      WHERE collection = 'mcp_catalog' AND owner = '' AND id = 'config';
    IF NOT FOUND THEN
        INSERT INTO mcp_catalog_revision VALUES (1, 0);
        RETURN;
    END IF;

    IF jsonb_typeof(doc) <> 'object'
       OR doc - ARRAY['version','mcpServers'] <> '{}'::jsonb
       OR jsonb_typeof(doc->'version') IS DISTINCT FROM 'number'
       OR (doc->>'version') !~ '^[0-9]+$'
       OR jsonb_typeof(doc->'mcpServers') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Malformed legacy MCP catalog';
    END IF;
    INSERT INTO mcp_catalog_revision VALUES (1, (doc->>'version')::integer);
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(doc->'mcpServers') AS names(key)
               GROUP BY replace(key, '-', '_') HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Conflicting normalized legacy MCP names';
    END IF;

    FOR n, e IN SELECT * FROM jsonb_each(doc->'mcpServers') LOOP
        -- Test JSON types before extraction: ->> alone coerces scalars and
        -- conflates explicit JSON null with an absent optional property.
        IF n !~ '^[A-Za-z0-9_-]{1,40}$' OR replace(n, '-', '_') = ANY(reserved)
           OR jsonb_typeof(e) <> 'object'
           OR e - ARRAY['id','url','description','enabled','exposure','timeout','headers','toolExposure'] <> '{}'::jsonb
           OR jsonb_typeof(e->'id') IS DISTINCT FROM 'string'
           OR (e->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR jsonb_typeof(e->'url') IS DISTINCT FROM 'string'
           OR (e->>'url') !~ '^https://[^/@?#[:space:]]+/'
           OR (e->>'url') ~ '[[:space:][:cntrl:]#*\\]'
           OR (e ? 'description' AND (jsonb_typeof(e->'description') <> 'string' OR length(e->>'description') > 200))
           OR (e ? 'enabled' AND jsonb_typeof(e->'enabled') <> 'boolean')
           OR (e ? 'exposure' AND (jsonb_typeof(e->'exposure') <> 'string' OR NOT (e->>'exposure' = ANY(modes))))
           OR (e ? 'timeout' AND (jsonb_typeof(e->'timeout') <> 'number' OR (e->>'timeout') !~ '^[1-9][0-9]{0,2}$'))
           OR (e ? 'headers' AND jsonb_typeof(e->'headers') <> 'object')
           OR (e ? 'toolExposure' AND jsonb_typeof(e->'toolExposure') <> 'object') THEN
            RAISE EXCEPTION 'Malformed legacy MCP server';
        END IF;
        IF (SELECT count(*) FROM jsonb_each(e->'headers')) > 20 OR EXISTS (
            SELECT 1 FROM jsonb_each(e->'headers') AS h(k,v)
            WHERE k !~* '^(authorization|x-api-key)$' OR jsonb_typeof(v) <> 'string'
               OR length(v #>> '{}') > 2048 OR (v #>> '{}') = '***'
               OR (v #>> '{}') ~ '^[[:space:]]*!|[$[:cntrl:]]'
        ) OR (SELECT count(*) FROM jsonb_each(e->'toolExposure')) > 50 OR EXISTS (
            SELECT 1 FROM jsonb_each(e->'toolExposure') AS t(k,v)
            WHERE length(k) NOT BETWEEN 1 AND 100 OR k = ANY(reserved) OR k ~ '^[[:space:]]|[[:space:]]$'
               OR jsonb_typeof(v) <> 'string' OR NOT ((v #>> '{}') = ANY(modes))
        ) THEN
            RAISE EXCEPTION 'Malformed legacy MCP server options';
        END IF;
        IF (e->>'timeout')::integer > 600 THEN
            RAISE EXCEPTION 'Malformed legacy MCP timeout';
        END IF;
        INSERT INTO mcp_servers (id, name, url, description, enabled, exposure, timeout_seconds, headers, tool_exposure)
        VALUES ((e->>'id')::uuid, n, e->>'url', e->>'description', (e->>'enabled')::boolean,
                e->>'exposure', (e->>'timeout')::integer, e->'headers', e->'toolExposure');
    END LOOP;
END $$;

COMMIT;
