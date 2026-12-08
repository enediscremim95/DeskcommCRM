import { describe, expect, it } from "vitest";

import { unirMotivosDePerda } from "./filtros-do-quadro";

describe("filtro de motivo de perda", () => {
  it("une motivos gravados, configurados e canônicos sem repetir", () => {
    expect(
      unirMotivosDePerda([["Sem capital", "price"], ["price", "Outro"], ["no_response"]]),
    ).toEqual(["no_response", "Outro", "price", "Sem capital"]);
  });
});
