import type { Stage } from "@/lib/kanban/types";

interface EtapasDoPipeline {
  pipelineId: string;
  stages: Stage[];
}

export function escolherEtapas(
  atual: Stage[] | undefined,
  ultimoBom: EtapasDoPipeline,
  pipelineId: string,
): EtapasDoPipeline {
  if (atual?.length) {
    if (ultimoBom.pipelineId === pipelineId && ultimoBom.stages === atual) return ultimoBom;
    return { pipelineId, stages: atual };
  }

  if (ultimoBom.pipelineId === pipelineId) return ultimoBom;
  return { pipelineId, stages: [] };
}
