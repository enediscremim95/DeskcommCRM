import { describe, expect, it } from "vitest";

import {
  chaveDeCampanha,
  ehGastoDeAnuncio,
  montarRelatorioCpl,
  type GastoParaCpl,
  type LeadParaCpl,
} from "./cpl";

function lead(parcial: Partial<LeadParaCpl> & Pick<LeadParaCpl, "created_at">): LeadParaCpl {
  return {
    status: "lost",
    source: "webhook",
    source_metadata: {},
    lost_reason: "no_response",
    tags: [],
    ...parcial,
  };
}

function gasto(parcial: Partial<GastoParaCpl> & Pick<GastoParaCpl, "occurred_on" | "spend">): GastoParaCpl {
  return {
    platform: "meta_ads",
    campaign_name: "CP1 - 17-11 ( VIDEOS )",
    adset_name: "Embaixadora",
    ad_id: null,
    ad_name: "",
    ...parcial,
  };
}

describe("custo por lead", () => {
  it("não soma o anúncio junto com o conjunto — novembro não dobra", () => {
    const relatorio = montarRelatorioCpl({
      from: "2026-11-01",
      to: "2026-11-30",
      currency: "BRL",
      incluirImportados: false,
      leads: [
        lead({
          created_at: "2026-11-10T15:00:00.000Z",
          source_metadata: { utm_source: "fb", utm_campaign: "CP1 - 17-11 ( VIDEOS )", utm_term: "Embaixadora", utm_content: "Embaixadora" },
        }),
      ],
      gastos: [
        gasto({ occurred_on: "2026-11-10", spend: 5000.41 }),
        gasto({ occurred_on: "2026-11-10", spend: 4312, ad_id: "ad-1", ad_name: "Embaixadora" }),
      ],
    });

    expect(ehGastoDeAnuncio(gasto({ occurred_on: "2026-11-10", spend: 1, ad_name: "Embaixadora" }))).toBe(true);
    expect(relatorio.por_mes[0]?.gasto).toBeCloseTo(5000.41);
    expect(relatorio.por_mes[0]?.gasto).not.toBeCloseTo(9312.41);
    expect(relatorio.por_origem.find((linha) => linha.plataforma === "meta_ads")?.gasto).toBeCloseTo(5000.41);
    expect(relatorio.por_criativo[0]).toMatchObject({ nome: "Embaixadora", leads: 1, gasto: 4312 });
  });

  it("casa campanha ignorando pontuação e as palavras VIDEOS e IMAGENS", () => {
    expect(chaveDeCampanha("CP1 - 17-11 ( VIDEOS )")).toBe(chaveDeCampanha("CP1 17-11 - VIDEOS"));
    expect(chaveDeCampanha("CP1 - 17-11 ( VIDEOS )")).not.toBe(chaveDeCampanha("CP2 - 17-11 ( IMAGENS )"));

    const relatorio = montarRelatorioCpl({
      from: "2026-11-01",
      to: "2026-11-30",
      currency: "BRL",
      incluirImportados: false,
      leads: [
        lead({
          created_at: "2026-11-12T15:00:00.000Z",
          source_metadata: { utm_source: "ig", utm_campaign: "CP1 17-11 - VIDEOS" },
        }),
      ],
      gastos: [gasto({ occurred_on: "2026-11-12", spend: 100, campaign_name: "CP1 - 17-11 ( VIDEOS )" })],
    });

    expect(relatorio.por_campanha).toEqual([
      expect.objectContaining({ leads: 1, gasto: 100, cpl: 100 }),
    ]);
  });

  it("exclui teste e duplicado arquivado, e só traz importado quando o filtro pede", () => {
    const base = {
      from: "2026-09-01",
      to: "2026-09-30",
      currency: "BRL",
      gastos: [] as GastoParaCpl[],
      leads: [
        lead({ created_at: "2026-09-10T15:00:00.000Z", lost_reason: "Teste" }),
        lead({ created_at: "2026-09-10T15:00:00.000Z", source: "dedup_archive" }),
        lead({ created_at: "2026-09-10T15:00:00.000Z", source: "import", lost_reason: "no_response" }),
        lead({
          created_at: "2026-09-10T15:00:00.000Z",
          source_metadata: { utm_source: "google", utm_campaign: "Pesquisa" },
          lost_reason: "price",
        }),
      ],
    };

    const semImportado = montarRelatorioCpl({ ...base, incluirImportados: false });
    expect(semImportado.excluidos).toEqual({ teste: 1, duplicado_arquivado: 1, importado: 1 });
    expect(semImportado.por_mes[0]).toMatchObject({ leads: 1, perdidos: 1, gasto: null, cpl: null });
    expect(semImportado.por_motivo).toEqual([{ motivo: "price", perdidos: 1 }]);

    const comImportado = montarRelatorioCpl({ ...base, incluirImportados: true });
    expect(comImportado.excluidos.importado).toBe(0);
    expect(comImportado.por_mes[0]?.leads).toBe(2);
  });

  it("separa Google e Meta pelo utm_source e diz sem gasto quando o mês não tem linha", () => {
    const relatorio = montarRelatorioCpl({
      from: "2026-09-01",
      to: "2026-10-31",
      currency: "BRL",
      incluirImportados: false,
      leads: [
        lead({
          created_at: "2026-09-15T15:00:00.000Z",
          source_metadata: { utm_source: "fb", utm_content: "Fundadora" },
        }),
        lead({
          created_at: "2026-10-20T15:00:00.000Z",
          source_metadata: { utm_source: "google", utm_campaign: "Pesquisa" },
        }),
        lead({ created_at: "2026-10-21T02:30:00.000Z" }),
      ],
      gastos: [
        gasto({ occurred_on: "2026-10-20", platform: "google_ads", campaign_name: "Pesquisa", adset_name: "", spend: 1313.34 }),
        gasto({ occurred_on: "2026-10-20", platform: "meta_ads", spend: 4001.65, campaign_name: "Escala", adset_name: "Topo" }),
      ],
    });

    expect(relatorio.por_mes.map((mes) => [mes.mes, mes.gasto, mes.cpl])).toEqual([
      ["2026-09", null, null],
      ["2026-10", 5314.99, 5314.99 / 2],
    ]);
    // 21/10 02:30 UTC ainda é 20/10 em São Paulo, então os dois de outubro entram.
    expect(relatorio.por_mes[1]).toMatchObject({ leads: 2, leads_google: 1, leads_sem_origem: 1 });
    expect(relatorio.por_origem.find((linha) => linha.plataforma === "google_ads")).toMatchObject({
      leads: 1,
      gasto: 1313.34,
      cpl: 1313.34,
    });
    expect(relatorio.por_criativo[0]).toMatchObject({ nome: "Fundadora", leads: 1, gasto: null, cpl: null });
  });
});
