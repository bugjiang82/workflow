CREATE TYPE "UserRole" AS ENUM ('admin', 'designer');
CREATE TYPE "ShareMode" AS ENUM ('private', 'team_view', 'team_edit');
CREATE TYPE "MemberPermission" AS ENUM ('viewer', 'editor');
CREATE TYPE "SecurityLevel" AS ENUM ('standard', 'internal_only');
CREATE TYPE "WorkflowStage" AS ENUM ('brief', 'cad_layout', 'su_model', 'render_image', 'ppt_report', 'video_gen');
CREATE TYPE "RunStatus" AS ENUM ('queued', 'running', 'waiting_bridge', 'waiting_media', 'succeeded', 'failed', 'cancelled');

CREATE TABLE "User" (
  "id" TEXT PRIMARY KEY,
  "username" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "email" TEXT,
  "passwordHash" TEXT NOT NULL,
  "role" "UserRole" NOT NULL DEFAULT 'designer',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "Task" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "ownerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "shareMode" "ShareMode" NOT NULL DEFAULT 'private',
  "securityLevel" "SecurityLevel" NOT NULL DEFAULT 'standard',
  "securityLocked" BOOLEAN NOT NULL DEFAULT false,
  "currentStage" "WorkflowStage" NOT NULL DEFAULT 'brief',
  "forkedFromId" TEXT,
  "briefSummary" JSONB,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "Task_ownerId_deletedAt_idx" ON "Task"("ownerId", "deletedAt");
CREATE INDEX "Task_shareMode_deletedAt_idx" ON "Task"("shareMode", "deletedAt");

CREATE TABLE "TaskPermission" (
  "id" TEXT PRIMARY KEY,
  "taskId" TEXT NOT NULL REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" "MemberPermission" NOT NULL DEFAULT 'viewer',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "TaskPermission_taskId_userId_key" ON "TaskPermission"("taskId", "userId");
CREATE INDEX "TaskPermission_userId_idx" ON "TaskPermission"("userId");

CREATE TABLE "TaskRun" (
  "id" TEXT PRIMARY KEY,
  "taskId" TEXT NOT NULL REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "stage" "WorkflowStage" NOT NULL,
  "version" INTEGER NOT NULL,
  "triggeredById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "engineId" TEXT NOT NULL,
  "status" "RunStatus" NOT NULL DEFAULT 'queued',
  "inputParams" JSONB NOT NULL,
  "outputSummary" JSONB,
  "logs" JSONB,
  "errorMessage" TEXT,
  "isFinalized" BOOLEAN NOT NULL DEFAULT false,
  "externalJobId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "TaskRun_taskId_stage_version_key" ON "TaskRun"("taskId", "stage", "version");

CREATE TABLE "Artifact" (
  "id" TEXT PRIMARY KEY,
  "taskId" TEXT NOT NULL REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "runId" TEXT REFERENCES "TaskRun"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "stage" "WorkflowStage" NOT NULL,
  "kind" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "storagePath" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" BIGINT NOT NULL,
  "metadata" JSONB,
  "isSelected" BOOLEAN NOT NULL DEFAULT false,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "Artifact_taskId_stage_idx" ON "Artifact"("taskId", "stage");

CREATE TABLE "EngineConfig" (
  "id" TEXT PRIMARY KEY,
  "key" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "isCloud" BOOLEAN NOT NULL DEFAULT false,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "configJson" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "EngineConfig_key_key" ON "EngineConfig"("key");

CREATE TABLE "BridgeDevice" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "deviceName" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "suVersion" TEXT,
  "suConnected" BOOLEAN NOT NULL DEFAULT false,
  "cadVersion" TEXT,
  "cadConnected" BOOLEAN NOT NULL DEFAULT false,
  "lastHeartbeat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "BridgeDevice_userId_deviceName_key" ON "BridgeDevice"("userId", "deviceName");
