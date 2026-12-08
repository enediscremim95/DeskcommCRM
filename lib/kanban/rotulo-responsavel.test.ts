import { describe, expect, it } from "vitest";

import { rotulosDeResponsaveis } from "./rotulo-responsavel";

const t = (s: string) => s;

describe("rótulo de responsável sem nome", () => {
  it("separa dois 'Sem nome' pelo papel e, se o papel repetir, pelo id", () => {
    const rotulos = rotulosDeResponsaveis(
      [
        { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa1111", nome: null, papel: "admin" },
        { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb2222", nome: "  ", papel: "agent" },
        { id: "cccccccc-cccc-4ccc-8ccc-cccccccc3333", nome: null, papel: "agent" },
        { id: "dddddddd-dddd-4ddd-8ddd-dddddddd4444", nome: "Ana", papel: "manager" },
      ],
      "Sem nome",
      t,
    );

    expect(rotulos.get("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa1111")).toBe("Sem nome · Administrador");
    expect(rotulos.get("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb2222")).toBe("Sem nome · Atendente · 2222");
    expect(rotulos.get("cccccccc-cccc-4ccc-8ccc-cccccccc3333")).toBe("Sem nome · Atendente · 3333");
    expect(rotulos.get("dddddddd-dddd-4ddd-8ddd-dddddddd4444")).toBe("Ana");
  });
});
