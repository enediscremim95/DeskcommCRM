const PAPEL: Record<string, string> = {
  admin: "Administrador",
  manager: "Gestor",
  agent: "Atendente",
};

export interface ResponsavelRotulavel {
  id: string;
  nome: string | null;
  papel?: string;
}

/**
 * Dois membros sem `full_name` apareciam os dois como "Sem nome" no filtro de
 * negociações. O papel separa quando é diferente; se ainda coincidir, entram
 * quatro caracteres do id. Sem e-mail: a rota de atribuição não o expõe.
 */
export function rotulosDeResponsaveis(
  itens: ResponsavelRotulavel[],
  semNome: string,
  traduzirPapel: (papel: string) => string,
): Map<string, string> {
  const bases = itens.map((item) => {
    const nome = item.nome?.trim();
    if (nome) return { id: item.id, rotulo: nome };
    const papel = traduzirPapel(PAPEL[item.papel ?? ""] ?? "Atendente");
    return { id: item.id, rotulo: `${semNome} · ${papel}` };
  });
  const contagem = new Map<string, number>();
  for (const item of bases) contagem.set(item.rotulo, (contagem.get(item.rotulo) ?? 0) + 1);
  const saida = new Map<string, string>();
  for (const item of bases) {
    const repetido = (contagem.get(item.rotulo) ?? 0) > 1;
    const curto = item.id.replace(/-/g, "").slice(-4);
    saida.set(item.id, repetido ? `${item.rotulo} · ${curto}` : item.rotulo);
  }
  return saida;
}
