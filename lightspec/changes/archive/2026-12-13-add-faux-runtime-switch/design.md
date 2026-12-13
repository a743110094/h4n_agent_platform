## 为什么不把 faux 做成第四个模式之外的东西
它本来就不是"模型从哪来"的第四种答案，而是"别真的去调模型"的一个降级开关。混在 `LLM_MODE` 里，代价是它只能在启动时决定：进程一起来就定死，改它等于改部署。挪进系统配置之后，同一个问题（"这次对话走假模型吗"）变成每次请求现读一次。

## 运行时怎么切
`createSwitchableBroker` 只做分发，不缓存决定：

```
getLlmAccess(subject) → config.llm.faux ? faux.getLlmAccess() : real.getLlmAccess(subject)
```

于是"切开关"等价于"下一次 `getLlmAccess` 读到的值变了"。已经在跑的 run 继续用它启动时拿到的那份凭据 —— 中途换模型不是这个开关的语义，也没必要。

faux provider 用惰性注册：真模型部署从不打开这个开关，就不该在任何启动路径上加载 `@earendil-works/pi-ai/compat` 并注册 provider。

## 生效模式的唯一来源
`llmEffectiveMode(config)` 是"当前这个部署实际在用什么"的唯一答案。原来直接读 `config.llm.mode` 的地方（健康面板、模型页 `effective`、自动标题跳过）都改读它，否则打开假模型之后界面还写着 `db`、模型页还宣称"这份清单生不生效"。

## 生产环境
`faux` 从前被生产拒绝，理由不是安全漏洞，而是"回复内容是假的，会被当成真模型的结论"。这个理由不因入口从 env 换成开关而消失，所以两处都拦：
- 启动：`config.llm.faux` 为真即启动失败（覆盖"开发库被当成生产库用"这种继承场景）。
- 写入：后台把开关设为真时 400 且不落库（否则值进了库、界面报错、下次重启才炸）。

## 影响面与取舍
- 老部署 `LLM_MODE=faux` 会启动失败。这是有意的：静默回落成 `platform` 会让本地开发突然去要 `SPEED_API_BASE`，报错点离原因更远。报错文案里直接写"改用管理台「系统设置」的假模型开关"。
- `docker-compose.yml` 默认值从 `faux` 改 `db`：本地起来后在管理台开假模型开关即可，比从前多一步点击，换来的是不必重启就能切回真模型。
- 无 Prisma 迁移：`system_settings` 缺行回落 SCHEMA 默认值，既有机制已经保证这一点。
