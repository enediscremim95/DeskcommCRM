import { beforeEach, describe, expect, it, vi } from "vitest";

const agenda = vi.hoisted(() => ({
  protecaoAgendaSupabase: vi.fn(async () => new Map()),
}));

vi.mock("@/lib/agenda/protecao-followup", () => agenda);

import { COLUNAS_DO_LEAD_NO_RISCO, calculaBucketsAtuais } from "@/lib/leads/risk-seed";

describe("seed de risco em organizações grandes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("limita stages e cron_jobs a 100 ids e lança se um lote de cron_jobs falhar", async () => {
    const leads = Array.from({ length: 2_500 }, (_, index) => ({
      id: `lead-${index}`,
      stage_id: `stage-${index}`,
      contact_id: `contact-${index}`,
      last_activity_at: "2026-09-01T00:00:00.000Z",
      created_at: "2026-09-01T00:00:00.000Z",
    }));
    const lotes: Array<{ tabela: string; coluna: string; ids: string[] }> = [];
    let loteCron = 0;
    const admin = {
      from: (tabela: string) => {
        let idsIn: string[] = [];
        let faixa: { de: number; ate: number } | null = null;
        const q = {
          select: () => q,
          eq: () => q,
          gt: () => q,
          order: () => q,
          range: (de: number, ate: number) => {
            faixa = { de, ate };
            return q;
          },
          in: (coluna: string, ids: string[]) => {
            idsIn = ids;
            lotes.push({ tabela, coluna, ids: [...ids] });
            return q;
          },
          then: (resolve: (value: unknown) => unknown) => {
            if (tabela === "crm_leads") {
              // Sem range o PostgREST devolve no máximo 1000. O teste só passa
              // se a coleta pedir as páginas seguintes.
              const pagina = faixa ? leads.slice(faixa.de, faixa.ate + 1) : leads.slice(0, 1000);
              return Promise.resolve({ data: pagina, error: null }).then(resolve);
            }
            if (tabela === "crm_stages") {
              return Promise.resolve({
                data: idsIn.map((id) => ({ id, expected_duration_hours: 24 })),
                error: null,
              }).then(resolve);
            }
            if (tabela === "cron_jobs") {
              loteCron += 1;
              return Promise.resolve(
                loteCron === 3
                  ? { data: null, error: { message: "cron_jobs indisponível" } }
                  : { data: [], error: null },
              ).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          },
        };
        return q;
      },
    };

    await expect(
      calculaBucketsAtuais(admin as never, "org", new Date("2026-10-11T12:00:00.000Z")),
    ).rejects.toThrow("seed de risco (cron_jobs): cron_jobs indisponível");

    const filtrosGrandes = lotes.filter(
      (lote) =>
        (lote.tabela === "crm_stages" && lote.coluna === "id") ||
        (lote.tabela === "cron_jobs" && lote.coluna === "contact_id"),
    );
    expect(filtrosGrandes.length).toBeGreaterThan(3);
    expect(Math.max(...filtrosGrandes.map((lote) => lote.ids.length))).toBe(100);
    expect(agenda.protecaoAgendaSupabase).not.toHaveBeenCalled();
  });

  it("classifica os negócios abertos que passam do teto de 1000 do PostgREST", async () => {
    const leads = Array.from({ length: 2_500 }, (_, index) => ({
      id: `lead-${String(index).padStart(4, "0")}`,
      stage_id: "stage-1",
      contact_id: null,
      last_activity_at: "2026-09-01T00:00:00.000Z",
      created_at: "2026-09-01T00:00:00.000Z",
    }));
    const admin = {
      from: (tabela: string) => {
        let faixa: { de: number; ate: number } | null = null;
        const q = {
          select: () => q,
          eq: () => q,
          gt: () => q,
          order: () => q,
          range: (de: number, ate: number) => {
            faixa = { de, ate };
            return q;
          },
          in: () => q,
          then: (resolve: (value: unknown) => unknown) => {
            if (tabela === "crm_leads") {
              const pagina = faixa ? leads.slice(faixa.de, faixa.ate + 1) : leads.slice(0, 1000);
              return Promise.resolve({ data: pagina, error: null }).then(resolve);
            }
            if (tabela === "crm_stages") {
              return Promise.resolve({
                data: [{ id: "stage-1", expected_duration_hours: 24 }],
                error: null,
              }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          },
        };
        return q;
      },
    };

    const estados = await calculaBucketsAtuais(
      admin as never,
      "org",
      new Date("2026-10-11T12:00:00.000Z"),
    );
    expect(estados).toHaveLength(2_500);
    expect(estados.at(-1)?.leadId).toBe("lead-2499");
  });

  it("limita à detecção o `since` que a agenda faria nascer no futuro", async () => {
    const now = new Date("2026-10-14T12:00:00.000Z");
    agenda.protecaoAgendaSupabase.mockResolvedValueOnce(
      new Map([
        [
          "contact-1",
          {
            adiar: true,
            motivo: "agendado",
            appointment_id: "appointment-1",
            reavaliar_em: "2026-10-15T12:00:00.000Z",
          },
        ],
      ]),
    );
    const admin = {
      from: (tabela: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          gt: () => q,
          order: () => q,
          range: () => q,
          in: () => q,
          then: (resolve: (value: unknown) => unknown) => {
            if (tabela === "crm_leads") {
              return Promise.resolve({
                data: [
                  {
                    id: "lead-1",
                    stage_id: "stage-1",
                    pipeline_id: "pipeline-1",
                    title: "Freio",
                    contact_id: "contact-1",
                    last_activity_at: "2026-10-14T11:00:00.000Z",
                    created_at: "2026-10-14T11:00:00.000Z",
                  },
                ],
                error: null,
              }).then(resolve);
            }
            if (tabela === "crm_stages") {
              return Promise.resolve({
                data: [{ id: "stage-1", expected_duration_hours: 24 }],
                error: null,
              }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          },
        };
        return q;
      },
    };

    const [estado] = await calculaBucketsAtuais(admin as never, "org", now);

    expect(estado).toMatchObject({
      bucket: "em_voo",
      since: now,
      pipelineId: "pipeline-1",
      stageId: "stage-1",
      title: "Freio",
      contactId: "contact-1",
    });
  });

  it("a leitura do negócio já traz funil e título para a proposta não reler", () => {
    expect(COLUNAS_DO_LEAD_NO_RISCO).toContain("pipeline_id");
    expect(COLUNAS_DO_LEAD_NO_RISCO).toContain("title");
    expect(COLUNAS_DO_LEAD_NO_RISCO).toContain("stage_id");
  });
});
