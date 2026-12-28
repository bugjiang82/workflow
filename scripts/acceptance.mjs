/**
 * Milestone 1 验收：对已部署的服务走一遍真实 HTTP，逐条对应规格书第 10 节 M1 验收标准。
 *   docker compose exec api node /repo/scripts/acceptance.mjs http://nginx
 * 密码取自环境变量 SEED_PASSWORD。产生的任务以「自动验收」开头，结束时移入回收站。
 */
const base = process.argv[2] ?? 'http://127.0.0.1';
const password = process.env.SEED_PASSWORD;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? '通过' : '失败'}  ${name}${ok ? '' : `  ${detail}`}`);
};

async function login(username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error(`${username} 登录失败：${res.status} ${await res.text()}`);
  const cookie = res.headers.getSetCookie()[0].split(';')[0];
  const { user } = await res.json();
  return {
    id: user.id,
    async call(method, path, body) {
      const form = body instanceof FormData;
      const r = await fetch(base + path, {
        method, body: form ? body : body && JSON.stringify(body),
        headers: { cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      });
      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}
      return { status: r.status, text, data };
    },
  };
}

const [admin, zhang, li, wang] = await Promise.all(['admin', 'zhang', 'li', 'wang'].map(login));
check('四个种子账号可登录', true);
const created = [];
const content = `0\nSECTION\n${Date.now()}\n`;

const { data: { task } } = await zhang.call('POST', '/api/tasks', { title: '自动验收 滨江样板间' });
created.push([zhang, task.id]);
const T = `/api/tasks/${task.id}`;
const form = new FormData();
form.append('file', new Blob([content]), '红线图.dxf');
const up = await zhang.call('POST', `${T}/artifacts?stage=brief`, form);
check('zhang 上传中文名文件', up.status === 201 && up.data.artifacts[0].fileName === '红线图.dxf', up.text);
const file = `/api/artifacts/${up.data.artifacts[0].id}`;
check('未分享前 wang 访问 403', (await wang.call('GET', T)).status === 403);

await zhang.call('PUT', `${T}/sharing`, { shareMode: 'team_view', members: [{ userId: li.id, role: 'editor' }] });
check('team_view 后 wang 能查看', (await wang.call('GET', T)).status === 200);
check('wang 能下载且内容一致', (await wang.call('GET', `${file}/download`)).text === content);
check('wang 编辑 403', (await wang.call('PATCH', T, { title: 'x' })).status === 403);
const runBody = { engineId: 'dsh-local', prompt: '验收' };
check('wang 运行 403', (await wang.call('POST', `${T}/stages/cad_layout/runs`, runBody)).status === 403);
const fork = await wang.call('POST', `${T}/fork`);
created.push([wang, fork.data?.task?.id]);
check('wang 复刻成功且归属自己', fork.status === 201 && fork.data.task.owner.id === wang.id, fork.text);

const v1 = await zhang.call('POST', `${T}/stages/cad_layout/runs`, runBody);
const v2 = await li.call('POST', `${T}/stages/cad_layout/runs`, runBody);
check('li 运行产生 v2，v1 保留', v1.data?.run?.version === 1 && v2.data?.run?.version === 2, v2.text);
let runs = [];
for (let i = 0; i < 40; i++) {
  runs = (await li.call('GET', `${T}/runs`)).data.runs;
  if (runs.every((r) => r.status === 'succeeded')) break;
  await new Promise((r) => setTimeout(r, 250));
}
check('后台队列执行完成', runs.length === 2 && runs.every((r) => r.status === 'succeeded'), JSON.stringify(runs.map((r) => r.status)));
for (const [name, c] of [['li', li], ['wang', wang], ['admin', admin]])
  check(`${name} 删除任务 403`, (await c.call('DELETE', T)).status === 403);
check('li 删除文件 403', (await li.call('DELETE', file)).status === 403);

await zhang.call('PATCH', T, { securityLevel: 'internal_only' });
check('涉密后云端引擎 403', (await zhang.call('POST', `${T}/stages/brief/runs`, { engineId: 'dsh-gemini' })).status === 403);
check('未登录下载 401', (await fetch(`${base}${file}/download`)).status === 401);
check('storage 目录无静态暴露', (await fetch(`${base}/storage/projects/${task.id}`)).status === 404);

check('zhang 删除成功', (await zhang.call('DELETE', T)).status === 200);
const inTrash = async (c) => (await c.call('GET', '/api/tasks?scope=trash')).data.tasks.some((t) => t.id === task.id);
check('删除后只出现在 zhang 的回收站', (await inTrash(zhang)) && !(await inTrash(li)) && !(await inTrash(wang)) && !(await inTrash(admin)));
check('删除后 li 无法访问', (await li.call('GET', T)).status === 403);

for (const [c, id] of created) if (id) await c.call('DELETE', `/api/tasks/${id}`);
console.log(`创建的任务 ${created.map(([, id]) => id).join(' ')}`);
console.log(failed ? `${failed} 项未通过` : '全部通过');
process.exit(failed ? 1 : 0);
