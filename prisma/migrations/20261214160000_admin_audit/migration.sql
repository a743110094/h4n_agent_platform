-- 管理操作审计台账（新表）与任务运行审计所需的四列。
--
-- 两半合成一个迁移，因为它们是同一次需求的两面，且都只增不改：
--   1. ap_admin_audit_operation —— 账号 / 分组的成功变更，每次一行
--   2. ap_cloud_task_run 增列 —— 任务类别 / 任务 id / 任务名 / 触发者
--
-- 后四列**全部可空且无默认值**：既有行是老数据（那时没有"任务"这个概念，
-- 只有定时任务的来源标记），把它们填成 scheduled 之类的猜测值等于伪造历史。
-- 审计视图用 "task_type IS NOT NULL" 做判据，老行自然不出现在任务运行列表里。

-- CreateTable
CREATE TABLE "ap_admin_audit_operation" (
    "id" BIGSERIAL NOT NULL,
    "operator_id" VARCHAR(64) NOT NULL,
    "operator_name" VARCHAR(128) NOT NULL,
    "object_type" VARCHAR(32) NOT NULL,
    "object_id" VARCHAR(128) NOT NULL,
    "object_name" VARCHAR(255) NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "result" VARCHAR(16) NOT NULL DEFAULT 'success',
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ap_admin_audit_operation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_admin_audit_created" ON "ap_admin_audit_operation"("created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_admin_audit_operator" ON "ap_admin_audit_operation"("operator_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_admin_audit_object" ON "ap_admin_audit_operation"("object_type", "object_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_admin_audit_action" ON "ap_admin_audit_operation"("action", "created_at" DESC);

-- AlterTable
ALTER TABLE "ap_cloud_task_run"
  ADD COLUMN "task_type" VARCHAR(16),
  ADD COLUMN "task_id" VARCHAR(64),
  ADD COLUMN "task_name" VARCHAR(255),
  ADD COLUMN "triggered_by" VARCHAR(64);

-- CreateIndex
CREATE INDEX "idx_task_type_started" ON "ap_cloud_task_run"("task_type", "started_at" DESC);

-- CreateIndex
CREATE INDEX "idx_task_id_started" ON "ap_cloud_task_run"("task_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "idx_status_started" ON "ap_cloud_task_run"("status", "started_at" DESC);
