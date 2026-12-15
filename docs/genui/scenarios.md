# GenUI 三个真实场景（P2 落地说明）

本文记录 P2 场景的**真实资产与字段来源**，与 `docs/genui/tech-contract.md` 配套。
端到端验收用例在 `test/genui-scenarios.test.js`（真 pi AgentSession + 真 run-service + 真 HTTP 路由 + 真 Artifact store）。

## 1. 带 `ui.schema.json` 的内置技能

`builtin-skills/` 下只有 `skill-author` 声明了 `ui.schema.json`；`cloud-browser` 保持无声明，用来证明 legacy 兼容。

### `builtin-skills/skill-author/ui.schema.json`

字段全部来自 `builtin-skills/skill-author/SKILL.md` 的「步骤 0：需求澄清」与「name 命名规则」，不是演示编造的：

| 字段 | 类型/约束 | 推导依据（SKILL.md 行号） |
|---|---|---|
| `name` | string，`^[a-z0-9][a-z0-9-]{0,62}$`，≤63 | L74-82：`name` 命名规则（小写字母/数字/连字符、首字符字母数字、≤63、动词起头） |
| `trigger` | string，2–120 | L42：「你希望在对话中说哪句话时触发这个 skill？比如『查一下昨天收到的邮件』……」 |
| `outputFormat` | enum：「纯文本摘要」「表格」「写入文件」 | L43：「输出应该是什么形式？纯文本摘要、表格，还是写入到某个文件？」 |
| `dynamicParams` | string，≤200，非必填 | L44：「有没有动态参数（日期、关键词等）？默认值是什么？」 |

- 根：`type:"object"`、`additionalProperties:false`、`properties`、`required: ["name","trigger","outputFormat"]`。
- 只含 scalar（string / enum），不含 password/token/key/secret 类字段。

### 其余内置技能

- `builtin-skills/cloud-browser/`：**没有** `ui.schema.json`。`render_ui({kind:"skill-params", skillName:"cloud-browser"})` 返回 `skill_has_no_ui_schema`，模型按原路径继续；`test/genui-scenarios.test.js`「场景 2 legacy」断言不产生 genui 帧、历史无卡片。

## 2. 端到端用例与场景对应

| 场景 | 用例 | 覆盖链路 |
|---|---|---|
| 1 clarification | `场景 1 clarification` | render_ui 展示澄清字段 → genui 帧 → 历史 pending → 提交 `genuiAnswer` → 下一轮模型读到 values 并调 `task_plan` 继续 → 历史 submitted |
| 2 skill-params | `场景 2 skill-params` + `场景 2 legacy` | `skill-author` 字段来自 `ui.schema.json` → 提交 → 下一轮模型按 values 调 `bash` 执行技能路径；legacy 无声明技能不产生表单 |
| 3 artifact-config | `场景 3 artifact-config` + `取消：不生成作品…` | 配置表单 → 同轮 `artifact.create` 被 `genui_confirmation_pending` 拦 → 提交确认后 create 成功、write 产出 v2（版本化）、跨用户 404；取消不落库、无新卡、模型收到 cancelled 控制项 |
| 准入失败不吞提交 | `并发槽满时提交…` / `并发同一用户配额满…` | 槽满提交返回 429 `run_busy`，交互保持 pending、可重试，成功只执行一次 |
| 状态守卫 | `未知/缺省 status 不回落 pending` | 存储出现未知状态时历史输出 `invalidated`，提交被 409 拒绝 |
| 历史重放 | `历史接口：提交后 submitted…` | 两次 `GET /v1/sessions/:key` 结果一致（除 requestId）、不消费交互；`submittedValues` 截断 ≤200 字符 |

## 3. 可用性检查（系统提示与工具描述）

- `src/genui/prompt.js` 的 `genuiSystemPrompt()` 已补充**何时**用三种 kind：
  - `clarification`：需求有歧义/缺关键信息，用户能一两次点选补齐；
  - `skill-params`：要用技能但缺输入参数且该技能声明了 `ui.schema.json`（传 skillName，不传 fields），无声明时按原方式继续；
  - `artifact-config`：准备用 artifact 创建作品前先确认配置，确认前不要 `artifact.create`。
  - 同时提醒：只问真正阻塞任务的信息、不要重复展示同一表单、解释 `genuiAnswer` 的提交/取消 JSON 协议。
- `src/tools/genui.js` 的 `DESCRIPTION` 与 prompt 一致（kind 说明、字段白名单、禁止凭据字段、skill-params 禁止传 fields、artifact-config 确认前不 create）。
- 工具 schema 修正：`render_ui` 的 `fields[].required` 只保留 `name`（由 JSON Schema 层强制），否则 `artifact-config` 只允许 `name/default/enum` 的入参会在 pi 的工具参数校验阶段就被拒，模型根本无法调用。
