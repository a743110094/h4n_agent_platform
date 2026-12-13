## 数据模型
`mcp_servers`：id（沿用原 UUID 主键）、name（唯一）、url、description、enabled、exposure、timeout_seconds、headers（JSONB）、tool_exposure（JSONB）、created_at、updated_at。应用层继续执行 Pi 名称归一化冲突检查和出站限制。认证头不输出到日志。

## 并发
沿用整份目录 PUT。事务中 CAS 单例 version，按 ID 计算新增、更新和删除，只改变化行，任一失败全部回滚。保持已有 API 对名称交换、删除和掩码值的语义。目录为空时仍须保留版本，不从行数、时间戳或 max(version) 推算。

## 迁移与发布
短暂停写管理目录；备份旧目录、应用事务迁移、核对行数、ID、配置及版本、部署新代码后再恢复写入。仅迁移管理员目录，不把旧个人凭据升级为共享凭据。迁移失败必须回滚，不跳过坏数据。新端不读写旧 KV；保留旧源作发布时备份，写入恢复后不能直接切回旧逻辑。
