import type { EngineEvent, SecurityLevel, WorkflowStage } from '@archflow/shared-types';

/** 规格 6.1 */
export interface EngineExecuteInput {
  taskId: string;
  runId: string;
  stage: WorkflowStage;
  /** 严格限定为 storage/projects/{taskId} */
  workspaceDir: string;
  securityLevel: SecurityLevel;
  prompt: string;
  inputArtifactPaths: string[];
  params: Record<string, unknown>;
  outputSchemaPath?: string;
  mcpConfigPath?: string;
  signal: AbortSignal;
}

export interface EngineAdapter {
  readonly key: string;
  readonly isCloud: boolean;
  execute(input: EngineExecuteInput): AsyncGenerator<EngineEvent>;
}
