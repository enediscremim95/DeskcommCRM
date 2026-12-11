import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSharedInboxReply } from "./shared-inbox";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({ query }) }));

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";
const logical = { provider: "waha" as const, waha_session_name: "local", status: "STOPPED" };

afterEach(() => {
  vi.unstubAllEnvs();
  query.mockReset();
});

describe("transporte do Inbox compartilhado", () => {
  it("preserva o transporte das organizações fora do par", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", [first, second].join(","));
    expect(await resolveSharedInboxReply(third, "c", logical, "req")).toBe(logical);
    expect(query).not.toHaveBeenCalled();
  });
  it("usa a mesma referência física verificada pelo banco", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", [first, second].join(","));
    query.mockResolvedValue({ rows: [{ session_name: "physical", session_status: "WORKING" }] });
    expect(await resolveSharedInboxReply(second, "c", logical, "req")).toEqual({
      provider: "waha",
      waha_session_name: "physical",
      status: "WORKING",
    });
    expect(query.mock.calls[0]?.[1]).toEqual([second, "c"]);
  });
  it("nega sem atribuição e propaga indisponibilidade sem escolher outra sessão", async () => {
    vi.stubEnv("SHARED_INBOX_ORGANIZATIONS", [first, second].join(","));
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error("indisponível"));
    await expect(resolveSharedInboxReply(first, "c", logical, "req")).rejects.toMatchObject({
      status: 403,
    });
    await expect(resolveSharedInboxReply(first, "c", logical, "req")).rejects.toThrow(
      "indisponível",
    );
  });
});
