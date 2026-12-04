import type { SupabaseClient } from "@supabase/supabase-js";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import {
  deveSugerirNovamente,
  leUltimaRespostaDoContato,
  resolveConfiguracaoFollowupAprovavel,
  type ConfiguracaoFollowupAprovavel,
} from "@/lib/leads/followup-aprovavel";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";
import {
  IN_FILTER_DEFAULT_BATCH_SIZE,
  emLotes,
} from "@/lib/supabase/query-in-batches";

/**
 * A PROPOSTA DE REATIVAÇÃO: nasce quando o negócio esfria, vence sozinha, e o
 * vencimento tem destino.
 *
 * ⚠️ O PRAZO É O CORAÇÃO DISTO, e a forma vale além daqui: promessa cujo fim
 * depende de outra pessoa agir NÃO É PRAZO — é condição. Sem um fallback
 * declarado, ela não é quebrada por decisão: **expira sozinha e ninguém percebe
 * que decidiu**. Aqui o fallback é o item de caixa, e ele existe justamente
 * para o vencimento não ser silêncio.
 *
 * ⚠️ E O VENCIMENTO NÃO MEXE NO BUCKET DE RISCO. O bucket mede SILÊNCIO DO
 * CLIENTE; ninguém falou com ele, então nada mudou do lado dele. A inação foi do
 * TIME, e misturar as duas coisas corromperia o significado do bucket — um
 * negócio pareceria mais frio porque a gente demorou a decidir, não porque o
 * cliente sumiu mais.
 */

/** Nasce sem rascunho de propósito — ver `propoeReativacao`. */
export interface PropostaCriada {
  id: string;
  leadId: string;
  expiresAt: Date;
}

interface PedidoDeReativacao {
  organizationId: string;
  leadId: string;
  /** A MESMA janela que definiu o esfriamento — ver o cabeçalho da 0082. */
  coldHours: number;
  now?: Date;
  /** Worker automático só oferece botão quando a regra fixa está pronta. */
  requireApprovalConfig?: boolean;
}

interface LeadAlvo {
  contact_id: string | null;
  pipeline_id: string;
  stage_id: string;
  title: string;
}

interface FotografiaDaDecisao {
  stage_id_at_proposal: string | null;
  last_inbound_at_at_proposal: string | null;
  resuggest_after_at: string | null;
  proposed_at?: string;
  id?: string;
}

/**
 * Negócio já lido na classificação desta passada. Sem estes campos o lote
 * relê `crm_leads` — o caminho de um lead só continua fazendo isso.
 */
export interface CandidatoAReativacao {
  leadId: string;
  coldHours: number;
  contactId?: string | null;
  pipelineId?: string;
  stageId?: string;
  title?: string;
}

export interface LoteDeReativacao {
  propor(leadId: string): Promise<PropostaCriada | null>;
}

function candidatoTrazOLead(
  candidato: CandidatoAReativacao,
): candidato is CandidatoAReativacao & {
  contactId: string | null;
  pipelineId: string;
  stageId: string;
  title: string;
} {
  return (
    typeof candidato.pipelineId === "string" &&
    typeof candidato.stageId === "string" &&
    typeof candidato.title === "string" &&
    "contactId" in candidato
  );
}

function fotografiaParaRegra(snapshot: FotografiaDaDecisao | null) {
  // Linha anterior à 0273 não tem fotografia nem prazo. Ela não pode virar
  // supressão eterna; só decisões novas entram na regra.
  if (!snapshot?.stage_id_at_proposal || !snapshot.resuggest_after_at) return null;
  return {
    stageId: snapshot.stage_id_at_proposal,
    lastInboundAt: snapshot.last_inbound_at_at_proposal,
    resuggestAfterAt: snapshot.resuggest_after_at,
  };
}

function melhorFotografia(atual: FotografiaDaDecisao | undefined, candidata: FotografiaDaDecisao) {
  if (!atual) return candidata;
  const quandoAtual = atual.proposed_at ?? "";
  const quandoCandidata = candidata.proposed_at ?? "";
  if (quandoCandidata > quandoAtual) return candidata;
  if (quandoCandidata < quandoAtual) return atual;
  return (candidata.id ?? "") > (atual.id ?? "") ? candidata : atual;
}

