# deployment Specification

## Purpose
TBD - created by archiving change fix-assistant-reliability. Update Purpose after archive.
## Requirements
### Requirement: Verify release before accepting deployment
部署脚本 SHALL 在构建、启动、健康与目标版本检查均成功后才报告成功。
#### Scenario: Build fails
- **WHEN** 镜像构建失败且旧容器仍健康
- **THEN** 脚本返回失败
#### Scenario: Stale image
- **WHEN** 运行版本与目标提交不一致
- **THEN** 脚本拒绝验收并进入失败处理
