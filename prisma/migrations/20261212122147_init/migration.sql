-- CreateTable
CREATE TABLE "ap_kv" (
    "collection" VARCHAR(32) NOT NULL,
    "owner" VARCHAR(64) NOT NULL,
    "id" VARCHAR(128) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_kv_pkey" PRIMARY KEY ("collection","owner","id")
);

-- CreateTable
CREATE TABLE "ap_doc" (
    "username" VARCHAR(64) NOT NULL,
    "scope" VARCHAR(64) NOT NULL DEFAULT '',
    "kind" VARCHAR(16) NOT NULL DEFAULT 'memory',
    "content" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_doc_pkey" PRIMARY KEY ("username","kind","scope")
);

-- CreateTable
CREATE TABLE "ap_artifact_file" (
    "username" VARCHAR(64) NOT NULL,
    "artifact_id" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "path" VARCHAR(255) NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_artifact_file_pkey" PRIMARY KEY ("username","artifact_id","version","path")
);

-- CreateTable
CREATE TABLE "ap_usage" (
    "id" BIGSERIAL NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "run_id" VARCHAR(64) NOT NULL,
    "source" VARCHAR(32) NOT NULL DEFAULT 'web',
    "model_id" VARCHAR(128) NOT NULL DEFAULT '',
    "input_tokens" BIGINT NOT NULL DEFAULT 0,
    "output_tokens" BIGINT NOT NULL DEFAULT 0,
    "cache_read_tokens" BIGINT NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ap_cloud_session" (
    "username" VARCHAR(64) NOT NULL,
    "session_key" VARCHAR(128) NOT NULL,
    "session_id" VARCHAR(64) NOT NULL,
    "title" VARCHAR(255),
    "entry_count" INTEGER NOT NULL DEFAULT 0,
    "project_id" VARCHAR(64) NOT NULL DEFAULT '',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_cloud_session_pkey" PRIMARY KEY ("username","session_key")
);

-- CreateTable
CREATE TABLE "ap_cloud_session_entry" (
    "id" BIGSERIAL NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "session_key" VARCHAR(128) NOT NULL,
    "seq" INTEGER NOT NULL,
    "payload" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_cloud_session_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ap_cloud_task_run" (
    "run_id" VARCHAR(64) NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "session_key" VARCHAR(128) NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "schedule_id" VARCHAR(64),
    "idempotency_key" VARCHAR(128),
    "status" VARCHAR(24) NOT NULL,
    "model_id" VARCHAR(128),
    "error_code" VARCHAR(64),
    "error_message" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "ap_cloud_task_run_pkey" PRIMARY KEY ("run_id")
);

-- CreateIndex
CREATE INDEX "idx_collection_owner" ON "ap_kv"("collection", "owner");

-- CreateIndex
CREATE UNIQUE INDEX "uk_run" ON "ap_usage"("run_id");

-- CreateIndex
CREATE INDEX "idx_created" ON "ap_usage"("created_at");

-- CreateIndex
CREATE INDEX "idx_username_created" ON "ap_usage"("username", "created_at");

-- CreateIndex
CREATE INDEX "idx_username_updated" ON "ap_cloud_session"("username", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "idx_username_project" ON "ap_cloud_session"("username", "project_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "idx_username_session" ON "ap_cloud_session_entry"("username", "session_key", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "uk_session_seq" ON "ap_cloud_session_entry"("username", "session_key", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "uk_idempotency" ON "ap_cloud_task_run"("idempotency_key");

-- CreateIndex
CREATE INDEX "idx_username_started" ON "ap_cloud_task_run"("username", "started_at" DESC);

-- CreateIndex
CREATE INDEX "idx_schedule" ON "ap_cloud_task_run"("schedule_id", "started_at" DESC);