async function gravarProposta(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    leadId: string;
    expiresAt: Date;
    now: Date;
    lead: LeadAlvo & { contact_id: string };
    config: ConfiguracaoFollowupAprovavel | null;
    lastInboundAt: string | null;
  },
): Promise<PropostaCriada | null> {
  const resuggestAfterAt = input.config
    ? new Date(input.now.getTime() + input.config.resuggestAfterDays * 24 * 3_600_000)
    : null;

  const { data, error } = await admin
    .from("crm_lead_reactivations")
    .insert({
      lead_id: input.leadId,
      organization_id: input.organizationId,
      expires_at: input.expiresAt.toISOString(),
      ...(input.config
        ? {
            automation_rule_id: input.config.automationRuleId,
            stage_id_at_proposal: input.lead.stage_id,
            last_inbound_at_at_proposal: input.lastInboundAt,
            resuggest_after_at: resuggestAfterAt!.toISOString(),
          }
        : {}),
    })
    .select("id")
    .maybeSingle();
  // Corrida com outro tick: o índice único parcial é quem decide, e perder a
  // corrida não é erro — é o outro tick tendo criado a mesma proposta.
  if (error || !data) return null;

  const proposalId = (data as { id: string }).id;
  if (!input.config) return { id: proposalId, leadId: input.leadId, expiresAt: input.expiresAt };

  const { error: inboxError } = await admin.from("agent_inbox_items").insert({
    organization_id: input.organizationId,
    kind: "followup_suggestion",
    severity: "info",
    title: `Retomar contato com ${input.lead.title}`,
    body: `Mensagem fixa: ${input.config.message}`,
    ref_kind: "lead",
    ref_id: input.leadId,
    metadata: {
      proposal_id: proposalId,
      automation_rule_id: input.config.automationRuleId,
      target_stage_id: input.config.targetStageId,
    },
  });
  if (inboxError) {
    await admin
      .from("crm_lead_reactivations")
      .delete()
      .eq("id", proposalId)
      .eq("organization_id", input.organizationId)
      .eq("status", "pending");
    return null;
  }

  // NÃO emite atividade ao nascer: o esfriamento já emitiu `lead_cooled` no
  // mesmo instante, e duas linhas para um acontecimento só fariam a timeline
  // parecer que o sistema fala sozinho. A proposta aparece no CARD; o que vira
  // linha é a DECISÃO sobre ela — ou a falta dela, no vencimento.
  return { id: proposalId, leadId: input.leadId, expiresAt: input.expiresAt };
}

/**
 * Propõe a reativação de um negócio que acabou de esfriar.
 *
 * ⚠️ O RASCUNHO NASCE VAZIO e o agente preenche depois. Se a proposta só
 * existisse com texto de LLM, uma indisponibilidade do provedor viraria
 * SILÊNCIO — e silêncio é exatamente a doença que esta wave existe para curar.
 * "Sem rascunho ainda" é um estado honesto que a tela sabe mostrar; "proposta
 * que não nasceu" não é estado nenhum, é ausência.
 *
 * Devolve `null` quando já existe proposta viva — o índice único parcial
 * garante no banco, e aqui a gente evita o erro em vez de tratá-lo.
 *
 * O vigia não usa esta função em loop: milhares de negócios frios viravam uma
 * consulta por negócio a cada 15 minutos. O caminho de um lead (MCP, sonda)
 * continua aqui. A passada inteira usa `abrirLoteDeReativacao`.
 */
