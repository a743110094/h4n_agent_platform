CREATE TABLE "ap_audit_event" (
  "id" BIGSERIAL NOT NULL,
  "actor" VARCHAR(64),
  "action" VARCHAR(64) NOT NULL,
  "target" VARCHAR(128),
  "result" VARCHAR(16) NOT NULL,
  "ip_address" VARCHAR(128),
  "request_id" VARCHAR(64),
  "trace_id" VARCHAR(128),
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ap_audit_event_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_audit_created" ON "ap_audit_event"("created_at");
CREATE INDEX "idx_audit_actor_created" ON "ap_audit_event"("actor", "created_at");
CREATE INDEX "idx_audit_action_created" ON "ap_audit_event"("action", "created_at");
CREATE INDEX "idx_audit_request" ON "ap_audit_event"("request_id");
