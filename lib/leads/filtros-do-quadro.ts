/**
 * Motivos de perda do filtro do quadro e de Contatos.
 *
 * A lista junta o que está gravado nos leads, o que o funil configurou e o
 * vocabulário canônico. Montar só com a página carregada escondia motivo que
 * estava na página seguinte.
 */

export function unirMotivosDePerda(listas: Array<Iterable<string | null | undefined>>): string[] {
  const vistos = new Set<string>();
  const motivos: string[] = [];
  for (const lista of listas) {
    for (const item of lista) {
      const motivo = item?.trim();
      if (!motivo || vistos.has(motivo)) continue;
      vistos.add(motivo);
      motivos.push(motivo);
    }
  }
  return motivos.sort((a, b) => a.localeCompare(b, "pt-BR"));
}
