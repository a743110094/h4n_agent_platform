## 1. 对话框语义与焦点

原生 `<dialog>` 的 `showModal()` 已经提供模态语义、ESC 关闭和焦点陷阱，但代码里没有任何声明，也没有管焦点去向：

- **显式语义**：`<dialog>` 加 `role="dialog"`、`aria-modal="true"`，保留 `aria-labelledby`。
- **初始焦点**：标题 `<h2>` 加 `tabindex="-1"`，打开时聚焦它 —— 屏幕阅读器先念标题，而不是随便落在某个按钮上。
- **焦点归还**：打开时用事件里的 `currentTarget` 记下触发元素（比 `document.activeElement` 可靠，Safari 点击按钮不聚焦）。关闭时把焦点还回去。
- **关闭路径**：按钮走 `close()`，ESC 由原生触发 `close` 事件，两条路径都汇到同一个 `@close` 处理函数，焦点归还和滚动还原只有一份实现。

## 2. 滚动锁定

模态对话框不锁 `body` 滚动，鼠标滚轮在对话框内容滚完后会带动背景页面。打开时记下 `document.body.style.overflow` 原值并置 `hidden`，关闭时还原；组件卸载也还原，避免把 `hidden` 泄漏到别的页面。

## 3. 热力归一化口径

归一化分母是所有已加载轮次里的最大计数（`maxCount` 遍历 `eventCounts` 全量）。点"加载更多"后已加载轮次增加，分母跟着变。文案原来写"本页最大值"和规格里的 "current page" 都有歧义，改成"已加载轮次里的最大事件数" —— 同一屏里颜色仍可比，跨屏颜色不作数。

## 4. 事件筛选重复计算

模板里 `visibleEvents(events, r.runId)` 出现两次（判空 + 遍历），每次都过滤一遍事件数组并对每条事件 `JSON.stringify`。用 `WeakMap` 按事件数组缓存筛选结果，切换筛选类型时自动失效。

## 5. 验证方式

前端没有测试框架，用浏览器实跑：临时 vite harness 挂真实组件与假数据，断言打开工作台后 `document.activeElement` 是标题、`body` 的 `overflow` 是 `hidden`，按 ESC 后对话框关闭、焦点回到触发按钮、`overflow` 还原。核对完删掉 harness。
