import { boardDateRange, boardDatesToParams, type BoardDateFilter } from "@/lib/kanban/date-range";
import { motivoCasaComFiltro } from "@/lib/leads/motivo-da-perda";
import {
  leadPassaNoFiltroDeQualificacao,
  parseFiltroDeQualificacao,
  type FiltroDeQualificacao,
} from "@/lib/leads/opcoes-de-qualificacao";
import type { Lead } from "@/lib/types/leads";

/**
 * Prefixo que marca um dono AGENTE no filtro (0070). O param de URL continua
 * sendo `owner=` — humano é o uuid puro, agente é `agent:<uuid>`, e o board
 * não precisa de dois seletores para a mesma pergunta ("de quem é isto?").
 */
export const AGENT_OWNER_PREFIX = "agent:";

export function agentOwnerFilter(agentId: string): string {
  return `${AGENT_OWNER_PREFIX}${agentId}`;
}

export function parseAgentOwnerFilter(value: string | undefined): string | null {
  if (!value?.startsWith(AGENT_OWNER_PREFIX)) return null;
  return value.slice(AGENT_OWNER_PREFIX.length) || null;
}

export interface LeadFilters extends BoardDateFilter {
  /** userId | `agent:<uuid>` | "any" | "unassigned" */
  owner?: string | "any" | "unassigned";
  status?: "all" | "open" | "won" | "lost";
  tag?: string;
  /** Valor gravado em `lost_reason`. Ausente = todos. */
  lostReason?: string;
  /** Nota humana. `"none"` = sem nota. Ausente = todas. */
  qualification?: FiltroDeQualificacao;
  search?: string;
  valueCentsMin?: number | null;
  valueCentsMax?: number | null;
  overdueOnly?: boolean;
}

export type BoardFilterPreference = Pick<LeadFilters, "owner" | "status">;

export function parseBoardFilterPreference(raw: string | null): BoardFilterPreference | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const owner = typeof value.owner === "string" ? value.owner : undefined;
    const status =
      value.status === "all" ||
      value.status === "open" ||
      value.status === "won" ||
      value.status === "lost"
        ? value.status
        : undefined;
    return { owner, status };
  } catch {
    return null;
  }
}

export function serializeBoardFilterPreference(filters: LeadFilters): string {
  return JSON.stringify({ owner: filters.owner, status: filters.status ?? "all" });
}

/**
 * O que a preferência gravada pode repor numa URL que ainda não tem dono.
 *
 * Situação NÃO volta. O menu abre `/app/kanban` sem query; o quadro lia
 * `status=lost` do navegador e reabria em Perdidas. Dono continua: é a
 * preferência de "negociações", e a URL com `?status=` segue valendo ao
 * recarregar a mesma página.
 */
export function preferenciaAplicavel(
  saved: BoardFilterPreference | null,
  urlTemOwner: boolean,
): { owner: string } | null {
  if (urlTemOwner || !saved?.owner) return null;
  return { owner: saved.owner };
}

/** Quantos controles do quadro estão fora do padrão. O botão do celular mostra o número. */
export function contarFiltrosAtivos(f: LeadFilters): number {
  let n = 0;
  if (f.owner && f.owner !== "any") n += 1;
  if (f.status && f.status !== "all") n += 1;
  if (f.tag) n += 1;
  if (f.lostReason) n += 1;
  if (f.qualification !== undefined) n += 1;
  if (f.search?.trim()) n += 1;
  if (f.overdueOnly) n += 1;
  if (f.dateFrom || f.dateUntil) n += 1;
  return n;
}

/** Filtro resolvido no cliente, depois do total que o servidor mandou. */
export function filtroDeClienteAtivo(f: LeadFilters): boolean {
  return Boolean(
    (f.owner && f.owner !== "any") ||
      (f.status && f.status !== "all") ||
      f.tag ||
      f.lostReason ||
      f.qualification !== undefined ||
      f.search?.trim() ||
      f.overdueOnly ||
      typeof f.valueCentsMin === "number" ||
      typeof f.valueCentsMax === "number"
  );
}

/**
 * Com filtro de cliente, o total da etapa mente. A conta dos cards visíveis
 * só vale quando a etapa inteira já foi carregada: a página traz 50, e um
 * filtro no navegador em cima disso mostraria 19 quando a coluna tem 284.
 * Enquanto `temMais`, devolve `null` — o cabeçalho diz que ainda está
 * carregando, em vez de um número pela metade.
 */
export function totalDaColunaFiltrada(
  visiveis: number,
  totalServidor: number | undefined,
  filtrado: boolean,
  temMais = false,
): number | null {
  if (filtrado && temMais) return null;
  if (filtrado) return visiveis;
  return totalServidor ?? visiveis;
}

