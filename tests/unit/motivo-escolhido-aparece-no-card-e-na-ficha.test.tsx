import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DadosCompletosDoLead } from "@/components/leads/DadosCompletosDoLead";
import { KanbanCard } from "@/components/kanban/KanbanCard";
import { LoseLeadDialog } from "@/components/kanban/LoseLeadDialog";
import type { Lead } from "@/lib/types/leads";

const mutateAsync = vi.fn(async (args: { input: { lost_reason: string } }) => ({
  data: {
    id: "lead-jane",
    status: "lost",
    lost_reason: args.input.lost_reason,
    lost_reason_detail: null,
    title: "Jane Santos",
    created_at: "2026-12-08T15:00:00.000Z",
    tags: [],
  },
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useUser: () => ({ timezone: "America/Sao_Paulo" }) }));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useLoseLead: () => ({ mutateAsync, isPending: false }),
}));
vi.mock("@hello-pangea/dnd", () => ({
  Draggable: ({
    children,
  }: {
    children: (
      provided: {
        innerRef: () => void;
        draggableProps: Record<string, unknown>;
        dragHandleProps: Record<string, unknown>;
      },
      snapshot: { isDragging: boolean },
    ) => React.ReactNode;
  }) =>
    children(
      { innerRef: () => undefined, draggableProps: {}, dragHandleProps: {} },
      { isDragging: false },
    ),
}));
vi.mock("@/components/kanban/KanbanCardActions", () => ({ KanbanCardActions: () => null }));
vi.mock("@/components/kanban/ConversaSlot", () => ({ ConversaSlot: () => null }));
vi.mock("@/components/kanban/NextActionSlot", () => ({ NextActionSlot: () => null }));
vi.mock("@/components/kanban/ReactivationSlot", () => ({ ReactivationSlot: () => null }));
vi.mock("@/components/kanban/ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/leads/LeadQualification", () => ({ LeadQualification: () => null }));

function lead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "lead-jane",
    organization_id: "org-1",
    pipeline_id: "pipeline-1",
    stage_id: "perdido",
    contact_id: null,
    title: "Jane Santos",
    description: null,
    status: "lost",
    qualification: null,
    lost_reason: "Sem capital para investir",
    position_in_stage: 1,
    value_cents: null,
    currency: "BRL",
    owner_user_id: null,
    owner_kind: null,
    owner_agent_id: null,
    assigned_at: null,
    last_activity_at: null,
    stage_entered_at: "2026-12-08T15:00:00.000Z",
    expected_close_date: null,
    closed_at: "2026-12-08T15:00:00.000Z",
    source: "manual",
    source_metadata: {},
    external_id: null,
    custom_fields: {},
    tags: [],
    created_at: "2026-12-08T15:00:00.000Z",
    updated_at: "2026-12-08T15:00:00.000Z",
    created_by_user_id: null,
    ...overrides,
  };
}

afterEach(cleanup);

describe("motivo escolhido em Marcar como perdido", () => {
  it("grava Fornecedor e Sem capital e os dois aparecem no card e no detalhe", async () => {
    render(
      <LoseLeadDialog open onOpenChange={vi.fn()} leadId="lead-jane" pipelineId="pipeline-1" />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Fornecedor" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        leadId: "lead-jane",
        input: { lost_reason: "Fornecedor", lost_reason_detail: null },
      }),
    );
    cleanup();

    const salvo = lead({ lost_reason: "Sem capital para investir" });
    render(
      <KanbanCard
        card={{
          id: salvo.id,
          title: salvo.title,
          valueCents: null,
          currency: "BRL",
          owner: { kind: null, name: null, agentVersion: null },
          stageName: "Perdido",
          hoursInStage: 1,
          isCooling: false,
          tags: [],
        }}
        lead={salvo}
        index={0}
        pipelineId="pipeline-1"
      />,
    );
    expect(screen.getByText("Sem capital para investir")).toBeTruthy();
    cleanup();

    render(<DadosCompletosDoLead lead={lead({ lost_reason: "no_response" })} stageName="Perdido" />);
    expect(screen.getByText("Sem contato / +7 tentativas")).toBeTruthy();
    expect(screen.queryByText("no_response")).toBeNull();

    cleanup();
    render(
      <DadosCompletosDoLead
        lead={lead({ lost_reason: "Sem capital disponível" })}
        stageName="Perdido"
      />,
    );
    expect(screen.getByText("Sem capital para investir")).toBeTruthy();
    expect(screen.queryByText("Sem capital disponível")).toBeNull();
  });
});
