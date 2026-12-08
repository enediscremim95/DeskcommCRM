import { describe, expect, it } from "vitest";

import type { Lead } from "@/lib/types/leads";

import {
  applyFilters,
  filtroDeClienteAtivo,
  parseBoardFilterPreference,
  preferenciaAplicavel,
  serializeBoardFilterPreference,
  totalDaColunaFiltrada,
} from "./filters";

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

  it("reabre o dono gravado e não a situação", () => {
    const saved = parseBoardFilterPreference('{"owner":"user-1","status":"lost"}');
    expect(preferenciaAplicavel(saved, false)).toEqual({ owner: "user-1" });
    expect(preferenciaAplicavel({ status: "lost" }, false)).toBeNull();
    expect(preferenciaAplicavel(saved, true)).toBeNull();
  });
});

describe("contagem da coluna com filtro", () => {
  it("situação perdida conta os cards visíveis, não o total da etapa", () => {
    expect(filtroDeClienteAtivo({ status: "lost" })).toBe(true);
    expect(filtroDeClienteAtivo({ status: "all" })).toBe(false);
    expect(filtroDeClienteAtivo({})).toBe(false);
    expect(totalDaColunaFiltrada(0, 11, true)).toBe(0);
    expect(totalDaColunaFiltrada(2, 11, true)).toBe(2);
    expect(totalDaColunaFiltrada(3, 11, false)).toBe(11);
    expect(totalDaColunaFiltrada(3, undefined, false)).toBe(3);
  });

  it("motivo da perda e qualificação sozinhos também contam os cards visíveis", () => {
    expect(filtroDeClienteAtivo({ lostReason: "Sem capital para investir" })).toBe(true);
    expect(filtroDeClienteAtivo({ qualification: 1 })).toBe(true);
    expect(filtroDeClienteAtivo({ qualification: "none" })).toBe(true);
    expect(filtroDeClienteAtivo({})).toBe(false);
  });

  it("com mais páginas o filtro não publica a contagem parcial", () => {
    const parcial = totalDaColunaFiltrada(19, 284, true, true);
    expect(parcial).toBeNull();
    expect(parcial).not.toBe(19);
    expect(totalDaColunaFiltrada(19, 284, true, false)).toBe(19);
  });
});
