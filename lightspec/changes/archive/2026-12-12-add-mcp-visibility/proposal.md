# MCP 标识与私有可见性

## Why
当前目录的名称同时承担机器标识和展示名称，且所有启用的服务都能被所有账号绑定。管理员需要可区分显示名称的稳定机器标识，并确保私有端点不会被其他账号发现或调用。

## What Changes
新增 code、visibility、owner_id。管理页编辑 code 和可见性，展示归属；Agent 选择器展示名称与 code。保持管理员创建权限及 UUID 绑定。

## Impact
PostgreSQL 迁移、管理 API、目录及 Agent 绑定和运行装配、管理台与选择界面。
