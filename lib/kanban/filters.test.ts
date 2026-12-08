import { describe, expect, it } from "vitest";

import { applyFilters, parseBoardFilterPreference, serializeBoardFilterPreference } from "./filters";
import type { Lead } from "@/lib/types/leads";

describe("preferências dos filtros do quadro", () => {
  it("persiste apenas negociações e situação", () => {
    expect(
      serializeBoardFilterPreference({
        owner: "user-1",
        status: "lost",
        search: "não persistir",
        tag: "vip",
      }),
    ).toBe('{"owner":"user-1","status":"lost"}');
  });

  it("filtra pelo motivo de perda gravado no lead", () => {
    const leads = [
      { id: "1", lost_reason: "Fornecedor", tags: [], status: "lost" },
      { id: "5", lost_reason: "no_response", tags: [], status: "lost" },
    ] as unknown as Lead[];

    expect(applyFilters(leads, { lostReason: "Fornecedor" }).map((lead) => lead.id)).toEqual(["1"]);
    expect(applyFilters(leads, { lostReason: "Sem contato / +7 tentativas" }).map((lead) => lead.id)).toEqual(["5"]);
  });

  it("ignora JSON inválido e situação desconhecida", () => {
    expect(parseBoardFilterPreference("não-json")).toBeNull();
    expect(parseBoardFilterPreference('{"owner":"user-1","status":"x"}')).toEqual({
      owner: "user-1",
      status: undefined,
    });
  });
});
