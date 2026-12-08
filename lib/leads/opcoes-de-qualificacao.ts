/**
 * Escala da nota humana do lead (★ 1 a 5) e a ausência de nota.
 *
 * O filtro do quadro e o de Contatos usam ESTA lista. Montá-la com as notas
 * dos cards já carregados escondia estrela que só existia na página seguinte.
 */

export const NOTAS_DE_QUALIFICACAO = [1, 2, 3, 4, 5] as const;

export type NotaDeQualificacao = (typeof NOTAS_DE_QUALIFICACAO)[number];

/** `"none"` é lead sem nota. Ausente no filtro = todas. */
export type FiltroDeQualificacao = NotaDeQualificacao | "none";

const NOTAS = new Set<number>(NOTAS_DE_QUALIFICACAO);

export function opcoesDeQualificacao(): FiltroDeQualificacao[] {
  return ["none", ...NOTAS_DE_QUALIFICACAO];
}

export function parseFiltroDeQualificacao(
  raw: string | null | undefined,
): FiltroDeQualificacao | undefined {
  if (!raw) return undefined;
  if (raw === "none") return "none";
  const nota = Number(raw);
  return NOTAS.has(nota) ? (nota as NotaDeQualificacao) : undefined;
}

export function leadPassaNoFiltroDeQualificacao(
  qualification: number | null | undefined,
  filtro: FiltroDeQualificacao | undefined,
): boolean {
  if (filtro === undefined) return true;
  if (filtro === "none") return qualification == null;
  return qualification === filtro;
}
