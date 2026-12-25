# Change: 限定业务助手工具并验证部署结果

## Why
插件白名单不覆盖沙箱工具。连接器错误的请求号没有进入平台日志，旧服务健康也可能掩盖构建失败。

## What Changes
- 对服务端指定助手启用仅 MCP 策略。保留其他助手的原有能力。
- 将可校验的请求号写入失败日志。
- 发布脚本在构建失败时中止更新并验证实际运行版本。

## Impact
- Affected specs: mcp-runtime, deployment
- Affected code: src/agent, src/config.js, scripts/deploy.sh, 容器构建与测试。
