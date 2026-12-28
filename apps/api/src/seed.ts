import { db } from './lib/db.ts';
import { hashPassword } from './lib/password.ts';

const USERS = [
  { username: 'admin', displayName: '系统管理员', role: 'admin' },
  { username: 'zhang', displayName: '张工', role: 'designer' },
  { username: 'li', displayName: '李工', role: 'designer' },
  { username: 'wang', displayName: '王工', role: 'designer' },
] as const;

const ENGINES = [
  ['dsh-local', '本地模型', 'local_llm', false],
  ['dsh-gemini', 'Gemini 云端', 'cloud_llm', true],
  ['claude-code', 'Claude Code', 'external_agent', true],
  ['codex', 'Codex', 'external_agent', true],
  ['coze', '扣子 Coze', 'external_agent', true],
  ['site-image', '自有网站生图', 'site_media', true],
  ['site-video', '自有网站视频', 'site_media', true],
] as const;

/** 可重复执行：已存在的账号不会被改动或重置密码 */
export async function seed(password: string | undefined) {
  const demo = process.env.SEED_DEMO_USERS !== 'false';
  for (const u of USERS.filter((x) => demo || x.role === 'admin')) {
    if (await db.user.findUnique({ where: { username: u.username } })) continue;
    if (!password || password.length < 8) throw new Error('首次初始化需要在 .env 设置 SEED_PASSWORD（至少 8 位）');
    await db.user.create({ data: { ...u, passwordHash: await hashPassword(password) } });
    console.log(`已创建账号 ${u.username}`);
  }
  for (const [key, displayName, category, isCloud] of ENGINES)
    await db.engineConfig.upsert({
      where: { key },
      create: { key, displayName, category, isCloud, configJson: {} },
      update: { isCloud },
    });
}

if (process.argv[1] && /seed\.(js|ts)$/.test(process.argv[1])) {
  await seed(process.env.SEED_PASSWORD);
  await db.$disconnect();
}