export async function propoeReativacao(
  admin: SupabaseClient,
  input: PedidoDeReativacao,
): Promise<PropostaCriada | null> {
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + input.coldHours * 3_600_000);

  // ⚠️ NEGÓCIO SEM CONTATO NÃO RECEBE PROPOSTA, e isso não é detalhe: a
  // proposta é "retomar CONTATO", e o envio viaja por `cron_jobs`, que é
  // indexado por `contact_id`. Sem contato não há para quem enviar — a proposta
  // nasceria com um botão que não pode funcionar, e clicar nele produziria uma
  // decisão registrada sem consequência nenhuma. É a simulação de atenção pela
  // porta dos fundos.
  //
  // E não é caso de canto: 25% dos negócios não têm contato (medido na wave 6,
  // quando isso deixou o dossiê mudo). Eles continuam esfriando e aparecendo no
  // radar — o que muda é que a saída deles é humana, não automática.
  const { data: alvo } = await admin
    .from("crm_leads")
    .select("contact_id, pipeline_id, stage_id, title")
    .eq("id", input.leadId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  const lead = alvo as LeadAlvo | null;
  if (!lead?.contact_id) return null;

  const config = await resolveConfiguracaoFollowupAprovavel(
    admin,
    input.organizationId,
    lead.pipeline_id,
  );
  if (!config && input.requireApprovalConfig) return null;

  const { data: viva } = await admin
    .from("crm_lead_reactivations")
    .select("id")
    .eq("lead_id", input.leadId)
    .eq("status", "pending")
    .maybeSingle();
  if (viva) return null;

  let lastInboundAt: string | null = null;
  if (config) {
    lastInboundAt = await leUltimaRespostaDoContato(
      admin,
      input.organizationId,
      lead.contact_id,
    );

    const { data: ultima } = await admin
      .from("crm_lead_reactivations")
      .select("id, stage_id_at_proposal, last_inbound_at_at_proposal, resuggest_after_at")
      .eq("lead_id", input.leadId)
      .neq("status", "pending")
      .order("proposed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!deveSugerirNovamente(
      fotografiaParaRegra(ultima as FotografiaDaDecisao | null),
      { stageId: lead.stage_id, lastInboundAt },
      now,
    )) return null;
  }

  return gravarProposta(admin, {
    organizationId: input.organizationId,
    leadId: input.leadId,
    expiresAt,
    now,
    lead: { ...lead, contact_id: lead.contact_id },
    config,
    lastInboundAt,
  });
}

async function lerPendentes(admin: SupabaseClient, organizationId: string): Promise<Set<string>> {
  const rows = await fetchAllPages<{ lead_id: string }>(
    (from, to) =>
      admin
        .from("crm_lead_reactivations")
        .select("id, lead_id")
        .eq("organization_id", organizationId)
        .eq("status", "pending")
        .order("id", { ascending: true })
        .range(from, to),
    { resource: "crm_lead_reactivations.pendentes", logContext: { organizationId } },
  );
  return new Set(rows.map((row) => row.lead_id));
}

