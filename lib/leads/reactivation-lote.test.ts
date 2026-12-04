import { describe, expect, it } from "vitest";

import {
  abrirLoteDeReativacao,
  propoeReativacao,
  type CandidatoAReativacao,
} from "@/lib/leads/reactivation";

/**
 * Mede a passada que, em produção, disparava uma consulta por negócio frio.
 * O "antes" é `propoeReativacao` em loop — o caminho que o vigia usava.
 * O "depois" é o lote, com o mesmo relógio e os mesmos candidatos.
 */
const AGORA = new Date("2026-10-14T12:00:00.000Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const PIPE = "22222222-2222-4222-8222-222222222222";
const PIPE_VAZIO = "33333333-3333-4333-8333-333333333333";
const PIPE_QUEBRADO = "44444444-4444-4444-8444-444444444444";
const STAGE = "55555555-5555-4555-8555-555555555555";
const STAGE_ALVO = "66666666-6666-4666-8666-666666666666";
const STAGE_OUTRA = "99999999-9999-4999-8999-999999999999";
const RULE = "77777777-7777-4777-8777-777777777777";
const CHANNEL = "88888888-8888-4888-8888-888888888888";
const IN_VELHO = "2026-09-01T10:00:00.000Z";
const IN_NOVO = "2026-09-20T10:00:00.000Z";
const IN_MAIS_NOVO = "2026-09-21T10:00:00.000Z";
const PRAZO_FUTURO = "2026-12-01T00:00:00.000Z";
const PRAZO_PASSADO = "2026-10-01T00:00:00.000Z";
const PAGINA = 1_000;

type Linha = Record<string, unknown>;
type NomeTabela =
  | "crm_leads"
  | "crm_pipelines"
  | "automation_rules"
  | "crm_stages"
  | "crm_lead_reactivations"
  | "conversations"
  | "agent_inbox_items";

interface Mundo {
  tabelas: Record<NomeTabela, Linha[]>;
  falhaInbox: Set<string>;
  conflito: Set<string>;
  rejeitarRangeDeReativacao: boolean;
  seq: number;
}

interface Contagem {
  total: number;
  porTabela: Record<string, number>;
}

function uid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(10).padStart(12, "0")}`;
}

function mundoVazio(): Mundo {
  return {
    tabelas: {
      crm_leads: [],
      crm_pipelines: [],
      automation_rules: [],
      crm_stages: [],
      crm_lead_reactivations: [],
      conversations: [],
      agent_inbox_items: [],
    },
    falhaInbox: new Set(),
    conflito: new Set(),
    rejeitarRangeDeReativacao: false,
    seq: 0,
  };
}

function clonar(mundo: Mundo): Mundo {
  const tabelas = {} as Mundo["tabelas"];
  for (const nome of Object.keys(mundo.tabelas) as NomeTabela[]) {
    tabelas[nome] = mundo.tabelas[nome].map((linha) => ({ ...linha }));
  }
  return {
    tabelas,
    falhaInbox: new Set(mundo.falhaInbox),
    conflito: new Set(mundo.conflito),
    rejeitarRangeDeReativacao: mundo.rejeitarRangeDeReativacao,
    seq: 0,
  };
}

function consultasDePagina(linhas: number): number {
  return Math.floor(linhas / PAGINA) + 1;
}

class Cadeia {
  private predicados: Array<(linha: Linha) => boolean> = [];
  private ordens: Array<{ col: string; asc: boolean }> = [];
  private limite: number | null = null;
  private faixa: { de: number; ate: number } | null = null;
  private op: "select" | "insert" | "delete" = "select";
  private payload: Linha | null = null;
  private cache: { data: unknown; error: { message: string } | null } | null = null;

  constructor(
    private mundo: Mundo,
    private contagem: Contagem,
    private tabela: NomeTabela,
  ) {}

  select(): this {
    return this;
  }

  eq(col: string, valor: unknown): this {
    this.predicados.push((linha) => linha[col] === valor);
    return this;
  }

  neq(col: string, valor: unknown): this {
    this.predicados.push((linha) => linha[col] !== valor);
    return this;
  }

  in(col: string, valores: readonly unknown[]): this {
    const conjunto = new Set(valores);
    this.predicados.push((linha) => conjunto.has(linha[col]));
    return this;
  }

  not(col: string, operador: string, valor: unknown): this {
    if (operador === "is" && valor === null) {
      this.predicados.push((linha) => linha[col] != null);
    }
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.ordens.push({ col, asc: opts?.ascending !== false });
    return this;
  }

  limit(n: number): this {
    this.limite = n;
    return this;
  }

  range(de: number, ate: number): this {
    this.faixa = { de, ate };
    return this;
  }

  insert(linha: Linha): this {
    this.op = "insert";
    this.payload = linha;
    return this;
  }

  delete(): this {
    this.op = "delete";
    return this;
  }

  maybeSingle(): Promise<{ data: unknown; error: { message: string } | null }> {
    const resultado = this.executar();
    if (resultado.error || !Array.isArray(resultado.data)) return Promise.resolve(resultado);
    if (resultado.data.length > 1) {
      return Promise.resolve({ data: null, error: { message: "multiple" } });
    }
    return Promise.resolve({ data: resultado.data[0] ?? null, error: null });
  }

  then(
    resolve: (valor: { data: unknown; error: { message: string } | null }) => unknown,
    reject?: (erro: unknown) => unknown,
  ): Promise<unknown> {
    return Promise.resolve(this.executar()).then(resolve, reject);
  }

  private executar(): { data: unknown; error: { message: string } | null } {
    if (this.cache) return this.cache;
    this.contagem.total += 1;
    this.contagem.porTabela[this.tabela] = (this.contagem.porTabela[this.tabela] ?? 0) + 1;
    this.cache = this.rodar();
    return this.cache;
  }

  private rodar(): { data: unknown; error: { message: string } | null } {
    if (
      this.mundo.rejeitarRangeDeReativacao &&
      this.tabela === "crm_lead_reactivations" &&
      this.faixa &&
      this.op === "select"
    ) {
      return { data: null, error: { message: "lote indisponível" } };
    }

    if (this.op === "insert") {
      const payload = this.payload ?? {};
      if (this.tabela === "agent_inbox_items" && this.mundo.falhaInbox.has(String(payload.ref_id))) {
        return { data: null, error: { message: "inbox falhou" } };
      }
      if (
        this.tabela === "crm_lead_reactivations" &&
        this.mundo.conflito.has(String(payload.lead_id))
      ) {
        return { data: null, error: { message: "duplicate" } };
      }
      const id = `gerado-${String(this.mundo.seq).padStart(4, "0")}`;
      this.mundo.seq += 1;
      const linha: Linha = { ...payload, id };
      if (this.tabela === "crm_lead_reactivations") {
        linha.status = payload.status ?? "pending";
        linha.proposed_at = payload.proposed_at ?? AGORA.toISOString();
      }
      this.mundo.tabelas[this.tabela].push(linha);
      return { data: { id }, error: null };
    }

    if (this.op === "delete") {
      this.mundo.tabelas[this.tabela] = this.mundo.tabelas[this.tabela].filter(
        (linha) => !this.predicados.every((predicado) => predicado(linha)),
      );
      return { data: null, error: null };
    }

    let linhas = this.mundo.tabelas[this.tabela].filter((linha) =>
      this.predicados.every((predicado) => predicado(linha)),
    );
    if (linhas.some((linha) => linha.erro === true)) {
      return { data: null, error: { message: "configuração indisponível" } };
    }
    if (this.ordens.length > 0) {
      linhas = [...linhas].sort((a, b) => {
        for (const ordem of this.ordens) {
          const av = a[ordem.col];
          const bv = b[ordem.col];
          if (av === bv) continue;
          if (av == null) return ordem.asc ? -1 : 1;
          if (bv == null) return ordem.asc ? 1 : -1;
          if (av < bv) return ordem.asc ? -1 : 1;
          return ordem.asc ? 1 : -1;
        }
        return 0;
      });
    }
    if (this.faixa) linhas = linhas.slice(this.faixa.de, this.faixa.ate + 1);
    else if (this.limite != null) linhas = linhas.slice(0, this.limite);
    return { data: linhas, error: null };
  }
}

function cliente(mundo: Mundo, contagem: Contagem) {
  return {
    from(tabela: NomeTabela) {
      return new Cadeia(mundo, contagem, tabela);
    },
  };
}

function semearConfig(mundo: Mundo) {
  mundo.tabelas.crm_pipelines.push({
    id: PIPE,
    organization_id: ORG,
    settings: {
      followup_approval: { automation_rule_id: RULE, resuggest_after_days: 14 },
    },
  });
  mundo.tabelas.crm_pipelines.push({
    id: PIPE_VAZIO,
    organization_id: ORG,
    settings: {},
  });
  mundo.tabelas.crm_pipelines.push({
    id: PIPE_QUEBRADO,
    organization_id: ORG,
    erro: true,
    settings: {},
  });
  mundo.tabelas.automation_rules.push({
    id: RULE,
    organization_id: ORG,
    name: "Retomada",
    trigger_event: "lead.stage_changed",
    is_active: true,
    conditions: [{ field: "event.to_stage_id", op: "eq", value: STAGE_ALVO }],
    actions: [{
      type: "send_whatsapp_message",
      config: { channel_session_id: CHANNEL, template: "Oi, ainda posso ajudar?" },
    }],
  });
  mundo.tabelas.crm_stages.push({
    id: STAGE_ALVO,
    pipeline_id: PIPE,
    organization_id: ORG,
    is_archived: false,
  });
}

function lead(
  n: number,
  extra: Partial<Linha> & { contact_id?: string | null; pipeline_id?: string; title?: string } = {},
): Linha {
  return {
    id: uid(n),
    organization_id: ORG,
    contact_id: uid(10_000 + n),
    pipeline_id: PIPE,
    stage_id: STAGE,
    title: `Negócio ${n}`,
    ...extra,
  };
}

function candidatoDe(linha: Linha, coldHours = 48, preload = false): CandidatoAReativacao {
  const base = { leadId: String(linha.id), coldHours };
  if (!preload) return base;
  return {
    ...base,
    contactId: (linha.contact_id as string | null) ?? null,
    pipelineId: String(linha.pipeline_id),
    stageId: String(linha.stage_id),
    title: String(linha.title),
  };
}

function decisao(
  leadId: string,
  n: number,
  extra: Partial<Linha>,
): Linha {
  return {
    id: uid(50_000 + n),
    lead_id: leadId,
    organization_id: ORG,
    status: "dismissed",
    proposed_at: "2026-08-01T00:00:00.000Z",
    stage_id_at_proposal: STAGE,
    last_inbound_at_at_proposal: IN_VELHO,
    resuggest_after_at: PRAZO_FUTURO,
    ...extra,
  };
}

interface Rodada {
  criadas: Array<{ leadId: string; expiresAt: string }>;
  erro: string | null;
  contagem: Contagem;
  reativacoes: Linha[];
  caixa: Linha[];
}

async function rodar(
  mundo: Mundo,
  candidatos: CandidatoAReativacao[],
  modo: "um" | "lote",
  requireApprovalConfig = true,
): Promise<Rodada> {
  const contagem: Contagem = { total: 0, porTabela: {} };
  const db = cliente(mundo, contagem);
  const criadas: Rodada["criadas"] = [];
  let erro: string | null = null;
  try {
    if (modo === "um") {
      for (const candidato of candidatos) {
        const proposta = await propoeReativacao(db as never, {
          organizationId: ORG,
          leadId: candidato.leadId,
          coldHours: candidato.coldHours,
          now: AGORA,
          requireApprovalConfig,
        });
        if (proposta) {
          criadas.push({ leadId: proposta.leadId, expiresAt: proposta.expiresAt.toISOString() });
        }
      }
    } else {
      const lote = await abrirLoteDeReativacao(db as never, {
        organizationId: ORG,
        now: AGORA,
        requireApprovalConfig,
        candidatos,
      });
      for (const candidato of candidatos) {
        const proposta = await lote.propor(candidato.leadId);
        if (proposta) {
          criadas.push({ leadId: proposta.leadId, expiresAt: proposta.expiresAt.toISOString() });
        }
      }
    }
  } catch (causa) {
    erro = causa instanceof Error ? causa.message : String(causa);
  }
  const campos = (linha: Linha) => ({
    lead_id: linha.lead_id,
    organization_id: linha.organization_id,
    status: linha.status,
    expires_at: linha.expires_at,
    automation_rule_id: linha.automation_rule_id ?? null,
    stage_id_at_proposal: linha.stage_id_at_proposal ?? null,
    last_inbound_at_at_proposal: linha.last_inbound_at_at_proposal ?? null,
    resuggest_after_at: linha.resuggest_after_at ?? null,
  });
  return {
    criadas,
    erro,
    contagem,
    reativacoes: mundo.tabelas.crm_lead_reactivations
      .filter((linha) => String(linha.id).startsWith("gerado-"))
      .map(campos),
    caixa: mundo.tabelas.agent_inbox_items.map((linha) => ({
      organization_id: linha.organization_id,
      kind: linha.kind,
      title: linha.title,
      body: linha.body,
      ref_id: linha.ref_id,
      metadata: linha.metadata,
    })),
  };
}

function cenarioMisto(): { mundo: Mundo; candidatos: CandidatoAReativacao[] } {
  const mundo = mundoVazio();
  semearConfig(mundo);
  const linhas = [
    lead(1, { contact_id: null, title: "Sem contato" }),
    lead(2, { pipeline_id: PIPE_VAZIO, title: "Sem regra" }),
    lead(3, { title: "Já sugerido" }),
    lead(4, { title: "Mesmo fato" }),
    lead(5, { title: "Respondeu" }),
    lead(6, { title: "Mudou de etapa" }),
    lead(7, { title: "Prazo venceu" }),
    lead(8, { title: "Primeira vez", }),
    lead(9, { title: "Caixa falha" }),
    lead(10, { title: "Corrida" }),
    lead(11, { title: "Duas conversas" }),
    lead(12, { title: "Duas decisões" }),
  ];
  mundo.tabelas.crm_leads.push(...linhas);
  mundo.tabelas.crm_lead_reactivations.push(
    {
      id: uid(40_003),
      lead_id: uid(3),
      organization_id: ORG,
      status: "pending",
    },
    decisao(uid(4), 4, {}),
    decisao(uid(5), 5, {}),
    decisao(uid(6), 6, { stage_id_at_proposal: STAGE_OUTRA }),
    decisao(uid(7), 7, { resuggest_after_at: PRAZO_PASSADO }),
    decisao(uid(12), 120, {
      proposed_at: "2026-07-01T00:00:00.000Z",
      stage_id_at_proposal: STAGE_OUTRA,
    }),
    decisao(uid(12), 121, {
      proposed_at: "2026-09-01T00:00:00.000Z",
      stage_id_at_proposal: STAGE,
      last_inbound_at_at_proposal: IN_NOVO,
      resuggest_after_at: PRAZO_FUTURO,
    }),
  );
  const conversa = (n: number, contactN: number, quando: string | null) => ({
    id: uid(60_000 + n),
    organization_id: ORG,
    contact_id: uid(10_000 + contactN),
    last_inbound_at: quando,
  });
  mundo.tabelas.conversations.push(
    conversa(1, 4, IN_VELHO),
    conversa(2, 5, IN_NOVO),
    conversa(3, 6, IN_VELHO),
    conversa(4, 7, IN_VELHO),
    conversa(5, 8, IN_VELHO),
    conversa(6, 9, IN_VELHO),
    conversa(7, 10, IN_VELHO),
    conversa(8, 11, null),
    conversa(9, 11, IN_VELHO),
    conversa(10, 11, IN_MAIS_NOVO),
    conversa(11, 12, IN_NOVO),
  );
  mundo.falhaInbox.add(uid(9));
  mundo.conflito.add(uid(10));
  return {
    mundo,
    candidatos: [
      candidatoDe(linhas[0]!, 48),
      candidatoDe(linhas[1]!, 48),
      candidatoDe(linhas[2]!, 48),
      candidatoDe(linhas[3]!, 48),
      candidatoDe(linhas[4]!, 48),
      candidatoDe(linhas[5]!, 24),
      candidatoDe(linhas[6]!, 48),
      candidatoDe(linhas[7]!, 72),
      candidatoDe(linhas[8]!, 48),
      candidatoDe(linhas[9]!, 48),
      candidatoDe(linhas[10]!, 48),
      candidatoDe(linhas[11]!, 48),
    ],
  };
}

describe("reativação em lote", () => {
  it("marca os mesmos negócios, com a mesma proposta, que a consulta de um em um", async () => {
    const cenario = cenarioMisto();
    const antes = await rodar(clonar(cenario.mundo), cenario.candidatos, "um");
    const depois = await rodar(clonar(cenario.mundo), cenario.candidatos, "lote");

    expect(depois.erro).toBe(antes.erro);
    expect(depois.criadas).toEqual(antes.criadas);
    expect(depois.reativacoes).toEqual(antes.reativacoes);
    expect(depois.caixa).toEqual(antes.caixa);
    expect(antes.criadas.map((item) => item.leadId)).toEqual([
      uid(5),
      uid(6),
      uid(7),
      uid(8),
      uid(11),
    ]);
    const primeiraVez = antes.reativacoes.find((linha) => linha.lead_id === uid(8));
    expect(primeiraVez).toMatchObject({
      expires_at: new Date(AGORA.getTime() + 72 * 3_600_000).toISOString(),
      stage_id_at_proposal: STAGE,
      last_inbound_at_at_proposal: IN_VELHO,
      automation_rule_id: RULE,
    });
    const duasConversas = antes.reativacoes.find((linha) => linha.lead_id === uid(11));
    expect(duasConversas?.last_inbound_at_at_proposal).toBe(IN_MAIS_NOVO);
    expect(depois.contagem.total).toBeLessThan(antes.contagem.total);
  });

  it("configuração quebrada estoura no mesmo negócio e não grava o seguinte", async () => {
    const base = mundoVazio();
    semearConfig(base);
    const semContato = lead(1, { contact_id: null });
    const quebrado = lead(2, { pipeline_id: PIPE_QUEBRADO, title: "Funil quebrado" });
    const seguinte = lead(3, { title: "Devia nascer" });
    base.tabelas.crm_leads.push(semContato, quebrado, seguinte);
    base.tabelas.crm_lead_reactivations.push({
      id: uid(40_002),
      lead_id: uid(2),
      organization_id: ORG,
      status: "pending",
    });
    const candidatos = [semContato, quebrado, seguinte].map((linha) => candidatoDe(linha));

    const antes = await rodar(clonar(base), candidatos, "um");
    const depois = await rodar(clonar(base), candidatos, "lote");

    expect(antes.erro).toBe("configuração do follow-up: configuração indisponível");
    expect(depois.erro).toBe(antes.erro);
    expect(depois.criadas).toEqual([]);
    expect(antes.criadas).toEqual([]);
    expect(depois.reativacoes).toEqual([]);
  });

  it("se a leitura em lote falha, o resultado volta a ser o de um lead por vez", async () => {
    const cenario = cenarioMisto();
    cenario.mundo.rejeitarRangeDeReativacao = true;
    const antes = await rodar(clonar(cenario.mundo), cenario.candidatos, "um");
    const depois = await rodar(clonar(cenario.mundo), cenario.candidatos, "lote");
    expect(depois.erro).toBe(antes.erro);
    expect(depois.criadas).toEqual(antes.criadas);
    expect(depois.reativacoes).toEqual(antes.reativacoes);
    expect(depois.caixa).toEqual(antes.caixa);
  });

  it("2.000 negócios já sugeridos: de 10.000 consultas para a varredura mais a regra", async () => {
    const n = 2_000;
    const mundo = mundoVazio();
    semearConfig(mundo);
    const candidatos: CandidatoAReativacao[] = [];
    for (let i = 1; i <= n; i += 1) {
      const linha = lead(i, { title: `Negócio ${i}` });
      mundo.tabelas.crm_leads.push(linha);
      mundo.tabelas.crm_lead_reactivations.push({
        id: uid(70_000 + i),
        lead_id: uid(i),
        organization_id: ORG,
        status: "pending",
      });
      candidatos.push(candidatoDe(linha, 48, true));
    }

    const antes = await rodar(clonar(mundo), candidatos, "um");
    const depois = await rodar(clonar(mundo), candidatos, "lote");

    expect(antes.criadas).toEqual([]);
    expect(depois.criadas).toEqual([]);
    expect(antes.contagem.total).toBe(n * 5);
    expect(depois.contagem.total).toBe(consultasDePagina(n) + 3);
    expect(depois.contagem.porTabela.crm_leads ?? 0).toBe(0);
    expect(depois.contagem.porTabela.conversations ?? 0).toBe(0);
    expect(depois.contagem.porTabela.crm_lead_reactivations).toBe(consultasDePagina(n));
    expect(depois.contagem.porTabela.crm_pipelines).toBe(1);
    expect(depois.contagem.porTabela.automation_rules).toBe(1);
    expect(depois.contagem.porTabela.crm_stages).toBe(1);
    expect(depois.contagem.total).toBeLessThan(antes.contagem.total / 100);
  });

  it("30 negócios sem sugestão ainda nascem iguais, sem uma leitura por negócio", async () => {
    const n = 30;
    const mundo = mundoVazio();
    semearConfig(mundo);
    const candidatos: CandidatoAReativacao[] = [];
    for (let i = 1; i <= n; i += 1) {
      const linha = lead(i);
      mundo.tabelas.crm_leads.push(linha);
      mundo.tabelas.conversations.push({
        id: uid(80_000 + i),
        organization_id: ORG,
        contact_id: linha.contact_id,
        last_inbound_at: IN_VELHO,
      });
      candidatos.push(candidatoDe(linha, 48, true));
    }

    const antes = await rodar(clonar(mundo), candidatos, "um");
    const depois = await rodar(clonar(mundo), candidatos, "lote");

    expect(depois.erro).toBeNull();
    expect(depois.criadas).toEqual(antes.criadas);
    expect(depois.criadas).toHaveLength(n);
    expect(depois.reativacoes).toEqual(antes.reativacoes);
    expect(depois.caixa).toHaveLength(n);
    expect(antes.contagem.total).toBe(n * 9);
    expect(depois.contagem.total).toBe(consultasDePagina(0) + 3 + 1 + 1 + n + n);
    expect(depois.contagem.porTabela.crm_leads ?? 0).toBe(0);
    expect(depois.contagem.total).toBeLessThan(antes.contagem.total);
  });
});
