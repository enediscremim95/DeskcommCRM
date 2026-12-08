import { describe, expect, it } from "vitest";

import { applyFilters } from "@/lib/kanban/filters";
import { motivoCasaComFiltro } from "@/lib/leads/motivo-da-perda";
import type { Lead } from "@/lib/types/leads";

function lead(id: string, lost_reason: string | null): Lead {
  return {
    id,
    lost_reason,
    tags: [],
    status: lost_reason ? "lost" : "open",
    title: id,
    description: null,
    qualification: null,
  } as unknown as Lead;
}

const QUADRO = [
  lead("capital", "Sem capital para investir"),
  lead("legado", "Sem capital disponível"),
  lead("fornecedor", "Fornecedor"),
  lead("mudo", "no_response"),
  lead("outro", "other"),
  lead("jane", null),
];

describe("filtro por motivo de perda", () => {
  it("no Kanban e em Contatos, Sem capital para investir mostra só esse motivo e o legado equivalente", () => {
    const noQuadro = applyFilters(QUADRO, { lostReason: "Sem capital para investir" }).map(
      (item) => item.id,
    );
    const nosContatos = QUADRO.filter((item) =>
      motivoCasaComFiltro(item.lost_reason, "Sem capital para investir"),
    ).map((item) => item.id);

    expect(noQuadro).toEqual(["capital", "legado"]);
    expect(nosContatos).toEqual(["capital", "legado"]);
    expect(noQuadro).not.toContain("fornecedor");
    expect(nosContatos).not.toContain("mudo");
  });
});
