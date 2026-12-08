"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useT } from "@/hooks/i18n/useT";
import { useBoard } from "@/hooks/kanban/useBoard";
import { KanbanBoard } from "@/components/kanban/KanbanBoard";
import { FilterBar } from "@/components/kanban/FilterBar";
import { BulkActionBar } from "@/components/kanban/BulkActionBar";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { StagesSection } from "@/app/app/settings/tenant/pipelines/_stages";
import { ROLE_RANK } from "@/lib/auth/types";
import { PencilSimple, Plus } from "@/lib/ui/icons";
import type { LeadFilters } from "@/lib/kanban/filters";
import {
  applyFilters,
  filtersFromParams,
  filtroDeClienteAtivo,
  hrefDosFiltros,
  parseBoardFilterPreference,
  preferenciaAplicavel,
  serializeBoardFilterPreference,
} from "@/lib/kanban/filters";

export function PipelinePageClient({
  pipelineId,
  initialName,
}: {
  pipelineId: string;
  initialName: string;
}) {
  const t = useT();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { activeOrg, user } = useAuth();
  const preferenceKey = `crm:board-filters:${user.id}`;
  // A URL é o link compartilhável. O estado local é o que a tela desenha no
  // clique: `router.replace` esperava o servidor reenviar a página, e o botão
  // ficava em "Todas" com os cards antigos até essa volta. Motivo e
  // qualificação filtram os cards que já estão no quadro.
  const [filters, setFiltersState] = useState(() => {
    const base = filtersFromParams(searchParams);
    if (base.owner || typeof window === "undefined") return base;
    const owner = preferenciaAplicavel(
      parseBoardFilterPreference(window.localStorage.getItem(preferenceKey)),
      false,
    )?.owner;
    return owner ? { ...base, owner } : base;
  });
  const consultaVista = useRef(searchParams.toString());
  useEffect(() => {
    const consulta = searchParams.toString();
    if (consulta === consultaVista.current) return;
    consultaVista.current = consulta;
    setFiltersState(filtersFromParams(searchParams));
  }, [searchParams]);
  const {
    data,
    isLoading,
    error,
    refetch,
    pulses,
    realtimeStatus,
    seguranca,
    loadMoreStage,
    loadingStageIds,
    stageLoadErrors,
  } = useBoard(pipelineId, filters);
  const setFilters = useCallback(
    (next: LeadFilters) => {
      setFiltersState(next);
      window.localStorage.setItem(preferenceKey, serializeBoardFilterPreference(next));
      const href = hrefDosFiltros(pathname, next);
      consultaVista.current = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
      window.history.replaceState(window.history.state, "", href);
    },
    [pathname, preferenceKey],
  );
  useEffect(() => {
    if (!filters.owner || searchParams.has("owner")) return;
    const href = hrefDosFiltros(pathname, filters);
    consultaVista.current = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
    window.history.replaceState(window.history.state, "", href);
  }, [filters, pathname, searchParams]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newOpen, setNewOpen] = useState(false);
  // Mesmo piso da tela "Etapas do funil" (minRole manager no catálogo): quem não
  // pode editar não vê o botão, em vez de cair numa tela que recusa.
  const podeEditarEtapas = Boolean(
    activeOrg &&
    ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager &&
    user.support?.access_mode !== "support_readonly",
  );
  const [etapasOpen, setEtapasOpen] = useState(false);
  const queryClient = useQueryClient();
  // Ao fechar a janela, o quadro relê as colunas: etapa criada, renomeada ou
  // arquivada lá dentro aparece aqui sem recarregar a página.
  const mudarEtapasOpen = (aberto: boolean) => {
    setEtapasOpen(aberto);
    if (!aberto) void queryClient.invalidateQueries({ queryKey: ["board", pipelineId] });
  };

  const filteredLeads = data ? applyFilters(data.leads, filters) : [];
  // Exclusão individual e eventos remotos podem tirar um card que estava
  // selecionado. A seleção exposta acompanha os dados vivos para a barra não
  // ficar contando um id que já não existe no quadro.
  const selectedIdsVisiveis = useMemo(() => {
    if (!data) return [];
    const existentes = new Set(data.leads.map((lead) => lead.id));
    return selectedIds.filter((id) => existentes.has(id));
  }, [data, selectedIds]);

  return (
    <div
      className="flex min-h-[600px] flex-col gap-4 md:min-h-0"
      // OBSERVÁVEL de propósito, e é a razão de existir desta linha: "a
      // assinatura morreu" e "nada aconteceu" produzem o MESMO silêncio na
      // tela, e sem este valor nem o produto nem o teste conseguem separar as
      // duas famílias de causa. Com ele, quem investiga olha DURANTE a rodada
      // que falha: `subscribed` manda procurar a montante (entrega, filtro, ou
      // o evento nunca saiu); `channel_error`/`timed_out`/`closed` já é a
      // resposta.
      //
      // Ainda NÃO religa — religar é desenho e merece bloco próprio. Isto aqui
      // é só parar de descartar o que já era calculado.
      data-realtime-status={realtimeStatus.toLowerCase()}
      // A rede de segurança fica OBSERVÁVEL pelo mesmo motivo do status do
      // canal: "a entrega morreu" e "nada aconteceu" têm a mesma aparência, que
      // é silêncio. Aqui o número de divergências é a diferença entre os dois —
      // e é o sinal que faltava para uma verificação poder APROVAR, e não só
      // reprovar.
      data-refetch-divergencias={seguranca.divergencias}
      data-refetch-em={seguranca.ultimaVerificacao ?? ""}
    >
      <h1 className="sr-only">{data?.pipeline.name ?? initialName}</h1>
      {podeEditarEtapas && (
        <Sheet open={etapasOpen} onOpenChange={mudarEtapasOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t("Etapas do funil")}</SheetTitle>
              <SheetDescription>{data?.pipeline.name ?? initialName}</SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-6">
              {etapasOpen && (
                <StagesSection
                  pipelineId={pipelineId}
                  ancoraMapeamento="/app/settings/tenant/pipelines"
                />
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}
      {data && (
        <NewLeadDialog
          open={newOpen}
          onOpenChange={setNewOpen}
          pipelineId={pipelineId}
          stages={data.stages}
        />
      )}
      <div className="shrink-0">
        <FilterBar
          filters={filters}
          onChange={setFilters}
          leads={data?.leads ?? []}
          extra={
            <>
              {podeEditarEtapas ? (
                <Button variant="outline" size="sm" onClick={() => mudarEtapasOpen(true)}>
                  <PencilSimple size={14} className="mr-1.5" /> {t("Editar etapas")}
                </Button>
              ) : null}
              <Button onClick={() => setNewOpen(true)} disabled={!data} size="sm">
                <Plus size={14} className="mr-1.5" /> {t("Novo Lead")}
              </Button>
            </>
          }
        />
      </div>
      {error ? (
        <div className="flex items-center justify-between gap-4 rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <span>{t("Não foi possível carregar este funil agora. Tente novamente.")}</span>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      ) : isLoading || !data ? (
        <div className="flex flex-1 animate-pulse items-center justify-center text-muted-foreground">
          {t("Carregando…")}
        </div>
      ) : (
        <KanbanBoard
          pipelineId={pipelineId}
          stages={data.stages}
          leads={filteredLeads}
          pulses={pulses}
          pipeline={data.pipeline}
          stagePages={data.stage_pages}
          loadingStageIds={loadingStageIds}
          stageLoadErrors={stageLoadErrors}
          onLoadMoreStage={(stageId) => void loadMoreStage(stageId)}
          selectedIds={selectedIdsVisiveis}
          onSelectionChange={setSelectedIds}
          leadInicial={searchParams.get("lead")}
          contagemDosVisiveis={filtroDeClienteAtivo(filters)}
        />
      )}
      <BulkActionBar
        selectedIds={selectedIdsVisiveis}
        stages={data?.stages ?? []}
        pipelineId={pipelineId}
        vocabulary={data?.pipeline.vocabulary ?? null}
        onClear={() => setSelectedIds([])}
      />
    </div>
  );
}
