import { formularioAbertoDoContato } from "./formulario-existente";
import { isSharedInboxOrganization } from "@/lib/channels/shared-inbox";
/**
 * A CONVERSA VIRA LEAD — o elo que faltava (spec 17 §3).
 *
 * ═══ O PROBLEMA, MEDIDO ═══
 *
 * Na produção deste projeto, em 2026-08-06: **32 conversas para 15 leads**, e
 * **13 dos 15 leads sem contato vinculado**. Varredura no repo: nenhum código
 * inseria em `crm_leads` a partir de conversa. Quem escrevia no WhatsApp virava
 * contato e parava ali.
 *
 * O `crm_leads.contact_id` sempre existiu, e a UI já o usa (`LeadDossier` abre a
 * timeline por contato). O vínculo não estava quebrado — estava **vazio**.
 *
 * ═══ POR QUE ISTO É O ANTI-MORTE, E NÃO CONVENIÊNCIA ═══
 *
 * O invariante 4 do sistema vivo diz que nenhuma demanda fica sem próximo passo.
 * Hoje **conversa fora do funil não é cobrada por ninguém**: nem pelo Radar de
 * Risco, nem pelo motor de follow-up — os dois trabalham sobre `crm_leads`.
 *
 * Alguém que escreveu, não foi respondido e não estava no funil desaparecia sem
 * deixar rastro em lugar nenhum que alguém olhe. O lead nascendo é o que coloca
 * essa pessoa no radar.
 *
 * ═══ O SISTEMA CRIA, NÃO O MODELO ═══
 *
 * Determinístico, no ingest. É a mesma razão da spec 16 impor o checkpoint em
 * vez de confiar numa tool: entrada de funil que depende de o modelo lembrar é
 * entrada que falha justamente no turno atípico.
 *
 * ═══ NADA É FIXO ═══
 *
 * O funil de entrada é `crm_pipelines.is_default` — que já existe, já tem tela e
 * já tem regra de exclusividade (`lib/pipelines/pipeline-editing.ts`). A etapa é
 * a de menor `position` entre as não-arquivadas. **Nenhum campo novo**: criar
 * `is_entry_pipeline` ou uma flag de primeira etapa seria um segundo lugar para
 * uma verdade que já existe, e é daí que a divergência nasce.
 *
 * Isto vale para o produto inteiro, não para uma organização: uma clínica, uma
 * imobiliária e um infoprodutor montam funis diferentes, e nenhum nome de funil
 * aparece neste arquivo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import {
  ehIdentificadorTecnico,
  rotuloDoContato,
  SEM_NOME,
} from "@/lib/contacts/rotulo-do-contato";

import { emitLeadActivity } from "./activity-emitter";
import {
  alimentarLeadExistente,
  buscarNegocioAbertoNoFunil,
  buscarVencedorDaJanela,
  CHAVE_REENVIO_CANAL_INBOUND,
  ehColisaoDaJanela,
  prepararEntradaNaJanela,
} from "./janela-de-reenvio";

/**
 * O rótulo que aparece no card do funil quando o lead nasceu de um clique em
 * anúncio — pedido explícito do produto: "Meta_ads"/"Google_ads" visível,
 * não escondido atrás de hover. `crm_leads.tags` já é o mecanismo que o
 * Kanban usa para isso (`canonicalTag` em `lib/kanban/card-state.ts`, ponto
 * ao lado do título quando a tag está em `crm_pipelines.settings.canonical_tags`) —
 * reaproveitado aqui, não reinventado.
 */
const ROTULO_DE_ANUNCIO: Record<string, string> = {
  meta_ads: "Meta_ads",
  google_ads: "Google_ads",
};

/**
 * Por que um lead NÃO nasceu. Cada motivo é registrado — silêncio não distingue
 * "não devia nascer" de "falhou ao nascer", e a segunda é a que custa caro.
 */
export type MotivoSemLead =
  | "formulario_existente" // conversa vinculada à captação já aberta, independentemente da idade
  | "negocio_aberto" // já havia negócio aberto no mesmo funil; a mensagem entrou nele
  | "janela_reenvio" // a corrida do primeiro card alimentou o que venceu o índice
  | "contato_bloqueado" // pediu para sair; criar oportunidade seria desrespeito registrado
  | "sem_funil_de_entrada" // a organização não tem funil padrão — falha de configuração, visível
  | "sem_etapa" // o funil existe e não tem etapa utilizável
  | "erro"; // qualquer falha de escrita

