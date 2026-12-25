## ADDED Requirements
### Requirement: 答案字段类型校验
系统 SHALL 显式校验答案条目的字段类型：`selected` 必须缺省或为字符串数组，`other` 必须缺省、为 `null` 或字符串；类型不符 SHALL 返回 400 与按题目 id 的 `fieldErrors`，且 SHALL NOT 消费该提问，SHALL NOT 将类型不符的值静默归一化为空值后放行。

#### Scenario: selected 类型不符
- WHEN 某题的 `selected` 是字符串（如 `"A"`）而 `other` 有值
- THEN 服务端返回 400 与该题的 fieldError，不把它当作「仅填写其他」放行，提问保持待答。

#### Scenario: other 类型不符
- WHEN 某题的 `other` 不是字符串（如数字）或不是 `null`
- THEN 服务端拒绝该提交并返回该题的错误，提问保持待答。
