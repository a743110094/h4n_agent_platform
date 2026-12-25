## ADDED Requirements
### Requirement: Collection card grids keep row geometry consistent

多列卡片集合 SHALL 让同一行卡片保持等高，并在卡片具备页脚、元信息或主要操作时，将这些结束区域对齐到可用空间的共同底线。行高 MUST 由该行内容最高的卡片决定；实现 MUST NOT 为制造等高而设置固定高度、隐藏必要内容或裁切文字。

#### Scenario: Browse mixed agent cards

- **WHEN** 用户在智能体市场或“我的智能体”中以多列宽度浏览徽标、标签、简介、任务示例、资源或页脚内容长度不同的卡片
- **THEN** 同一行卡片的顶部和底部边界对齐
- **AND** 卡片页脚中的作者、使用量、版本、编辑、更多操作和“开始对话”位于共同底线
- **AND** 展开资源或打开操作菜单时，本行随最高内容一起增长，后续行不受牵连

#### Scenario: Browse other primary card collections

- **WHEN** 用户在多列宽度查看生态连接器、技能、作品库或作品市场
- **THEN** 同一行卡片外壳等高
- **AND** 已存在的页脚、版本与文件信息、发布或分享状态、作者与浏览信息沿共同底线排列
- **AND** 可选摘要或可选状态缺失时，卡片不会因此缩短或让底部信息上浮

#### Scenario: Collapse to a single column or encounter long content

- **WHEN** 视口变窄使卡片集合成为单列，或长文本与徽标换行使某张卡片变高
- **THEN** 每张卡片保持由自身内容决定的自然高度，不同行不被迫等高
- **AND** 卡片不设置统一最小高度来制造空白
- **AND** 文字、按钮、菜单和焦点轮廓不被裁切，卡片网格及卡片内容不产生横向溢出
