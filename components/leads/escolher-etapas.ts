import type { Stage } from "@/lib/kanban/types";

interface EtapasDoPipeline {
  pipelineId: string;
  stages: Stage[];
}

function mesmaLista(a: Stage[], b: Stage[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return false;
    if (x === y) continue;
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.position !== y.position ||
      x.slug !== y.slug ||
      x.color !== y.color ||
      x.is_won !== y.is_won ||
      x.is_lost !== y.is_lost ||
      x.is_archived !== y.is_archived
    ) {
      return false;
    }
  }
  return true;
}

export function escolherEtapas(
  atual: Stage[] | undefined,
  ultimoBom: EtapasDoPipeline,
  pipelineId: string,
): EtapasDoPipeline {
  if (atual?.length) {
    if (ultimoBom.pipelineId === pipelineId && mesmaLista(ultimoBom.stages, atual)) return ultimoBom;
    return { pipelineId, stages: atual };
  }

  if (ultimoBom.pipelineId === pipelineId) return ultimoBom;
  return { pipelineId, stages: [] };
}
