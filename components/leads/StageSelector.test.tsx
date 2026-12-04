import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Stage } from "@/lib/kanban/types";
import { escolherEtapas } from "./escolher-etapas";
import { StageSelector } from "./StageSelector";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

const emAtendimento: Stage = {
  id: "atendimento",
  organization_id: "org-1",
  pipeline_id: "pipeline-1",
  name: "Em atendimento",
  slug: "em-atendimento",
  position: 0,
  color: null,
  is_won: false,
  is_lost: false,
  is_archived: false,
  expected_duration_hours: null,
};
const naoRespondeu: Stage = {
  ...emAtendimento,
  id: "sem-resposta",
  name: "Não respondeu",
  slug: "nao-respondeu",
  position: 1,
};
const props = { stageId: emAtendimento.id, canEdit: true };

describe("StageSelector", () => {
  it("exibe as etapas em ordem no desktop e permite escolher pelo diálogo no celular", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<StageSelector {...props} stages={[naoRespondeu, emAtendimento]} onSelect={onSelect} isError />);

    const lista = screen.getByRole("list", { name: "Etapas do funil" });
    const [atual, seguinte] = within(lista).getAllByRole("button");
    expect(atual).toHaveAccessibleName("Em atendimento");
    expect(atual).toHaveAttribute("aria-current", "step");
    expect(atual).toBeDisabled();
    expect(seguinte).toHaveAccessibleName("Não respondeu");
    await user.click(seguinte!);
    expect(onSelect).toHaveBeenCalledWith(naoRespondeu);

    await user.click(screen.getByRole("button", { name: "Etapa: Em atendimento" }));
    const dialogo = screen.getByRole("dialog", { name: "Escolher etapa" });
    await user.click(within(dialogo).getByRole("button", { name: "Não respondeu" }));
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith(naoRespondeu);
    expect(screen.queryByTestId("lead-stage-selector-unavailable")).not.toBeInTheDocument();
  });

  it("avisa quando a consulta falha e permite tentar de novo", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<StageSelector {...props} stages={[]} onSelect={vi.fn()} isError onRetry={onRetry} />);

    const aviso = screen.getByRole("alert");
    expect(aviso).toHaveAttribute("data-testid", "lead-stage-selector-unavailable");
    expect(aviso).toHaveTextContent("Etapas indisponíveis no momento.");
    const botao = screen.getByRole("button", { name: "Tentar de novo" });
    expect(botao).toHaveClass("min-h-11");
    await user.click(botao);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("mostra o carregamento enquanto aguarda as etapas", () => {
    render(<StageSelector {...props} stages={[]} onSelect={vi.fn()} isLoading />);

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("data-testid", "lead-stage-selector-loading");
    expect(status).toHaveTextContent("Carregando etapas…");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("avisa quando a consulta termina com uma lista vazia", () => {
    render(<StageSelector {...props} stages={[]} onSelect={vi.fn()} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Etapas indisponíveis no momento.");
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });
});

describe("escolherEtapas", () => {
  it("prefere as etapas da consulta e conserva a última lista do mesmo funil", () => {
    const inicial = { pipelineId: emAtendimento.pipeline_id, stages: [emAtendimento] };
    const novas = [emAtendimento, naoRespondeu];
    const atualizado = escolherEtapas(novas, inicial, inicial.pipelineId);

    expect(atualizado.stages).toBe(novas);
    expect(escolherEtapas(undefined, atualizado, inicial.pipelineId)).toBe(atualizado);
    expect(escolherEtapas([], atualizado, inicial.pipelineId)).toBe(atualizado);
    expect(escolherEtapas(novas.map((stage) => ({ ...stage })), atualizado, inicial.pipelineId)).toBe(
      atualizado,
    );
  });

  it("descarta a lista anterior ao mudar de funil", () => {
    const inicial = { pipelineId: emAtendimento.pipeline_id, stages: [emAtendimento] };
    const outro = escolherEtapas(undefined, inicial, "pipeline-2");

    expect(outro).toEqual({ pipelineId: "pipeline-2", stages: [] });
    expect(escolherEtapas(undefined, outro, inicial.pipelineId).stages).toEqual([]);
  });
});
