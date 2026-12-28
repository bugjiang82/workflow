import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../env.ts';
import { PrismaClient } from '../generated/prisma/client.ts';

export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
