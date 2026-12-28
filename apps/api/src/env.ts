import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().default(4000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  STORAGE_DIR: z.string().default('./storage'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET 至少 32 个字符'),
  JWT_TTL_HOURS: z.coerce.number().positive().default(24 * 7),
  /** 加密模型 API 密钥的主密钥。更换或丢失后，已保存的密钥需要重新填写 */
  MODEL_KEY_SECRET: z.string().min(32, 'MODEL_KEY_SECRET 至少 32 个字符'),
  HTTPS_PORT: z.coerce.number().default(443),
  /** 内网 HTTP 部署为 false；M4 上 HTTPS 后改为 true */
  COOKIE_SECURE: bool.default(false),
  REGISTRATION_OPEN: bool.default(true),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(500),
  /** 本机小助手安装程序，构建镜像时生成 */
  HELPER_EXE: z.string().default('helper/LiuweiHelper.exe'),
  /** 网站证书（只含公开部分），自签名时随小助手下发 */
  HTTPS_CERT_FILE: z.string().optional(),
  WORKER_PY_URL: z.string().default('http://127.0.0.1:8000'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('环境变量配置有误：\n' + z.prettifyError(parsed.error));
  process.exit(1);
}
export const env = parsed.data;
