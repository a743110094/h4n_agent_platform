BEGIN;

ALTER TABLE mcp_servers
    DROP CONSTRAINT mcp_servers_name_key,
    ADD COLUMN code text,
    ADD COLUMN visibility text NOT NULL DEFAULT 'public',
    ADD COLUMN owner_id text,
    ADD CONSTRAINT mcp_servers_visibility_check CHECK (visibility IN ('public','private')),
    ADD CONSTRAINT mcp_servers_private_owner_check CHECK (
        visibility <> 'private' OR (owner_id IS NOT NULL AND owner_id ~ '[^[:space:]]')
    );

-- Reserve all usable normalized names before assigning fallback codes. Prefer
-- the unchanged spelling, then the lowest UUID when multiple names normalize alike.
WITH normalized AS (
    SELECT id, name, replace(lower(name COLLATE "C"), '-', '_') AS candidate FROM mcp_servers
), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY candidate ORDER BY (name = candidate) DESC, id) AS rank
    FROM normalized WHERE candidate ~ '^[a-z0-9_]{1,40}$'
    AND candidate NOT IN ('__proto__','constructor','prototype')
)
UPDATE mcp_servers s SET code = r.candidate FROM ranked r WHERE s.id = r.id AND r.rank = 1;

DO $$
DECLARE server_id uuid; candidate text; attempt integer;
BEGIN
    FOR server_id IN SELECT id FROM mcp_servers WHERE code IS NULL ORDER BY id LOOP
        attempt := 0;
        candidate := 'mcp_' || replace(server_id::text, '-', '');
        WHILE EXISTS (SELECT 1 FROM mcp_servers WHERE code = candidate) LOOP
            attempt := attempt + 1;
            candidate := 'mcp_' || md5(server_id::text || ':' || attempt::text);
        END LOOP;
        UPDATE mcp_servers SET code = candidate WHERE id = server_id;
    END LOOP;
END $$;

ALTER TABLE mcp_servers
    ALTER COLUMN visibility SET DEFAULT 'private',
    ALTER COLUMN code SET NOT NULL,
    ADD CONSTRAINT mcp_servers_code_check CHECK (code COLLATE "C" ~ '^[a-z0-9_]{1,40}$' AND code NOT IN ('__proto__','constructor','prototype')),
    ADD CONSTRAINT mcp_servers_code_key UNIQUE (code) DEFERRABLE INITIALLY DEFERRED;

COMMIT;
