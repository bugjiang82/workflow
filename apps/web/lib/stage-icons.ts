import { Box, Clapperboard, FolderOpen, Image, PencilRuler, Presentation, type LucideIcon } from 'lucide-react';
import type { WorkflowStage } from '@archflow/shared-types';

export const STAGE_ICON: Record<WorkflowStage, LucideIcon> = {
  brief: FolderOpen, cad_layout: PencilRuler, su_model: Box, render_image: Image, ppt_report: Presentation, video_gen: Clapperboard,
};
