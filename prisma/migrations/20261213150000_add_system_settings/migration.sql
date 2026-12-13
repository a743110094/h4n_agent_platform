-- 运行期可改的系统配置表。
CREATE TABLE "system_settings" (
    "id" BIGSERIAL NOT NULL,
    "module" VARCHAR(32) NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "value" TEXT NOT NULL,
    "default_value" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "secret" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uk_module_code" ON "system_settings"("module", "code");

-- 种子：auth 模块的登录开关与 OIDC 参数。已存在的不动（幂等）。
INSERT INTO "system_settings" ("module", "code", "value", "default_value", "required", "secret", "description") VALUES
  ('auth', 'auth.password.enabled', 'true', 'true', true, false, '是否开启账号密码登录'),
  ('auth', 'auth.oidc.enabled', 'false', 'false', true, false, '是否开启 OIDC 单点登录'),
  ('auth', 'auth.oidc.issuer', '', '', false, false, 'OIDC Issuer（如 https://idp.example.com/realms/main）'),
  ('auth', 'auth.oidc.client_id', '', '', false, false, 'OIDC Client ID'),
  ('auth', 'auth.oidc.client_secret', '', '', false, true, 'OIDC Client Secret（敏感，加密存储）'),
  ('auth', 'auth.oidc.redirect_uri', '', '', false, false, '回调地址（如 https://app.example.com/v1/auth/oidc/callback）'),
  ('auth', 'auth.oidc.scopes', 'openid profile email', 'openid profile email', false, false, '请求的 scope（空格分隔）'),
  ('auth', 'auth.oidc.username_claim', 'preferred_username', 'preferred_username', false, false, '用哪个 claim 作为平台用户名'),
  ('auth', 'auth.oidc.provisioning', 'auto', 'auto', false, false, '无账号时：auto=自动建普通用户，reject=拒绝403')
ON CONFLICT ("module", "code") DO NOTHING;
