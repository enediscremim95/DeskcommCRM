import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LoseLeadDialog } from "./LoseLeadDialog";

const mutateAsync = vi.fn(async () => ({ data: { id: "lead-1" } }));

vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => (texto: string) => texto,
}));

vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useLoseLead: () => ({ mutateAsync, isPending: false }),
}));

function renderDialog(lostReasons?: string[]) {
  return render(
    <LoseLeadDialog
      open
      onOpenChange={vi.fn()}
      leadId="lead-1"
      pipelineId="pipeline-1"
      lostReasons={lostReasons}
    />,
  );
}

beforeEach(() => mutateAsync.mockClear());
afterEach(cleanup);

describe("LoseLeadDialog", () => {
  it("mostra as 15 opções nesta ordem e envia o rótulo no Confirmar", async () => {
    renderDialog(["lista que não pode substituir as 15"]);

    const radios = screen.getAllByRole("radio").map((radio) => radio.getAttribute("value"));
    expect(radios).toEqual([
      "Região indisponível",
      "Dados inválidos/Fake",
      "Duplicidade",
      "Fornecedor",
      "Teste",
      "Motivos pessoais",
      "Não se identificou com o modelo",
      "Sem capital para investir",
      "Fora do perfil de investimento",
      "Optou por outra franquia",
      "Projeto para o futuro",
      "Perfil não aprovado",
      "Sem contato / +7 tentativas",
      "Sem interesse / Apenas curioso",
      "Outro",
    ]);
    expect(document.querySelector("[class*='max-h-']")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Fornecedor" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        leadId: "lead-1",
        input: {
          lost_reason: "Fornecedor",
          lost_reason_detail: null,
        },
      }),
    );
  });

  it("pede e envia detalhe para Outro", async () => {
    renderDialog();

    fireEvent.click(screen.getByRole("radio", { name: "Outro" }));
    fireEvent.change(screen.getByLabelText("Detalhe (opcional)"), {
      target: { value: "Região ainda não atendida" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        leadId: "lead-1",
        input: {
          lost_reason: "Outro",
          lost_reason_detail: "Região ainda não atendida",
        },
      }),
    );
  });
});