export type NascimentoDoLead =
  | { criado: true; leadId: string; pipelineId: string; stageId: string }
  | {
      criado: false;
      motivo: MotivoSemLead;
      detalhe?: string;
      leadId?: string;
      colisao?: boolean;
    };

export interface DadosDoNascimento {
  organizationId: string;
  contactId: string;
  /** conversa que originou — vai ao vínculo e ao registro. */
  conversationId: string;
  /** nome do contato, para o título do card. */
  nomeDoContato: string | null;
  /** Ponto de teste para provar que todas as leituras terminaram antes dos INSERTs. */
  depoisDaLeituraDaJanela?: () => Promise<void>;
  /** Contador de teste: chamado imediatamente antes de cada tentativa de INSERT. */
  aoTentarInsert?: () => void;
}

/**
 * O funil de entrada da organização e a etapa onde o lead nasce.
 *
 * Exportada porque a decisão "onde entra" precisa ser inspecionável por quem
 * configura (spec 17 §7, invariante 6): uma tela que queira dizer "novos
 * contatos entram em X, etapa Y" pergunta aqui, em vez de reimplementar a regra
 * e divergir dela.
 */
export async function funilDeEntrada(
  db: SupabaseClient,
  organizationId: string,
): Promise<{ pipelineId: string; stageId: string } | { erro: MotivoSemLead }> {
  const { data: funil } = await db
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();

  if (!funil) return { erro: "sem_funil_de_entrada" };

  // A PRIMEIRA etapa é a de menor `position` — a ordem do funil já diz qual é.
  // Etapas de ganho/perda ficam de fora: um lead não nasce fechado, e um funil
  // mal ordenado não pode fazer alguém entrar como "Perdido".
  const { data: etapa } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", funil.id)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!etapa) return { erro: "sem_etapa" };
  return { pipelineId: funil.id as string, stageId: etapa.id as string };
}

/**
 * Garante que a conversa tenha um lead no funil de entrada.
 *
 * Primeiro reencontra a captação aberta do contato/telefone, em qualquer funil;
 * ambiguidade exige revisão humana. Depois, se há negócio aberto no funil de
 * entrada, a mensagem entra nele,
 * sem prazo. A janela curta continua só para a corrida em que dois primeiros
 * cards nascem juntos. Negócio fechado, ou aberto de outra origem em outro funil, libera um
 * card novo. Criar um negócio pela tela, pela API ou pela ferramenta do agente
 * não passa por aqui e pode abrir outro card de propósito.
 */
