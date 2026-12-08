import type { LoseLeadInput } from "@/lib/schemas/leads";

/**
 * A lista que o modal, o filtro, o card e o ranking mostram.
 * O valor gravado em `crm_leads.lost_reason` é o próprio rótulo.
 */
export const MOTIVOS_DE_PERDA = [
  "Região indisponível",
  "Dados inválidos/Fake",
  "Duplicidade",
  "Fornecedor",
  "Teste",
  "Motivos pessoais",
  "Não se identificou com o modelo",
  "Sem capital para investir",
  "Fora do perfil de investimento",
  "Optou por outra franquia",
  "Projeto para o futuro",
  "Perfil não aprovado",
  "Sem contato / +7 tentativas",
  "Sem interesse / Apenas curioso",
  "Outro",
] as const;

export type MotivoDePerda = (typeof MOTIVOS_DE_PERDA)[number];

/** O que a pessoa lê. Códigos antigos em inglês não aparecem crus. */
const ROTULO_DE_EXIBICAO: Record<string, string> = {
  no_response: "Sem contato / +7 tentativas",
  other: "Outro",
  requested_by_customer: "Solicitado pelo cliente",
  cancelled_by_customer: "Cancelado pelo cliente",
  "Sem capital disponível": "Sem capital para investir",
};

/**
 * Em qual opção do filtro o valor gravado cai.
 * `Outro` também apanha other, os dois cancelamentos em inglês e o que não
 * está na lista. `Sem capital disponível` cai em `Sem capital para investir`.
 */
const GRUPO_DO_FILTRO: Record<string, MotivoDePerda> = {
  no_response: "Sem contato / +7 tentativas",
  "Sem capital disponível": "Sem capital para investir",
  other: "Outro",
  requested_by_customer: "Outro",
  cancelled_by_customer: "Outro",
};

const LISTA = new Set<string>(MOTIVOS_DE_PERDA);

type Traduz = (texto: string) => string;

export interface OpcaoDeMotivoDaPerda {
  value: string;
  label: string;
}

/** Lê a lista configurada no funil sem confiar na forma do jsonb. */
export function motivosDePerdaConfigurados(settings: unknown): string[] {
  if (!settings || typeof settings !== "object") return [];
  const motivos = (settings as { lost_reasons?: unknown }).lost_reasons;
  if (!Array.isArray(motivos)) return [];
  return motivos.filter(
    (motivo): motivo is string => typeof motivo === "string" && motivo.length > 0,
  );
}

/** As 15 opções, nesta ordem. O funil não troca a lista: ela é a mesma em todo lugar. */
export function opcoesDeMotivoDaPerda(
  _motivosConfigurados?: readonly string[] | null,
): OpcaoDeMotivoDaPerda[] {
  return MOTIVOS_DE_PERDA.map((motivo) => ({ value: motivo, label: motivo }));
}

export function rotuloDoMotivo(motivo: string): string {
  const limpo = motivo.trim();
  return ROTULO_DE_EXIBICAO[limpo] ?? limpo;
}

export function grupoDoFiltro(motivo: string): MotivoDePerda | string {
  const limpo = motivo.trim();
  if (GRUPO_DO_FILTRO[limpo]) return GRUPO_DO_FILTRO[limpo];
  if (LISTA.has(limpo)) return limpo;
  return "Outro";
}

/** O filtro de uma opção também alcança o código antigo que significa a mesma coisa. */
export function motivoCasaComFiltro(
  gravado: string | null | undefined,
  filtro: string,
): boolean {
  if (!gravado?.trim() || !filtro.trim()) return false;
  return grupoDoFiltro(gravado) === filtro;
}

/** `Outro` e o código legado `other` pedem detalhe. */
export function motivoPedeDetalhe(motivo: string): boolean {
  const normalizado = motivo
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ");
  return (
    normalizado === "other" || normalizado === "outro" || normalizado === "outro motivo"
  );
}

export function entradaDePerda(motivo: string, detalhe: string): LoseLeadInput {
  const detalheLimpo = motivoPedeDetalhe(motivo) ? detalhe.trim() : "";
  return {
    lost_reason: motivo,
    lost_reason_detail: detalheLimpo || null,
  };
}

export function motivoDaPerdaLegivel(
  motivo: string | null,
  detalhe: string | null,
  t: Traduz,
): string | null {
  if (!motivo?.trim()) return null;
  const rotulo = t(rotuloDoMotivo(motivo));
  const detalheLimpo = detalhe?.trim();
  return detalheLimpo ? `${rotulo}: ${detalheLimpo}` : rotulo;
}
