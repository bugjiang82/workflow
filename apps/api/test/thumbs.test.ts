import sharp from 'sharp';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { setup, type Client } from './helpers.ts';

let ctx: Awaited<ReturnType<typeof setup>>;
let zhang: Client, wang: Client;
beforeAll(async () => {
  ctx = await setup();
  ({ zhang, wang } = ctx);
});
afterAll(() => ctx?.teardown());

const png = (color: string) => sharp({ create: { width: 1200, height: 800, channels: 3, background: color } }).png().toBuffer();

it('封面取值顺序：定稿效果图 > 效果图 > 其他阶段；没有图片为 null', async () => {
  const t = await zhang.createTask();
  const cover = async () => (await zhang.get(`/api/tasks/${t.id}`)).json().task.coverId;
  const up = async (stage: string, name = 'a.png') => (await zhang.upload(t.id, name, await png('#888'), stage)).json().artifacts[0].id;
  await up('brief', 'a.dxf');
  expect(await cover()).toBeNull();
  const brief = await up('brief');
  expect(await cover()).toBe(brief);
  const render = await up('render_image');
  await up('su_model');
  expect(await cover()).toBe(render);
  const newer = await up('render_image');
  expect(await cover()).toBe(newer);
  await zhang.req('PATCH', `/api/artifacts/${render}`, { isSelected: true });
  expect(await cover()).toBe(render);
  await zhang.del(`/api/artifacts/${render}`);
  expect(await cover()).toBe(newer);
});

it('缩略图同样经过权限校验，且 304 也不例外', async () => {
  const t = await zhang.createTask();
  const { id } = (await zhang.upload(t.id, 'a.png', await png('#a00'))).json().artifacts[0];
  const url = `/api/artifacts/${id}/preview?w=640`;
  const [first, same] = await Promise.all([zhang.get(url), zhang.get(url)]);
  expect([first.statusCode, same.statusCode]).toEqual([200, 200]);
  expect(first.headers['content-type']).toBe('image/webp');
  expect((await sharp(first.rawPayload).metadata()).width).toBe(640);
  const etag = first.headers.etag as string;
  expect((await zhang.get(url, { 'if-none-match': etag })).statusCode).toBe(304);
  expect((await wang.get(url, { 'if-none-match': etag })).statusCode).toBe(403);
  expect((await zhang.get(`/api/artifacts/${id}/preview?w=641`)).statusCode).toBe(400);
});

it('损坏的图片退回原文件；涉密项目不允许浏览器缓存', async () => {
  const t = await zhang.createTask({ securityLevel: 'internal_only' });
  const bad = (await zhang.upload(t.id, 'bad.png', 'not an image')).json().artifacts[0];
  const r = await zhang.get(`/api/artifacts/${bad.id}/preview?w=160`);
  expect(r).toMatchObject({ statusCode: 200, body: 'not an image' });
  const ok = (await zhang.upload(t.id, 'ok.png', await png('#0a0'))).json().artifacts[0];
  expect((await zhang.get(`/api/artifacts/${ok.id}/preview?w=160`)).headers['cache-control']).toBe('private, no-store');
});
