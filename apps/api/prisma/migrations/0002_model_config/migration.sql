CREATE TYPE "ModelLocation" AS ENUM ('local', 'cloud');
CREATE TYPE "ModelProtocol" AS ENUM ('openai', 'anthropic', 'gemini');

CREATE TABLE "ModelConfig" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "location" "ModelLocation" NOT NULL,
  "protocol" "ModelProtocol" NOT NULL,
  "baseUrl" TEXT NOT NULL,
  "modelName" TEXT NOT NULL,
  "apiKeyEnc" TEXT,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "lastTestAt" TIMESTAMP(3),
  "lastTestOk" BOOLEAN,
  "lastTestMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "ModelConfig_name_key" ON "ModelConfig"("name");
