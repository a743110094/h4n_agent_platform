# 031 浏览器回归仍使用固定等待和共享端口

**严重性：** 中
**类型：** 测试稳定性 / CI
**状态：** 已修复

## 问题

部分浏览器夹具使用固定 `setTimeout(50)` 等待异步状态，Vite 测试服务器继续启用默认 HMR 并复用默认端口。慢 runner 或并行执行时，固定等待可能过早或过晚，默认 HTTP/HMR 端口也可能出现 `Port 5173 is in use`、`Port 24678 is already in use` 等竞争日志和非确定性失败。

## 修复

- 浏览器夹具统一使用带超时的 `waitFor` 条件轮询，等待 DOM、Vue 状态、焦点和 body overflow 达到目标值；不再用固定延迟猜测完成时间。
- 每个 Vite 测试服务器关闭 HMR 并使用独立 `cacheDir`。
- 浏览器夹具关闭自动依赖扫描，避免测试结束关闭服务器时仍留下依赖预构建报错。
- 启动前从系统分配空闲 TCP 端口，并启用 `strictPort`，避免多个文件并行时抢占默认端口。
- 同时收紧同仓库 `agent-starter-ui` 和 `genui-resume-ui` 的 Vite 夹具，避免全量测试并行时再次占用 5173/24678。
- 两个 `middlewareMode` SSR 夹具显式设置 `ws: false`，避免 Vite 在 `hmr: false` 下仍启动独立 WebSocket 监听。
- Chrome 启动失败时输出 URL、stderr、stdout；页面未标记通过时额外输出 body 标记和诊断信息。

## 验证

四组浏览器测试并行执行通过：`web-ui-regression` 7 项、`session-observability-ui` 3 项、`agent-starter-ui` 1 项、`genui-resume-ui` 1 项；日志不再出现默认 5173/24678 端口竞争。固定等待只保留在条件轮询实现内部。