async function lerLeadsEmLote(
  admin: SupabaseClient,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, LeadAlvo | null | "falha">> {
  const leads = new Map<string, LeadAlvo | null | "falha">();
  for (const lote of emLotes(ids, IN_FILTER_DEFAULT_BATCH_SIZE)) {
    try {
      const { data, error } = await admin
        .from("crm_leads")
        .select("id, contact_id, pipeline_id, stage_id, title")
        .eq("organization_id", organizationId)
        .in("id", lote);
      if (error) {
        for (const id of lote) leads.set(id, "falha");
        continue;
      }
      const achados = new Set<string>();
      for (const row of (data ?? []) as Array<LeadAlvo & { id: string }>) {
        achados.add(row.id);
        leads.set(row.id, {
          contact_id: row.contact_id,
          pipeline_id: row.pipeline_id,
          stage_id: row.stage_id,
          title: row.title,
        });
      }
      for (const id of lote) {
        if (!achados.has(id)) leads.set(id, null);
      }
    } catch {
      for (const id of lote) leads.set(id, "falha");
    }
  }
  return leads;
}

interface FatosDaPassada {
  entrada: Map<string, string | null>;
  decisao: Map<string, FotografiaDaDecisao | null>;
  entradaFalhou: Set<string>;
  decisaoFalhou: Set<string>;
}

async function lerEntradasEmLote(
  admin: SupabaseClient,
  organizationId: string,
  contactIds: readonly string[],
): Promise<{ valores: Map<string, string | null>; falhou: Set<string> }> {
  const valores = new Map<string, string | null>(contactIds.map((id) => [id, null]));
  const falhou = new Set<string>();
  const melhor = new Map<string, { at: string; id: string }>();
  for (const lote of emLotes(contactIds, IN_FILTER_DEFAULT_BATCH_SIZE)) {
    try {
      const rows = await fetchAllPages<{ id: string; contact_id: string; last_inbound_at: string }>(
        (from, to) =>
          admin
            .from("conversations")
            .select("id, contact_id, last_inbound_at")
            .eq("organization_id", organizationId)
            .in("contact_id", lote)
            .not("last_inbound_at", "is", null)
            .order("id", { ascending: true })
            .range(from, to),
        { resource: "conversations.ultima_entrada", logContext: { organizationId } },
      );
      for (const row of rows) {
        const atual = melhor.get(row.contact_id);
        if (
          !atual ||
          row.last_inbound_at > atual.at ||
          (row.last_inbound_at === atual.at && row.id > atual.id)
        ) {
          melhor.set(row.contact_id, { at: row.last_inbound_at, id: row.id });
        }
      }
    } catch {
      for (const id of lote) falhou.add(id);
    }
  }
  for (const [contactId, entrada] of melhor) {
    if (!falhou.has(contactId)) valores.set(contactId, entrada.at);
  }
  return { valores, falhou };
}

async function lerDecisoesEmLote(
  admin: SupabaseClient,
  organizationId: string,
  leadIds: readonly string[],
): Promise<{ valores: Map<string, FotografiaDaDecisao | null>; falhou: Set<string> }> {
  const valores = new Map<string, FotografiaDaDecisao | null>(leadIds.map((id) => [id, null]));
  const falhou = new Set<string>();
  for (const lote of emLotes(leadIds, IN_FILTER_DEFAULT_BATCH_SIZE)) {
    try {
      const rows = await fetchAllPages<FotografiaDaDecisao & { lead_id: string }>(
        (from, to) =>
          admin
            .from("crm_lead_reactivations")
            .select(
              "id, lead_id, proposed_at, stage_id_at_proposal, last_inbound_at_at_proposal, resuggest_after_at",
            )
            .eq("organization_id", organizationId)
            .in("lead_id", lote)
            .neq("status", "pending")
            .order("id", { ascending: true })
            .range(from, to),
        { resource: "crm_lead_reactivations.ultima_decisao", logContext: { organizationId } },
      );
      for (const row of rows) {
        const atual = valores.get(row.lead_id);
        valores.set(row.lead_id, atual ? melhorFotografia(atual, row) : row);
      }
    } catch {
      for (const id of lote) falhou.add(id);
    }
  }
  return { valores, falhou };
}

/**
 * Prepara a passada inteira de um tenant.
 *
 * Quem já tem sugestão `pending` não gera outra — a função de um lead devolve
 * null depois de ler o negócio e a regra. Aqui essa leitura de pendência é UMA
 * varredura da organização, e conversa/decisão anterior só são lidas para quem
 * ainda pode ganhar sugestão. O relógio de 15 minutos não muda: a passada
 * seguinte é quem vê uma decisão humana tomada no meio desta.
 *
 * Falha de leitura em lote cai no caminho de um lead, que engole os mesmos
 * erros de antes. Configuração quebrada e última resposta indisponível
 * continuam estourando na hora daquele negócio, não antes da passada.
 */
export async function abrirLoteDeReativacao(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    now?: Date;
    requireApprovalConfig?: boolean;
    candidatos: readonly CandidatoAReativacao[];
  },
): Promise<LoteDeReativacao> {
  const now = input.now ?? new Date();
  const horas = new Map<string, number>();
  for (const candidato of input.candidatos) horas.set(candidato.leadId, candidato.coldHours);

  const proporUm = (leadId: string) => {
    const coldHours = horas.get(leadId);
    if (coldHours == null) return Promise.resolve(null);
    return propoeReativacao(admin, {
      organizationId: input.organizationId,
      leadId,
      coldHours,
      now,
      requireApprovalConfig: input.requireApprovalConfig,
    });
  };

  let pendentes: Set<string>;
  try {
    pendentes = await lerPendentes(admin, input.organizationId);
  } catch {
    return { propor: proporUm };
  }

  const leads = new Map<string, LeadAlvo | null | "falha">();
  const faltam: string[] = [];
  for (const candidato of input.candidatos) {
    if (leads.has(candidato.leadId) || faltam.includes(candidato.leadId)) continue;
    if (candidatoTrazOLead(candidato)) {
      leads.set(candidato.leadId, {
        contact_id: candidato.contactId,
        pipeline_id: candidato.pipelineId,
        stage_id: candidato.stageId,
        title: candidato.title,
      });
    } else {
      faltam.push(candidato.leadId);
    }
  }
  if (faltam.length > 0) {
    const lidos = await lerLeadsEmLote(admin, input.organizationId, faltam);
    for (const [id, lead] of lidos) leads.set(id, lead);
  }

  const configs = new Map<string, Promise<ConfiguracaoFollowupAprovavel | null>>();
  const configDe = (pipelineId: string) => {
    let pendente = configs.get(pipelineId);
    if (!pendente) {
      pendente = resolveConfiguracaoFollowupAprovavel(admin, input.organizationId, pipelineId);
      configs.set(pipelineId, pendente);
    }
    return pendente;
  };

  let fatosPromise: Promise<FatosDaPassada> | null = null;
  const garantirFatos = () => {
    fatosPromise ??= (async () => {
      const leadIds: string[] = [];
      const contactIds: string[] = [];
      for (const [leadId, lead] of leads) {
        if (!lead || lead === "falha" || !lead.contact_id || pendentes.has(leadId)) continue;
        leadIds.push(leadId);
        contactIds.push(lead.contact_id);
      }
      const [entrada, decisao] = await Promise.all([
        lerEntradasEmLote(admin, input.organizationId, [...new Set(contactIds)]),
        lerDecisoesEmLote(admin, input.organizationId, leadIds),
      ]);
      return {
        entrada: entrada.valores,
        decisao: decisao.valores,
        entradaFalhou: entrada.falhou,
        decisaoFalhou: decisao.falhou,
      };
    })();
    return fatosPromise;
  };

  return {
    async propor(leadId: string): Promise<PropostaCriada | null> {
      const coldHours = horas.get(leadId);
      if (coldHours == null) return null;
      const lido = leads.get(leadId);
      if (lido === "falha" || lido === undefined) return proporUm(leadId);
      if (!lido?.contact_id) return null;

      const config = await configDe(lido.pipeline_id);
      if (!config && input.requireApprovalConfig) return null;
      // Sugestão já aberta: o relógio não muda o texto nem o prazo. Não relê
      // conversa nem histórico — os dois só entrariam numa proposta nova.
      if (pendentes.has(leadId)) return null;

      let lastInboundAt: string | null = null;
      if (config) {
        const fatos = await garantirFatos();
        if (fatos.entradaFalhou.has(lido.contact_id) || fatos.decisaoFalhou.has(leadId)) {
          return proporUm(leadId);
        }
        lastInboundAt = fatos.entrada.get(lido.contact_id) ?? null;
        if (!deveSugerirNovamente(
          fotografiaParaRegra(fatos.decisao.get(leadId) ?? null),
          { stageId: lido.stage_id, lastInboundAt },
          now,
        )) return null;
      }

      const criada = await gravarProposta(admin, {
        organizationId: input.organizationId,
        leadId,
        expiresAt: new Date(now.getTime() + coldHours * 3_600_000),
        now,
        lead: { ...lido, contact_id: lido.contact_id },
        config,
        lastInboundAt,
      });
      if (criada) pendentes.add(leadId);
      return criada;
    },
  };
}