/**
 * Serializa/deserializa os filtros do board em query params (deep-linkável).
 * Só os controles expostos na FilterBar: owner, status, tag, busca, atrasados.
 */
export function filtersFromParams(
  sp: { get(key: string): string | null },
): LeadFilters {
  const owner = sp.get("owner");
  const status = sp.get("status");
  const tag = sp.get("tag");
  const search = sp.get("q");
  return {
    dateField: sp.get("date_field") === "last_activity_at" ? "last_activity_at" : "created_at",
    dateFrom: sp.get("date_from") || undefined,
    dateUntil: sp.get("date_until") || undefined,
    owner: owner ?? undefined,
    status:
      status === "open" || status === "won" || status === "lost" || status === "all"
        ? status
        : "all",
    tag: tag ?? undefined,
    lostReason: sp.get("lost_reason") || undefined,
    qualification: parseFiltroDeQualificacao(sp.get("qualification")),
    search: search ?? undefined,
    overdueOnly: sp.get("overdue") === "1" || undefined,
  };
}

/** Estado do botão Limpar filtros: nenhum filtro de cliente nem de período. */
export function filtrosZerados(): LeadFilters {
  return {
    status: "all",
    owner: undefined,
    tag: undefined,
    lostReason: undefined,
    qualification: undefined,
    search: undefined,
    overdueOnly: undefined,
    dateFrom: undefined,
    dateUntil: undefined,
  };
}

/** URL completa. Sem query quando não há filtro — não preserva o `?` anterior. */
export function hrefDosFiltros(pathname: string, filtros: LeadFilters): string {
  const qs = filtersToParams(filtros);
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Motivo, qualificação, situação, dono, tag e busca rodam no navegador.
 * Só o período muda a chave do quadro e pede os cards de novo ao servidor.
 */
export function filtroPedeQuadroNovo(antes: LeadFilters, depois: LeadFilters): boolean {
  return boardDatesToParams(antes) !== boardDatesToParams(depois);
}

export function filtersToParams(f: LeadFilters): string {
  const p = new URLSearchParams(boardDatesToParams(f));
  if (f.owner && f.owner !== "any") p.set("owner", f.owner);
  if (f.status && f.status !== "all") p.set("status", f.status);
  if (f.tag) p.set("tag", f.tag);
  if (f.lostReason) p.set("lost_reason", f.lostReason);
  if (f.qualification !== undefined) p.set("qualification", String(f.qualification));
  if (f.search?.trim()) p.set("q", f.search.trim());
  if (f.overdueOnly) p.set("overdue", "1");
  return p.toString();
}

export function applyFilters(leads: Lead[], f: LeadFilters): Lead[] {
  const today = new Date().toISOString().slice(0, 10);
  const search = f.search?.trim().toLowerCase() ?? "";

  let range;
  try { range = boardDateRange(f); } catch { return []; }
  return leads.filter((l) => {
    if (range.from || range.before) {
      const raw = l[range.field];
      if (!raw) return false;
      const stamp = Date.parse(raw);
      if (!Number.isFinite(stamp) || (range.from && stamp < Date.parse(range.from)) ||
          (range.before && stamp >= Date.parse(range.before))) return false;
    }
    // "Sem responsável" é sem dono NENHUM — lead de dono agente tem dono.
    if (
      f.owner === "unassigned" &&
      (l.owner_user_id !== null || l.owner_agent_id !== null)
    )
      return false;
    if (f.owner && f.owner !== "any" && f.owner !== "unassigned") {
      const agentId = parseAgentOwnerFilter(f.owner);
      if (agentId) {
        if (l.owner_agent_id !== agentId) return false;
      } else if (l.owner_user_id !== f.owner) {
        return false;
      }
    }
    if (f.status && f.status !== "all" && l.status !== f.status) return false;
    if (f.tag && !l.tags.includes(f.tag)) return false;
    if (f.lostReason && !motivoCasaComFiltro(l.lost_reason, f.lostReason)) return false;
    if (!leadPassaNoFiltroDeQualificacao(l.qualification, f.qualification)) return false;
    if (
      search &&
      !`${l.title} ${l.description ?? ""}`.toLowerCase().includes(search)
    )
      return false;
    if (typeof f.valueCentsMin === "number" && (l.value_cents ?? 0) < f.valueCentsMin)
      return false;
    if (typeof f.valueCentsMax === "number" && (l.value_cents ?? 0) > f.valueCentsMax)
      return false;
    if (f.overdueOnly) {
      if (l.status !== "open") return false;
      if (!l.expected_close_date || l.expected_close_date >= today) return false;
    }
    return true;
  });
}
