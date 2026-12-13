# AGENTS.md

本项目的所有需求开发，必须遵守下面的流程。**任何一条不满足，先停下来问，不要直接改代码。**

## 1. 分支：必须从 develop 拉

每个需求开始前，只做这一种开分支方式：

```bash
git fetch origin
git switch -c feature/<日期>-<需求>-<提交人> origin/develop
```

- `<日期>`：`YYYY-MM-DD`，取开工当天（`date +%F`）。
- `<需求>`：kebab-case 短 slug，ASCII 小写，3 个词以内。中文需求翻译成简短英文或拼音。
  例：`agent-versioning`、`skill-upload`。
- `<提交人>`：提交人标识，默认取 `git config user.name`；用户明确指定时以用户为准。

示例：`feature/2026-12-12-agent-versioning-lrx`

硬性规则：

- 禁止在 `develop` / `main` 上直接提交或改代码。
- 禁止从 `main` 或任意其它分支拉开发分支。
- 开工前先确认当前分支：

```bash
git rev-parse --abbrev-ref HEAD   # 必须是 feature/... 且形如上面的格式
git merge-base --is-ancestor origin/develop HEAD || echo "分支不是基于 develop，停下"
```

## 2. 流程：必须用 LightSpec

需求提过来后，按 LightSpec 走，不允许跳过：

1. **proposal** — 使用 `lightspec-proposal` skill：
   `lightspec list`、`lightspec list --specs` 摸清现状 → 生成
   `lightspec/changes/<change-id>/{proposal.md,tasks.md,design.md}` 与
   `changes/<id>/specs/<capability>/spec.md` 增量 → `lightspec validate <id> --strict --no-interactive`。
   **提案阶段不写实现代码。**
2. **等确认** — 提案（尤其是 `tasks.md`）必须先给我看过、我确认后再动代码。
3. **apply** — 使用 `lightspec-apply` skill：按 `tasks.md` 顺序实现，完成一项勾一项。
4. **收尾** — 全部完成后 `lightspec validate <id> --strict`，再 `lightspec-archive`，最后提 PR 到 `develop`。

若仓库还没有 `lightspec/` 目录，先运行 `lightspec init`。

## 3. 提交

- 只提交与本需求相关的文件；不要提交 `node_modules`、本地配置、密钥。
- 提交信息：`<type>(<scope>): <描述>`，type 用 `feat|fix|refactor|docs|test|chore`。
- 分支推上去后提 PR，目标分支是 `develop`。

## 4. 例外

- 纯问答、只读排查（不改文件）不需要开分支，但也不能顺手改代码。
- 紧急修复热修（`hotfix/*`）也需先说明原因并得到确认。

<!-- LIGHTSPEC:START -->
# LightSpec Instructions

IF (and only if) the user message:
  - Mentions planning or proposals (words like proposal, spec, change, plan)
  - Introduces new capabilities, breaking changes, architecture shifts, or big performance/security work
  - Sounds ambiguous and you need the authoritative spec before coding

THEN: 
Do the following:
- [ ] Suggest switching to `/plan` mode before writing the proposal if it's not already the case
- [ ] When the user approves the plan and terminates planning mode, run `lightspec-apply` to implement the approved proposal.
- [ ] Run `lightspec-proposal`.
- [ ] Do not implement the feature until the proposal is approved by the user. Implementation MUST be operated using `lightspec-apply` to ensure the implementation is properly tracked and documented.
- [ ] If unsure which skill to run, list installed skills.

Keep this managed block so 'lightspec update' can refresh the instructions.

<!-- LIGHTSPEC:END -->