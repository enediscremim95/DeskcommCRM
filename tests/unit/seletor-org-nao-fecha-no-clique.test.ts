import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/shell/setActiveOrg", () => ({ setActiveOrg: vi.fn() }));

import { FOLGA_DO_CLIQUE_MS, fechamentoPrematuro } from "@/components/shell/TenantSwitcher";

describe("seletor de organização", () => {
  it("ignora o fechamento que chega junto com o clique que abriu", () => {
    const abertoEm = 1_000;
    expect(fechamentoPrematuro(abertoEm, abertoEm + 10)).toBe(true);
    expect(fechamentoPrematuro(abertoEm, abertoEm + FOLGA_DO_CLIQUE_MS)).toBe(false);
    expect(fechamentoPrematuro(0, FOLGA_DO_CLIQUE_MS + 5)).toBe(false);
  });
});
