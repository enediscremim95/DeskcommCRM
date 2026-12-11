import { beforeEach, describe, expect, it, vi } from "vitest";
import { routeSharedForm } from "./shared-form";
import type { WebhookSourceSnapshot } from "./lead-reserve";

const f = vi.hoisted(() => ({ intake: vi.fn(), query: vi.fn() }));
vi.mock(import("@/lib/channels/shared-intake"), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareSharedIntake: f.intake,
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: f.query }),
}));
const source = {
  id: "form-one",
  organization_id: "first",
  name: "one",
  field_map: {},
  redirect_to: null,
} as WebhookSourceSnapshot;

describe("captação do par", () => {
  beforeEach(() => vi.resetAllMocks());
  it("usa as referências cadastradas e mantém funil e etapa da carteira já escolhida", async () => {
    const body = {
      phone: "+12025550111",
      empreendimento: "Projeto Dois",
      pagina: "labs.example/obra",
      external_id: "id",
    };
    f.intake.mockResolvedValue({ org_id: "second", local_channel_id: "local-two" });
    f.query.mockResolvedValue({
      rows: [
        {
          id: "form-two",
          organization_id: "second",
          default_pipeline_id: "pipeline-two",
          default_stage_id: "stage-two",
        },
      ],
    });
    const target = await routeSharedForm(source, body, JSON.stringify(body), "application/json");
    expect(f.intake).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: "form-one",
        phone: body.phone,
        additionalEvidence: ["project:projeto dois", "page:labs.example/obra"],
      }),
    );
    expect(target).toMatchObject({
      id: "form-two",
      organization_id: "second",
      default_pipeline_id: "pipeline-two",
      default_stage_id: "stage-two",
    });
  });
  it("mantém o formulário pendente sem consultar um funil quando o destino é incerto", async () => {
    f.intake.mockResolvedValue({ org_id: null, local_channel_id: null });
    expect(await routeSharedForm(source, { nome: "Fixture" }, "{}", "application/json")).toBeNull();
    expect(f.query).not.toHaveBeenCalled();
  });
});
