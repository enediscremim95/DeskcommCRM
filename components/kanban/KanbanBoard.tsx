"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import { useT } from "@/hooks/i18n/useT";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DragScroll } from "@/components/ui/drag-scroll";
import { Skeleton } from "@/components/ui/skeleton";
import { useBoard } from "@/hooks/kanban/useBoard";
import { useMoveCard } from "@/hooks/kanban/useMoveCard";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useAtRiskLeads } from "@/hooks/leads/useAtRiskLeads";
import { useReactivations } from "@/hooks/leads/useReactivations";
import { useAlturaAteORodape } from "@/hooks/ui/useAlturaAteORodape";
import { totalDaColunaFiltrada } from "@/lib/kanban/filters";
import { positionForPaginatedDrop } from "@/lib/kanban/paginated-move";
import type { Lead } from "@/lib/types/leads";
import type { BoardStagePage, Pipeline, Stage } from "@/lib/kanban/types";
import { LoseLeadDialog } from "./LoseLeadDialog";
import { StageColumn } from "./StageColumn";
import { LeadDossier } from "./LeadDossier";
import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import { motivosDePerdaConfigurados } from "@/lib/leads/motivo-da-perda";

interface KanbanBoardProps {
  pipelineId: string;
  /** Optional override: if provided, skips internal useBoard fetch. */
  stages?: Stage[];
  leads?: Lead[];
  pipeline?: Pipeline;
  stagePages?: Record<string, BoardStagePage>;
  loadingStageIds?: Set<string>;
  stageLoadErrors?: Set<string>;
  onLoadMoreStage?: (stageId: string) => void;
  selectedIds?: string[];
  /**
   * Ids que chegaram por evento remoto, quando o board recebe os dados de fora.
   *
   * Quem assina o realtime é quem chama `useBoard` com o pipeline — e nesta
   * página é o _client, não este componente (aqui `useBoard(null)` fica
   * desligado por causa do `useExternal`). Sem esta prop o pulso nasce no lugar
   * certo e morre na fronteira: o dado vem por prop e o sinal ficava para trás.
   */
  pulses?: Map<string, number>;
  onSelectionChange?: (ids: string[]) => void;
  /** Lead a abrir já na montagem (deep link legado `?lead=`). */
  leadInicial?: string | null;
  /**
   * Filtro resolvido no cliente (situação, dono, tag, busca). O `total` que o
   * servidor manda é da etapa inteira; com filtro, a coluna mostra só o que
   * passou e o cabeçalho tem de contar isso.
   */
  contagemDosVisiveis?: boolean;
  filtroAtivoKey?: string;
}

function groupLeadsByStage(stages: Stage[], leads: Lead[]): Map<string, Lead[]> {
  const map = new Map<string, Lead[]>();
  for (const stage of stages) map.set(stage.id, []);
  for (const lead of leads) {
    const bucket = map.get(lead.stage_id);
    if (bucket) bucket.push(lead);
  }
  // Already ordered by position_in_stage at fetch time, but be defensive.
  for (const list of map.values()) {
    list.sort((a, b) => a.position_in_stage - b.position_in_stage);
  }
  return map;
}

