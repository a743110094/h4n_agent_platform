CREATE TABLE "system_settings_revision" (
    "id" INTEGER NOT NULL DEFAULT 1 CHECK ("id" = 1),
    "version" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "system_settings_revision_pkey" PRIMARY KEY ("id")
);

INSERT INTO "system_settings_revision" ("id") VALUES (1);

-- 后台和直连 SQL 使用同一种事务版本；回滚配置变更也会回滚版本。
CREATE FUNCTION bump_system_settings_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE "system_settings_revision" SET "version" = "version" + 1 WHERE "id" = 1;
    RETURN NULL;
END;
$$;

CREATE TRIGGER system_settings_revision_changed
AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "system_settings"
FOR EACH STATEMENT EXECUTE FUNCTION bump_system_settings_revision();