// Prisma 7 起，数据库连接串不再写在 schema.prisma 的 datasource 里，
// 统一由这份 Prisma Config 提供（`prisma generate` / `prisma migrate` 等 CLI 用）。
// 运行时连库在 src/persistence/prisma.js 里通过 @prisma/adapter-pg 传连接串，
// 两处读的是同一个 DATABASE_URL。
//
// Prisma 7 也不再自动读 .env：这里用 Node 自带的 loadEnvFile 补上，
// 文件顺序与 `npm run dev` 的 --env-file-if-exists=.env --env-file-if-exists=.env.dev 一致
// （已存在的环境变量不会被覆盖，所以真实环境变量优先）。
import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { defineConfig } from 'prisma/config'

for (const file of ['.env', '.env.dev']) {
  if (existsSync(file)) loadEnvFile(file)
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // generate 不连库；镜像构建阶段没有 DATABASE_URL，空串让 generate 照常通过，
    // 真正要连库的 migrate 命令会报 "Connection url is empty"。
    url: process.env.DATABASE_URL ?? '',
  },
})
