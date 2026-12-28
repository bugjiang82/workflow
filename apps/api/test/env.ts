import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 只允许连到名字带 test 的库，避免误清空正式数据
const url = process.env.TEST_DATABASE_URL ?? 'postgresql://archflow:archflow@127.0.0.1:5432/archflow_test';
if (!new URL(url).pathname.includes('test')) throw new Error('TEST_DATABASE_URL 的库名必须包含 test');

Object.assign(process.env, {
  DATABASE_URL: url,
  REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/9',
  STORAGE_DIR: mkdtempSync(path.join(tmpdir(), 'archflow-test-')),
  JWT_SECRET: 'test-secret-test-secret-test-secret-0000',
  MODEL_KEY_SECRET: 'test-model-key-secret-test-model-key-00',
  LOG_LEVEL: 'silent',
  MAX_UPLOAD_MB: '1',
});
