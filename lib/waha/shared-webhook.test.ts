import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAdminClient } from "@/lib/supabase/admin";
import { handleSharedWebhook } from "./shared-webhook";

const f = vi.hoisted(() => ({ dispatch: vi.fn(), intake: vi.fn(), query: vi.fn() }));
vi.mock(import("./ingest"), async (importOriginal) => ({
  ...(await importOriginal()),
  dispatchWahaEvent: f.dispatch,
}));
vi.mock(import("@/lib/channels/shared-intake"), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareSharedIntake: f.intake,
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: f.query }),
}));
const a = "cc200000-0000-4000-8000-000000000001";
const b = "cc200000-0000-4000-8000-000000000002";
const physical = {
  id: "physical",
  organization_id: a,
  warmup_started_at: null,
  is_warmup_complete: true,
};
const payload = {
  id: "false_12025550110@c.us_msg",
  from: "12025550110@c.us",
  body: "Projeto Dois",
  type: "chat",
};
const admin = {} as ReturnType<typeof createAdminClient>;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("entrada da sessão física", () => {
  it("usa o canal lógico da marca e só confirma depois de encontrar a mensagem gravada", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", a + "," + b);
    f.intake.mockResolvedValue({ org_id: b, local_channel_id: "local-two" });
    f.query.mockResolvedValue({ rowCount: 1 });
    const response = await handleSharedWebhook(
      admin,
      physical,
      { event: "message", payload },
      true,
      "request",
    );
    expect(response?.status).toBe(200);
    expect(f.intake).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: "+12025550110",
        additionalEvidence: ["project:projeto dois"],
      }),
    );
    expect(f.dispatch.mock.calls[0]?.[1]).toMatchObject({ id: "local-two", organization_id: b });
    f.query.mockResolvedValue({ rowCount: 0 });
    expect(
      (await handleSharedWebhook(admin, physical, { event: "message.any", payload }, true, "retry"))
        ?.status,
    ).toBe(503);
    expect(f.intake.mock.calls[0]?.[0].eventId).toBe(f.intake.mock.calls[1]?.[0].eventId);
  });
  it("retém o desconhecido antes do primeiro despacho e exige autenticação", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", a + "," + b);
    expect(
      (await handleSharedWebhook(admin, physical, { event: "message", payload }, false, "test"))
        ?.status,
    ).toBe(401);
    expect(f.intake).not.toHaveBeenCalled();
    f.intake.mockResolvedValue({ org_id: null, local_channel_id: null });
    expect(
      (await handleSharedWebhook(admin, physical, { event: "message", payload }, true, "test"))
        ?.status,
    ).toBe(202);
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it("o eco que chega durante o envio não cria uma segunda mensagem", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", a + "," + b);
    f.intake.mockResolvedValue({ org_id: b, local_channel_id: "local-two" });
    f.query.mockResolvedValue({ rowCount: 1 });
    const echo = {
      ...payload,
      id: "true_12025550110@c.us_msg",
      fromMe: true,
      to: "12025550110@c.us",
    };
    expect(
      (
        await handleSharedWebhook(
          admin,
          physical,
          { event: "message.any", payload: echo },
          true,
          "test",
        )
      )?.status,
    ).toBe(503);
    expect(f.dispatch).not.toHaveBeenCalled();
  });
});