export async function garantirLeadDaConversa(
  db: SupabaseClient,
  dados: DadosDoNascimento,
): Promise<NascimentoDoLead> {
  const { organizationId, contactId, conversationId } = dados;

  // 1 · quem pediu para sair não vira oportunidade. O gate de envio já respeita
  // o opt-out; abrir um card para essa pessoa seria a mesma desatenção num
  // lugar onde ninguém olharia.
  const { data: contato } = await db
    .from("contacts")
    .select("is_blocked,display_name,name,phone_number,source,source_metadata")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (contato?.is_blocked === true) return { criado: false, motivo: "contato_bloqueado" };

  const alimentar = async (
    leadId: string,
    motivo: "negocio_aberto" | "janela_reenvio",
    colisao: boolean,
    reason: string,
  ): Promise<NascimentoDoLead> => {
    await alimentarLeadExistente(db, {
      organizationId,
      leadId,
      contactId,
      sourceModule: "canal.ingest",
      sourceId: conversationId,
      actor: { type: "webhook_source", id: "canal-inbound" },
      reason,
      payload: { conversation_id: conversationId, collision_recovered: colisao },
    });
    return { criado: false, motivo, leadId, colisao };
  };

  // Formulário → WhatsApp é continuidade da captação, não uma nova demanda.
  // A busca não depende da idade do card nem da etapa escolhida pelo humano.
  try {
    const formLead = await formularioAbertoDoContato(db, organizationId, contactId);
    if (formLead) {
      await emitLeadActivity(db, { organizationId, leadId: formLead, contactId,
        type: "lead_merged", sourceModule: "canal.ingest", sourceId: conversationId,
        actor: { type: "webhook_source", id: "canal-inbound" },
        reason: "Conversa recebida vinculada à captação já aberta.", payload: { conversation_id: conversationId } });
      return { criado: false, motivo: "formulario_existente", leadId: formLead };
    }
  } catch (error) {
    return { criado: false, motivo: "erro", detalhe: error instanceof Error ? error.message : "form_lead_lookup_failed" };
  }

  // 2 · onde a mensagem entraria. Sem funil ou sem etapa não há o que reaproveitar
  // neste caminho: um negócio aberto em outro funil não é o desta entrada.
  const destino = await funilDeEntrada(db, organizationId);
  if ("erro" in destino) return { criado: false, motivo: destino.erro };

  // 3 · negócio já aberto no mesmo funil, de qualquer origem e de qualquer idade.
  // A trava `canal:inbound` não serve aqui: o card do formulário, e o card que
  // sobrevive à junção dos dois, não carregam essa chave.
  try {
    const aberto = await buscarNegocioAbertoNoFunil(db, {
      organizationId,
      contactId,
      pipelineId: isSharedInboxOrganization(organizationId) ? null : destino.pipelineId,
    });
    if (aberto) {
      return await alimentar(
        aberto,
        "negocio_aberto",
        false,
        "Mensagem recebida no negócio que já estava aberto neste funil.",
      );
    }
  } catch (error) {
    return {
      criado: false,
      motivo: "erro",
      detalhe: (error instanceof Error ? error.message : String(error)).slice(0, 120),
    };
  }

  // 4 · não há card aberto. A janela só segura a corrida de dois primeiros nascimentos.
  let entrada;
  try {
    entrada = await prepararEntradaNaJanela(db, {
      organizationId,
      contactId,
      guardKey: CHAVE_REENVIO_CANAL_INBOUND,
      depoisDaLeitura: dados.depoisDaLeituraDaJanela,
    });
    if (entrada.existente) {
      return await alimentar(
        entrada.leadId,
        "janela_reenvio",
        false,
        "Nova mensagem recebida dentro da janela de reenvio.",
      );
    }
  } catch (error) {
    return {
      criado: false,
      motivo: "erro",
      detalhe: (error instanceof Error ? error.message : String(error)).slice(0, 120),
    };
  }

  // 5 · o card.
  //
  // O nome vem do CADASTRO, não do payload — e a correção é do próprio passo 1.
  // A versão anterior usava `notifyNameOf(p)` cru, então um contato conhecido
  // que mandasse uma mensagem sem nome no pacote (acontece em 2 de cada
  // 271 inbounds, e em TODO ack) abria um card chamado "Novo contato pelo
  // WhatsApp" — para alguém que o CRM conhece pelo nome.
  //
  // ⚠️ E o comentário que estava aqui MENTIA: dizia que "o chamador garante" que
  // o nome não é identificador técnico. O chamador (a ingestão do canal) passava
  // o payload cru, sem guarda nenhuma. Typecheck e testes passavam com a
  // afirmação falsa gravada no código. Quem garante agora é `rotuloDoContato` —
  // a MESMA função que as telas usam, para que o título do card e o nome no
  // inbox não possam divergir.
  //
  // O payload entra só como reforço: o upsert do contato roda ANTES deste ponto,
  // então o cadastro já incorporou o `pushName` desta mensagem.
  const doCadastro = rotuloDoContato(contato);
  const doPayload = (dados.nomeDoContato ?? "").trim();
  const titulo =
    doCadastro !== SEM_NOME
      ? doCadastro
      : doPayload !== "" && !ehIdentificadorTecnico(doPayload)
        ? doPayload
        : // "Sem nome" serve para uma linha de lista; um card de kanban precisa
          // dizer de onde veio, senão o quadro vira uma coluna de anônimos iguais.
          "Novo contato pelo WhatsApp";

  // De onde veio: o contato já carrega a atribuição de anúncio (gravada no
  // primeiro toque, por `fn_estampar_atribuicao_de_anuncio` — ver
  // `lib/leads/atribuicao-de-anuncio.ts`). O lead COPIA em vez de referenciar
  // (DIRC-D): a origem que importa é a de QUANDO O NEGÓCIO NASCEU, e o
  // contato pode ganhar conversas/leads futuros por outros canais sem que
  // isso reescreva a origem deste.
  const rotuloDeAnuncio = contato?.source ? ROTULO_DE_ANUNCIO[contato.source] : undefined;

  dados.aoTentarInsert?.();
  const { data: lead, error } = await db
    .from("crm_leads")
    .insert({
      organization_id: organizationId,
      pipeline_id: destino.pipelineId,
      stage_id: destino.stageId,
      contact_id: contactId,
      title: titulo,
      source: rotuloDeAnuncio ? contato!.source : "whatsapp",
      source_metadata: rotuloDeAnuncio ? (contato!.source_metadata ?? {}) : {},
      // O ponto ao lado do título só acende se a organização cadastrar este
      // rótulo em `crm_pipelines.settings.canonical_tags` (Configurações do
      // funil) — a tag sempre entra; o destaque visual é opt-in do operador.
      tags: rotuloDeAnuncio ? [rotuloDeAnuncio] : [],
      reentry_guard_until: entrada.guardUntil,
      reentry_guard_key: entrada.guardKey,
    })
    .select("id")
    .single();

  if (error && ehColisaoDaJanela(error)) {
    try {
      const vencedor = await buscarVencedorDaJanela(db, {
        organizationId,
        contactId,
        guardKey: CHAVE_REENVIO_CANAL_INBOUND,
      });
      if (vencedor) {
        return await alimentar(
          vencedor,
          "janela_reenvio",
          true,
          "Nova mensagem recebida dentro da janela de reenvio.",
        );
      }
    } catch (collisionError) {
      return {
        criado: false,
        motivo: "erro",
        detalhe: (collisionError instanceof Error
          ? collisionError.message
          : String(collisionError)
        ).slice(0, 120),
      };
    }
  }
  if (error || !lead) {
    return { criado: false, motivo: "erro", detalhe: error?.message.slice(0, 120) };
  }

  // 6 · o registro, pelo EMISSOR CANÔNICO — não por insert cru.
  //
  // `emitLeadActivity` existe porque há vários escritores da timeline e o tipo
  // solto foi como a tela e o banco divergiram antes. Ele também é
  // fire-and-forget por desenho: a timeline não derruba a operação que descreve.
  //
  // Sem esta linha o card aparece no kanban sem que ninguém saiba de onde veio —
  // e "apareceu sozinho" é como se perde a confiança num automatismo
  // (invariante 3 do sistema vivo).
  const registro = await emitLeadActivity(db, {
    organizationId,
    leadId: lead.id as string,
    contactId,
    type: "lead_created",
    // `canal.ingest`, e não o nome da tecnologia: a doutrina de restrição de
    // canal (invariante 1) proíbe feature nomear provider — quem sabe qual é o
    // provider é `lib/channels/`. Aqui o que importa é o QUE originou (a
    // ingestão de uma mensagem de canal), não POR ONDE ela entrou.
    sourceModule: "canal.ingest",
    sourceId: conversationId,
    // `webhook_source` e não um "system" inventado: `actorParaAtividade` já
    // traduz esta variante para `kind: "system"` na timeline, e ela descreve o
    // que de fato aconteceu — a mensagem chegou por webhook, o produto agiu.
    actor: { type: "webhook_source", id: "canal-inbound" },
    reason: "primeira mensagem recebida no WhatsApp",
    payload: { conversation_id: conversationId },
  });
  if (!registro.ok) {
    // O lead existe e é o que importa; a linha da timeline falhou. Devolver erro
    // aqui faria o chamador achar que o card não nasceu — e ele nasceu.
    logger.warn("nascimento-do-lead: atividade não registrada", {
      organization_id: organizationId,
      lead_id: lead.id as string,
      error: registro.error?.slice(0, 120),
    });
  }

  // A outra porta de criação (`createLeadHandler`) já emite `lead.created`.
  // Conversa inbound também precisa entrar no mesmo barramento para que
  // automações e o aviso de lead novo não dependam da origem.
  const { error: eventoError } = await db.rpc("emit_event", {
    p_event_type: "lead.created",
    p_entity_kind: "crm_lead",
    p_entity_id: lead.id as string,
    p_payload: {
      pipeline_id: destino.pipelineId,
      stage_id: destino.stageId,
      source: rotuloDeAnuncio ? contato!.source : "whatsapp",
    },
    p_metadata: { source_module: "canal.ingest" },
    p_organization_id: organizationId,
  });
  if (eventoError) {
    logger.warn("nascimento-do-lead: evento lead.created não registrado", {
      organization_id: organizationId,
      lead_id: lead.id as string,
      error: eventoError.message.slice(0, 120),
    });
  }

  return {
    criado: true,
    leadId: lead.id as string,
    pipelineId: destino.pipelineId,
    stageId: destino.stageId,
  };
}
