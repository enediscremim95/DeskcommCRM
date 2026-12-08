import { describe, expect, it } from "vitest";

import {
  MOTIVOS_DE_PERDA,
  entradaDePerda,
  grupoDoFiltro,
  motivoCasaComFiltro,
  motivoDaPerdaLegivel,
  motivoPedeDetalhe,
  opcoesDeMotivoDaPerda,
  rotuloDoMotivo,
} from "./motivo-da-perda";

const t = (texto: string) => texto;

describe("as 15 opções de perda", () => {
  it("mantém rótulo e ordem, e o modal grava o rótulo em português", () => {
    expect(opcoesDeMotivoDaPerda(["lista antiga do funil"]).map((opcao) => opcao.label)).toEqual([
      ...MOTIVOS_DE_PERDA,
    ]);
    expect(opcoesDeMotivoDaPerda().map((opcao) => opcao.value)).toEqual([...MOTIVOS_DE_PERDA]);
    expect(entradaDePerda("Fornecedor", "")).toEqual({
      lost_reason: "Fornecedor",
      lost_reason_detail: null,
    });
    expect(entradaDePerda("Sem capital para investir", "texto solto")).toEqual({
      lost_reason: "Sem capital para investir",
      lost_reason_detail: null,
    });
  });

  it("traduz os códigos em inglês e o legado de capital, e não mostra a chave crua", () => {
    expect(rotuloDoMotivo("no_response")).toBe("Sem contato / +7 tentativas");
    expect(rotuloDoMotivo("other")).toBe("Outro");
    expect(rotuloDoMotivo("requested_by_customer")).toBe("Solicitado pelo cliente");
    expect(rotuloDoMotivo("cancelled_by_customer")).toBe("Cancelado pelo cliente");
    expect(rotuloDoMotivo("Sem capital disponível")).toBe("Sem capital para investir");
    expect(motivoDaPerdaLegivel("no_response", null, t)).toBe("Sem contato / +7 tentativas");
    expect(motivoDaPerdaLegivel("other", "Cliente pausou", t)).toBe("Outro: Cliente pausou");
    expect(motivoDaPerdaLegivel("Fornecedor", null, t)).toBe("Fornecedor");
  });

  it("agrupa o filtro: contato pega no_response, capital pega o legado, Outro pega o resto", () => {
    expect(grupoDoFiltro("no_response")).toBe("Sem contato / +7 tentativas");
    expect(motivoCasaComFiltro("no_response", "Sem contato / +7 tentativas")).toBe(true);
    expect(motivoCasaComFiltro("Sem capital disponível", "Sem capital para investir")).toBe(true);
    expect(motivoCasaComFiltro("Fornecedor", "Sem capital para investir")).toBe(false);
    for (const legado of ["other", "requested_by_customer", "cancelled_by_customer", "Preço antigo"]) {
      expect(motivoCasaComFiltro(legado, "Outro")).toBe(true);
      expect(motivoCasaComFiltro(legado, "Fornecedor")).toBe(false);
    }
    expect(motivoPedeDetalhe("Outro")).toBe(true);
    expect(entradaDePerda("Outro", "  Região ainda não atendida  ")).toEqual({
      lost_reason: "Outro",
      lost_reason_detail: "Região ainda não atendida",
    });
  });
});
