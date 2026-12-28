-- 本机小助手：每台电脑一个令牌（只存哈希），版本记录由哪台电脑领取
ALTER TABLE "BridgeDevice"
  ADD COLUMN "tokenHash" TEXT,
  ADD COLUMN "passwordStamp" TEXT,
  ADD COLUMN "appVersion" TEXT,
  ADD COLUMN "codexReady" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "BridgeDevice_tokenHash_key" ON "BridgeDevice"("tokenHash");
ALTER TABLE "TaskRun" ADD COLUMN "deviceId" TEXT;
CREATE INDEX "TaskRun_status_triggeredById_idx" ON "TaskRun"("status", "triggeredById");
