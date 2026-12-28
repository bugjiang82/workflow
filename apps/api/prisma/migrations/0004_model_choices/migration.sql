-- 一个接口（一份密钥）可开放多个模型；用哪个、思考级别多高改由使用者在运行时选择
ALTER TABLE "ModelConfig" ADD COLUMN "models" JSONB NOT NULL DEFAULT '[]';
UPDATE "ModelConfig" SET "models" = jsonb_build_array(jsonb_build_object('id', "modelName", 'efforts', NULL));
ALTER TABLE "ModelConfig" DROP COLUMN "modelName", DROP COLUMN "reasoningEffort";
