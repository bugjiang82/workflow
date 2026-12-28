import { afterAll, beforeAll, expect, it } from 'vitest';
import { setup, type Client } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof setup>>;
let admin: Client, zhang: Client;
beforeAll(async () => {
  ctx = await setup();
  ({ admin, zhang } = ctx);
});
afterAll(() => ctx?.teardown());

const login = (username: string, password: string) => ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });

it('非管理员不能查看或操作账号', async () => {
  for (const [m, u] of [['GET', ''], ['POST', ''], ['PATCH', `/${admin.id}`], ['POST', `/${admin.id}/reset-password`]] as const)
    expect((await zhang.req(m, `/api/admin/users${u}`, m === 'GET' ? undefined : {})).statusCode).toBe(403);
});

it('开通账号：初始密码可登录且只返回一次；停用后立即失效；重置后旧密码与旧登录失效', async () => {
  const created = await admin.req('POST', '/api/admin/users', { username: 'Chen', displayName: '陈工' });
  expect(created.statusCode).toBe(201);
  const { user, password } = created.json();
  expect(user).toMatchObject({ username: 'chen', role: 'designer', isActive: true });
  expect((await admin.req('POST', '/api/admin/users', { username: 'chen', displayName: 'x' })).statusCode).toBe(409);
  const list = await admin.get('/api/admin/users');
  expect(list.body).not.toContain(password);
  expect(list.body).not.toContain('scrypt');

  const token = (await login('chen', password)).json().token;
  const me = () => ctx.app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } });
  expect((await me()).statusCode).toBe(200);
  await admin.req('PATCH', `/api/admin/users/${user.id}`, { isActive: false });
  expect((await me()).statusCode).toBe(401);
  expect((await login('chen', password)).statusCode).toBe(403);
  await admin.req('PATCH', `/api/admin/users/${user.id}`, { isActive: true });
  expect((await me()).statusCode).toBe(200);

  const reset = (await admin.req('POST', `/api/admin/users/${user.id}/reset-password`)).json().password;
  expect((await me()).statusCode).toBe(401);
  expect((await login('chen', password)).statusCode).toBe(401);
  expect((await login('chen', reset)).statusCode).toBe(200);
});

it('管理员不能停用或降级自己', async () => {
  expect((await admin.req('PATCH', `/api/admin/users/${admin.id}`, { isActive: false })).statusCode).toBe(400);
  expect((await admin.req('PATCH', `/api/admin/users/${admin.id}`, { role: 'designer' })).statusCode).toBe(400);
  expect((await admin.req('POST', `/api/admin/users/${admin.id}/reset-password`)).statusCode).toBe(400);
});
