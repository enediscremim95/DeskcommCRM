import { afterEach, describe, expect, it, vi } from "vitest";
import { decideSharedEvent, listSharedTriage } from "./shared-triage";

const f = vi.hoisted(() => ({
  query: vi.fn(),
  txQuery: vi.fn(),
  release: vi.fn(),
  replay: vi.fn(),
  connect: vi.fn(),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: f.query, connect: f.connect }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/app/api/v1/webhooks/in/[token]/route", () => ({ replaySharedForm: f.replay }));
const a = "cc200000-0000-4000-8000-000000000001";
const b = "cc200000-0000-4000-8000-000000000002";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
function fixture() {
  vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", a + "," + b);
  f.query.mockResolvedValue({ rowCount: 1 });
  f.connect.mockResolvedValue({ query: f.txQuery, release: f.release });
  f.txQuery
    .mockResolvedValue({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [
        {
          id: "event",
          kind: "form",
          identity_key: "+12025550113",
          source_id: "source",
          source_org: a,
          local_channel: "logical",
          event_key: "stable",
          payload: { body: { name: "Fixture" } },
        },
      ],
    })
    .mockResolvedValueOnce({ rows: [{ path_token: "fixture-only" }] });
}
describe("escolha humana e reprocessamento", () => {
  it("retém uma entrada se a escrita no destino falhar", async () => {
    fixture();
    f.replay.mockRejectedValue(new Error("teste"));
    await expect(decideSharedEvent(a, "actor", "event", b, null)).rejects.toThrow("teste");
    expect(f.txQuery.mock.calls.some(([s]) => String(s).includes("set processed_at"))).toBe(false);
    expect(f.txQuery).toHaveBeenCalledWith("rollback");
    expect(f.release).toHaveBeenCalledOnce();
  });
  it("reprocessa a mesma origem e marca concluída só depois da confirmação", async () => {
    fixture();
    await decideSharedEvent(a, "actor", "event", b, null);
    expect(f.replay).toHaveBeenCalledWith(
      "fixture-only",
      "source",
      { name: "Fixture" },
      "stable",
      "+12025550113",
    );
    expect(f.txQuery.mock.calls.some(([s]) => String(s).includes("set processed_at"))).toBe(true);
    expect(f.txQuery).toHaveBeenCalledWith("commit");
  });
  it("não lê a fila quando a associação dupla não é comprovada", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", a + "," + b);
    f.query.mockResolvedValue({ rows: [] });
    expect(await listSharedTriage(a, "actor")).toBeNull();
    expect(f.query).toHaveBeenCalledTimes(1);
  });
});
