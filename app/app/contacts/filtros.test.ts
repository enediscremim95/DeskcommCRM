import { describe, expect, it } from "vitest";

import { limparFiltrosDeContato } from "./filtros";

describe("limpar filtros de contatos", () => {
  it("zera motivo da perda e qualificação junto com os demais", () => {
    const limpo = limparFiltrosDeContato();
    expect(limpo.lostReason).toBeUndefined();
    expect(limpo.qualification).toBeUndefined();
    expect(limpo.search).toBe("");
    expect(limpo.tag).toBeUndefined();
    expect(limpo.source).toBeUndefined();
  });
});
