import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { TaskStreamEvent } from '@archflow/shared-types';
import { env } from '../env.ts';

/** BullMQ 要求 maxRetriesPerRequest 为 null */
export const createRedis = () => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

export const redis = createRedis();
const subscriber = createRedis();
const PREFIX = 'archflow:task:';

/** 整个进程共用一条订阅连接，再在进程内分发给各 SSE 客户端 */
const bus = new EventEmitter().setMaxListeners(0);
subscriber.on('pmessage', (_p, channel: string, payload: string) => bus.emit(channel, JSON.parse(payload)));
export const startSubscriber = () => subscriber.psubscribe(`${PREFIX}*`);

export const publish = (taskId: string, event: TaskStreamEvent) => redis.publish(PREFIX + taskId, JSON.stringify(event));

export function subscribe(taskId: string, listener: (e: TaskStreamEvent) => void): () => void {
  bus.on(PREFIX + taskId, listener);
  return () => bus.off(PREFIX + taskId, listener);
}

export async function closeRedis() {
  subscriber.disconnect();
  redis.disconnect();
}
