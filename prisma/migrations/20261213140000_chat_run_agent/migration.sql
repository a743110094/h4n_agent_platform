-- Session bindings can change, so they cannot backfill historical runs reliably.
ALTER TABLE "ap_cloud_task_run" ADD COLUMN "chat_agent_id" VARCHAR(128);
CREATE INDEX "idx_owner_chat_agent" ON "ap_cloud_task_run" ("username", "chat_agent_id");
