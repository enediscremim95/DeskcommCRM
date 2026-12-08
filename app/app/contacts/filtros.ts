import type { FiltroDeQualificacao } from "@/lib/leads/opcoes-de-qualificacao";

/** O que Limpar filtros zera na lista de contatos, inclusive os filtros novos. */
export interface FiltrosDeContato {
  search: string;
  tag: string | undefined;
  source: string | undefined;
  lostReason: string | undefined;
  qualification: FiltroDeQualificacao | undefined;
}

export function limparFiltrosDeContato(): FiltrosDeContato {
  return {
    search: "",
    tag: undefined,
    source: undefined,
    lostReason: undefined,
    qualification: undefined,
  };
}
