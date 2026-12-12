-- 会话绑定的 agent 与它当时那一版。
--
-- 两列一起加而不是只加 agent_id：
--
--   agent_id       会话挑的那个 agent；空串 = 通用 agent（今天的行为）
--   agent_version  建/换 agent 时那一版的版本号
--
-- 版本号必须跟着会话走，否则 agent 改一版，所有引用它的老会话会**静默**变成
-- 新角色 —— 而用户只是编辑了一下提示，回头看历史对话的语气已经对不上了。
--
-- agent 本体与它的历史版本住在 ap_kv（collection=agents / agent_versions），
-- 与项目元信息同一个原语：都是"按 id 存取的小 JSON"，没有独立的查询需求。
-- 见 src/agents/store.js 的文件头。
ALTER TABLE "ap_cloud_session" ADD COLUMN     "agent_id" VARCHAR(64) NOT NULL DEFAULT '',
ADD COLUMN     "agent_version" INTEGER NOT NULL DEFAULT 0;
