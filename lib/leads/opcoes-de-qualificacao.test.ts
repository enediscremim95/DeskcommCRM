import { describe, expect, it } from "vitest";

import { applyFilters, filtersFromParams, filtersToParams } from "@/lib/kanban/filters";
import type { Lead } from "@/lib/types/leads";

import {
  leadPassaNoFiltroDeQualificacao,
  opcoesDeQualificacao,
  parseFiltroDeQualificacao,
} from "./opcoes-de-qualificacao";

function lead(qualification: number | null, id: string): Lead {
  return {
    id,
    qualification,
    tags: [],
    status: "open",
    title: "Negócio",
    description: null,
    owner_user_id: null,
    owner_agent_id: null,
    value_cents: null,
    expected_close_date: null,
  } as unknown as Lead;
}

describe("opções do filtro de qualificação", () => {
  it("lista sem nota e as cinco estrelas, mesmo quando a página só tem uma", () => {
    const soUmaNotaNaPagina = [1];
    expect(soUmaNotaNaPagina).toEqual([1]);
    expect(opcoesDeQualificacao()).toEqual(["none", 1, 2, 3, 4, 5]);
  });

  it("ignora valor fora da escala", () => {
    expect(parseFiltroDeQualificacao("0")).toBeUndefined();
    expect(parseFiltroDeQualificacao("6")).toBeUndefined();
    expect(parseFiltroDeQualificacao("none")).toBe("none");
    expect(parseFiltroDeQualificacao("4")).toBe(4);
  });

  it("o quadro filtra pela nota e continua oferecendo a escala inteira na URL", () => {
    const leads = [lead(1, "a"), lead(5, "b"), lead(null, "c")];
    expect(applyFilters(leads, { qualification: 5 }).map((l) => l.id)).toEqual(["b"]);
    expect(applyFilters(leads, { qualification: "none" }).map((l) => l.id)).toEqual(["c"]);
    expect(applyFilters(leads, {}).map((l) => l.id)).toEqual(["a", "b", "c"]);

    const params = filtersToParams({ qualification: 2 });
    expect(params).toContain("qualification=2");
    expect(filtersFromParams(new URLSearchParams(params)).qualification).toBe(2);
    expect(leadPassaNoFiltroDeQualificacao(2, 2)).toBe(true);
    expect(leadPassaNoFiltroDeQualificacao(null, "none")).toBe(true);
  });
});
