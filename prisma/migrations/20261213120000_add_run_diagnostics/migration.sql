ALTER TABLE "ap_cloud_task_run" ADD COLUMN "trace_id" VARCHAR(128);

CREATE TABLE "ap_run_event" (
  "run_id" VARCHAR(64) NOT NULL REFERENCES "ap_cloud_task_run"("run_id") ON DELETE CASCADE ON UPDATE CASCADE,
  "seq" BIGSERIAL NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "source" VARCHAR(32) NOT NULL,
  "event_type" VARCHAR(64) NOT NULL,
  "details" JSONB NOT NULL,
  PRIMARY KEY ("run_id", "seq")
);
CREATE INDEX "idx_run_event_expiry" ON "ap_run_event"("occurred_at");
