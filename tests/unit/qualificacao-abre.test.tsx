import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

import { LeadQualification } from "@/components/leads/LeadQualification";
import type { Lead } from "@/lib/types/leads";

const lead = { id: "lead-1", pipeline_id: "pipe-1", qualification: null } as Lead;

describe("estrela de qualificação", () => {
  it("abre a escala e o clique não sobe para o card", async () => {
    const noCard = vi.fn();
    render(
      <div onPointerDown={noCard} onClick={noCard}>
        <LeadQualification lead={lead} canEdit />
      </div>,
    );

    const estrela = screen.getByRole("button", { name: /Qualificação/ });
    fireEvent.pointerDown(estrela);
    expect(noCard).not.toHaveBeenCalled();

    fireEvent.click(estrela);
    expect(await screen.findAllByRole("menuitem")).toHaveLength(5);
    expect(noCard).not.toHaveBeenCalled();
  });
});
