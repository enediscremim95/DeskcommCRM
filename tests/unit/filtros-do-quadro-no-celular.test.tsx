import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "user-1" }),
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
vi.mock("@/hooks/kanban/useAssignableAgents", () => ({
  useAssignableAgents: () => ({ data: [] }),
}));

import { FilterBar } from "@/components/kanban/FilterBar";

describe("filtros do quadro no celular", () => {
  it("começa recolhido e mostra quantos filtros estão ativos", () => {
    render(
      <FilterBar
        filters={{ lostReason: "Sem capital para investir", qualification: 2, status: "lost" }}
        onChange={vi.fn()}
        leads={[]}
      />,
    );

    const botao = screen.getByRole("button", { name: "Filtros (3)" });
    expect(botao).toHaveAttribute("aria-expanded", "false");
    expect(botao.parentElement?.className).toContain("md:hidden");
    const painel = document.getElementById("filtros-do-quadro");
    expect(painel?.className).toContain("max-md:hidden");
    expect(painel?.className).not.toContain("sticky");

    fireEvent.click(botao);
    expect(botao).toHaveAttribute("aria-expanded", "true");
    expect(painel?.className).not.toContain("max-md:hidden");
  });
});