export interface ResultadoDoVencimento {
  vencidas: number;
  itensDeCaixa: number;
  falhasDeAtividade: number;
}

interface PropostaVencida {
  id: string;
  lead_id: string;
  organization_id: string;
  expires_at: string;
  crm_leads: { title: string; contact_id: string | null } | null;
}

/**
 * Vence as propostas cujo prazo passou — o FALLBACK que impede a demanda de
 * morrer por silêncio.
 *
 * Três coisas acontecem juntas e nenhuma sozinha basta:
 *  1. a proposta sai de `pending` (some do card: acaba a simulação de atenção);
 *  2. entra uma linha na timeline (o negócio registra que ninguém decidiu —
 *     isso é acontecimento, não telemetria);
 *  3. nasce UM item de caixa com ação nomeada (a demanda ganha dono e endereço).
 *
 * Sem a 3, "some do card" recria o problema anterior: negócio parado sem
 * ninguém sabendo. Sem a 2, o dossiê não sabe explicar por que o botão sumiu.
 */
export async function venceReativacoes(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<ResultadoDoVencimento> {
  const { data, error } = await admin
    .from("crm_lead_reactivations")
    .select("id, lead_id, organization_id, expires_at, crm_leads(title, contact_id)")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .lt("expires_at", now.toISOString());
  if (error) throw new Error(`vencimento de reativação: ${error.message}`);

  const vencidas = (data ?? []) as unknown as PropostaVencida[];
  const r: ResultadoDoVencimento = { vencidas: 0, itensDeCaixa: 0, falhasDeAtividade: 0 };
  if (vencidas.length === 0) return r;

  for (const p of vencidas) {
    // `decided_at` preenchido porque o CHECK exige: status não-pendente sem
    // data seria registro que não sabe dizer quando aconteceu. Vencer É uma
    // decisão — a do relógio, na ausência da humana.
    const { error: upErr } = await admin
      .from("crm_lead_reactivations")
      .update({ status: "expired", decided_at: now.toISOString() })
      .eq("id", p.id)
      .eq("status", "pending"); // não atropela quem decidiu no mesmo instante
    if (upErr) continue;
    r.vencidas += 1;

    await admin
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: now.toISOString() })
      .eq("organization_id", organizationId)
      .eq("kind", "followup_suggestion")
      .eq("ref_kind", "lead")
      .eq("ref_id", p.lead_id)
      .eq("status", "open")
      .contains("metadata", { proposal_id: p.id });

    const atividade = await emitLeadActivity(admin, {
      organizationId,
      leadId: p.lead_id,
      contactId: p.crm_leads?.contact_id ?? null,
      type: "reactivation_expired",
      sourceModule: "crm",
      sourceId: p.lead_id,
      actor: { type: "webhook_source", id: "reactivation-watcher" },
      // Nomeia o que aconteceu, não o conteúdo da proposta: o reason vai para a
      // tela, e a regra do §9 vale igual aqui.
      reason: "A sugestão de retomar contato venceu sem decisão",
      payload: { proposta_id: p.id, expires_at: p.expires_at },
    });
    if (!atividade.ok) {
      r.falhasDeAtividade += 1;
      await registraFalhaDeAtividade(admin, {
        organizationId,
        leadId: p.lead_id,
        tipo: "reactivation_expired",
        origem: "lib/leads/reactivation.venceReativacoes",
        erro: atividade.error,
      });
    }
  }

  if (r.vencidas > 0) {
    // UM item para o lote, não um por proposta: cinquenta avisos idênticos são
    // o mesmo ruído de cinquenta itens do acervo. E reusa o item aberto se já
    // houver — item que se duplica ao reprocessar é a praga que ele evita.
    const { data: jaAberto } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "reactivation_expired")
      .eq("status", "open")
      .maybeSingle();
    if (!jaAberto) {
      const { data: item } = await admin
        .from("agent_inbox_items")
        .insert({
          organization_id: organizationId,
          kind: "reactivation_expired",
          severity: "warn",
          title: `Decida sobre ${r.vencidas} ${r.vencidas === 1 ? "negócio parado" : "negócios parados"} — a sugestão de retomar venceu`,
          body:
            `${r.vencidas === 1 ? "Um negócio esfriou" : `${r.vencidas} negócios esfriaram`} e a sugestão de ` +
            `retomar contato ficou sem resposta até o prazo. Eles saíram do quadro para não ` +
            `parecerem em andamento. Retomar ou encerrar — as duas são decisões; deixar como ` +
            `está é a única que não é.`,
          ref_kind: "organization",
          ref_id: organizationId,
        })
        .select("id")
        .maybeSingle();
      if (item) r.itensDeCaixa = 1;
    }
  }

  return r;
}
