import { randomBytes } from 'node:crypto';
/** 需要先于入库拿到 ID 时使用（例如先落盘再写库） */
export const newId = () => 'c' + randomBytes(12).toString('hex');