function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-x-auto p-4">
      {[0, 1, 2].map((c) => (
        <div
          key={c}
          className="flex w-72 shrink-0 flex-col gap-1.5 rounded-lg bg-surface-elevated/70 p-2"
        >
          <Skeleton className="mb-1 h-4 w-28" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-16 w-full animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function KanbanBoard({
  pipelineId,
  stages: stagesProp,
  leads: leadsProp,
  pipeline: pipelineProp,
  stagePages: stagePagesProp,
  loadingStageIds: loadingStageIdsProp,
  stageLoadErrors: stageLoadErrorsProp,
  onLoadMoreStage,
  selectedIds,
  pulses: pulsesProp,
  onSelectionChange,
  leadInicial,
  contagemDosVisiveis = false,
  filtroAtivoKey,
}: KanbanBoardProps) {
  const t = useT();
  const quadroNode = useRef<HTMLDivElement | null>(null);
  const medirAltura = useAlturaAteORodape<HTMLDivElement>();
  const quadroRef = useCallback(
    (node: HTMLDivElement | null) => {
      quadroNode.current = node;
      medirAltura(node);
    },
    [medirAltura],
  );
  const podeMover = usePermission("pipeline.move_card");
  const router = useRouter();
  const useExternal = stagesProp !== undefined && leadsProp !== undefined;
  const queryResult = useBoard(useExternal ? null : pipelineId);
  const moveCard = useMoveCard(pipelineId);
  const { data: members } = useAssignableMembers(true);
  const ownerNames = useMemo(
    () => new Map((members ?? []).map((m) => [m.user_id, m.full_name])),
    [members],
  );
  // Esfriando vem do MESMO radar que alimenta /app/radar — o board não
  // reclassifica nada (contrato §3.3). `em_voo` fica de fora: a IA já prometeu
  // voltar, então não há decisão pendente para o humano.
  const { data: atRisk } = useAtRiskLeads();
  // As propostas vivas vêm da MESMA forma que o risco: uma lista por org, que o
  // card consome sem saber de onde veio. Ver o cabeçalho da rota.
  const { data: propostasVivas } = useReactivations();
  const reactivations = useMemo(() => {
    const m = new Map<string, { proposalId: string; expiresAt: string }>();
    for (const p of propostasVivas ?? []) {
      m.set(p.lead_id, { proposalId: p.proposal_id, expiresAt: p.expires_at });
    }
    return m;
  }, [propostasVivas]);
  const coolingIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of atRisk?.items ?? []) {
      if (item.pipeline_id !== pipelineId) continue;
      if (item.risk === "em_risco" || item.risk === "critico") ids.add(item.id);
    }
    return ids;
  }, [atRisk, pipelineId]);
  // A tag canônica do pipeline é a ÚNICA que fica no card (como ponto de 6px);
  // as outras saem para o hover. Já existe em settings — não inventa campo.
  const canonicalTags = useMemo(() => {
    const raw = (pipelineProp ?? queryResult.data?.pipeline)?.settings?.canonical_tags;
    return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
  }, [pipelineProp, queryResult.data?.pipeline]);
  const lostReasons = useMemo(
    () =>
      motivosDePerdaConfigurados(
        (pipelineProp ?? queryResult.data?.pipeline)?.settings,
      ),
    [pipelineProp, queryResult.data?.pipeline],
  );

  // Compatibilidade com links antigos do quadro. A URL canônica agora é a tela
  // inteira do lead; abrir um `?lead=` antigo só encaminha para ela.
  useEffect(() => {
    if (leadInicial) router.replace(`/app/leads/${leadInicial}`);
  }, [leadInicial, router]);
  const [internalSelected, setInternalSelected] = useState<Set<string>>(new Set());
  const [summaryLeadId, setSummaryLeadId] = useState<string | null>(null);
  const [leadParaPerder, setLeadParaPerder] = useState<Lead | null>(null);
  const selectedLeadIds = useMemo(
    () => (selectedIds ? new Set(selectedIds) : internalSelected),
    [selectedIds, internalSelected],
  );

  const data = useMemo(
    () =>
      useExternal
        ? {
            pipeline: pipelineProp ?? ({} as Pipeline),
            stages: stagesProp,
            leads: leadsProp,
            stage_pages: stagePagesProp,
          }
        : queryResult.data,
    [leadsProp, pipelineProp, queryResult.data, stagePagesProp, stagesProp, useExternal],
  );
  const isLoading = useExternal ? false : queryResult.isLoading;
  const isError = useExternal ? false : queryResult.isError;

  const grouped = useMemo(() => {
    if (!data) return null;
    return groupLeadsByStage(data.stages, data.leads);
  }, [data]);

  // Revela o primeiro resultado uma vez por escolha de filtro. Atualizações
  // de dados podem mudar a primeira etapa com resultado durante a rolagem.
  const filtroRevelado = useRef<string | undefined>(undefined);
  const primeiraColunaComCard = contagemDosVisiveis
    ? data?.stages.find((stage) => (grouped?.get(stage.id)?.length ?? 0) > 0)?.id
    : undefined;
  const chaveDaRevelacao = contagemDosVisiveis ? (filtroAtivoKey ?? "") : undefined;

  useEffect(() => {
    if (chaveDaRevelacao === undefined) {
      filtroRevelado.current = undefined;
      return;
    }
    const quadro = quadroNode.current;
    if (!quadro || !primeiraColunaComCard || filtroRevelado.current === chaveDaRevelacao) return;
    const coluna = Array.from(quadro.children).find(
      (elemento) => (elemento as HTMLElement).dataset.stageId === primeiraColunaComCard,
    );
    if (!coluna) return;
    filtroRevelado.current = chaveDaRevelacao;
    if (coluna === quadro.firstElementChild) return;
    const inicio = quadro.getBoundingClientRect().left + quadro.clientLeft;
    quadro.scrollLeft += coluna.getBoundingClientRect().left - inicio;
  }, [chaveDaRevelacao, primeiraColunaComCard]);

  // Um conjunto por vez, e não um card por vez: o board recebe o resultado do
  // gesto já resolvido pela coluna (um card, um intervalo, a etapa inteira). A
  // versão anterior só sabia alternar UM id, e é por isso que "selecionar tudo"
  // não existia — cada card exigia uma volta pelo estado.
  const handleSelectMany = useCallback(
    (leadIds: string[], marcar: boolean) => {
      const apply = (prev: Set<string>): Set<string> => {
        const next = new Set(prev);
        for (const id of leadIds) {
          if (marcar) next.add(id);
          else next.delete(id);
        }
        return next;
      };
      if (onSelectionChange) {
        onSelectionChange(Array.from(apply(selectedLeadIds)));
      } else {
        setInternalSelected((prev) => apply(prev));
      }
    },
    [onSelectionChange, selectedLeadIds],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (!podeMover || !data || !grouped) return;
      const { source, destination, draggableId } = result;
      if (!destination) return;
      if (source.droppableId === destination.droppableId && source.index === destination.index) {
        return;
      }

      const lead = data.leads.find((l) => l.id === draggableId);
      if (!lead) return;

      const destStageId = destination.droppableId;
      const destino = data.stages.find((stage) => stage.id === destStageId);
      if (destino?.is_lost) {
        setLeadParaPerder(lead);
        return;
      }
      const destList = (grouped.get(destStageId) ?? []).filter((l) => l.id !== draggableId);

      const newPosition = positionForPaginatedDrop(
        destList,
        destination.index,
        draggableId,
        data.stage_pages?.[destStageId]?.next_position_in_stage ?? null,
      );

      if (Number.isNaN(newPosition)) {
        // Collision — Wave 8 will handle global rebalance. For now, abort silently.
        return;
      }

      moveCard.mutate({
        leadId: lead.id,
        stageId: destStageId,
        positionInStage: newPosition,
        expectedUpdatedAt: lead.updated_at,
      });
    },
    [data, grouped, moveCard, podeMover],
  );

  if (isLoading) {
    return <BoardSkeleton />;
  }

  if (isError && !data) {
    return (
      <Card className="m-4 flex items-center justify-between gap-4 p-6 text-sm text-text-muted">
        <span>{t("Não foi possível carregar este funil agora. Tente novamente.")}</span>
        <Button variant="outline" size="sm" onClick={() => void queryResult.refetch()}>
          {t("Tentar novamente")}
        </Button>
      </Card>
    );
  }

  if (!data || !grouped) {
    return null;
  }

  if (data.stages.length === 0) {
    return (
      <Card className="m-4 p-6 text-sm text-text-muted">
        {t("Nenhum lead nesta pipeline ainda.")}
      </Card>
    );
  }

  const summaryLead = data.leads.find((lead) => lead.id === summaryLeadId) ?? null;
  const summaryStage = summaryLead
    ? data.stages.find((stage) => stage.id === summaryLead.stage_id)
    : null;

  return (
    <>
      <DragDropContext onDragEnd={handleDragEnd}>
        <DragScroll
          containerRef={quadroRef}
          eixo="x"
          naoIniciaEm="[data-quadro-card], .quadro-rolagem-y"
          className="quadro-rolagem-x flex h-[65dvh] min-h-64 min-w-0 items-stretch gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain p-1 sm:gap-3 sm:p-2 md:min-h-0"
        >
          {data.stages.map((stage) => {
            const leads = grouped.get(stage.id) ?? [];
            const page = data.stage_pages?.[stage.id];
            const loadingIds = loadingStageIdsProp ?? queryResult.loadingStageIds;
            const loadErrors = stageLoadErrorsProp ?? queryResult.stageLoadErrors;
            return (
              <StageColumn
                key={stage.id}
                stage={stage}
                leads={leads}
                total={totalDaColunaFiltrada(
                  leads.length,
                  page?.total,
                  contagemDosVisiveis,
                  page?.has_more ?? false,
                )}
                hasMore={page?.has_more ?? false}
                seguirCarregando={contagemDosVisiveis}
                isLoadingMore={loadingIds.has(stage.id)}
                loadError={loadErrors.has(stage.id)}
                onLoadMore={() => (onLoadMoreStage ?? queryResult.loadMoreStage)(stage.id)}
                pipelineId={pipelineId}
                ownerNames={ownerNames}
                coolingIds={coolingIds}
                reactivations={reactivations}
                pulses={pulsesProp ?? queryResult.pulses}
                canonicalTags={canonicalTags}
                lostReasons={lostReasons}
                canMove={podeMover}
                selectedLeadIds={selectedLeadIds}
                onSelectMany={handleSelectMany}
                onOpen={(leadId) => router.push(`/app/leads/${leadId}`)}
                onSummary={setSummaryLeadId}
              />
            );
          })}
        </DragScroll>
      </DragDropContext>
      {leadParaPerder && (
        <LoseLeadDialog
          open
          onOpenChange={(aberto) => {
            if (!aberto) setLeadParaPerder(null);
          }}
          leadId={leadParaPerder.id}
          pipelineId={pipelineId}
          onLost={() => setLeadParaPerder(null)}
        />
      )}
      {summaryLead && (
        <LeadDossier
          open
          onOpenChange={(open) => {
            if (!open) setSummaryLeadId(null);
          }}
          lead={summaryLead}
          pipelineId={pipelineId}
          pipelineName={data.pipeline.name}
          fieldDefs={camposDoFunil(data.pipeline.settings ?? null)}
          stageName={summaryStage?.name ?? t("Não informado")}
          ownerNames={ownerNames}
        />
      )}
    </>
  );
}
