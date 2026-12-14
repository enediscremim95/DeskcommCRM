"use client";
import { useEffect, useMemo, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUser } from "@/hooks/auth/AuthProvider";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useAssignableAgents } from "@/hooks/kanban/useAssignableAgents";
import { MOTIVOS_DE_PERDA } from "@/lib/leads/motivo-da-perda";
import type { Lead, OwnerKind } from "@/lib/types/leads";
import { FiltroDeQualificacao } from "@/components/leads/FiltroDeQualificacao";
import { OwnerBadge } from "./OwnerBadge";
import {
  agentOwnerFilter,
  parseAgentOwnerFilter,
  contarFiltrosAtivos,
  filtrosZerados,
  type LeadFilters,
} from "@/lib/kanban/filters";
import { rotulosDeResponsaveis } from "@/lib/kanban/rotulo-responsavel";
import { cn } from "@/lib/utils";

interface FilterBarProps {
  filters: LeadFilters;
  onChange: (next: LeadFilters) => void;
  leads: Lead[];
  /** Ações do quadro que moram na mesma linha dos filtros (ex.: editar etapas). */
  extra?: React.ReactNode;
}

const STATUS_OPTIONS: Array<{ value: NonNullable<LeadFilters["status"]>; label: string }> = [
  { value: "all", label: "Todas" },
  { value: "open", label: "Em andamento" },
  { value: "won", label: "Ganhas" },
  { value: "lost", label: "Perdidas" },
];

export function FilterBar({ filters, onChange, leads, extra }: FilterBarProps) {
  const t = useT();
  const user = useUser();
  const { data: members } = useAssignableMembers(true);
  const { data: agents } = useAssignableAgents(true);
  const [searchInput, setSearchInput] = useState(filters.search ?? "");
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const filtrosAtivos = contarFiltrosAtivos(filters);

  // Debounce search 250ms
  useEffect(() => {
    const t = setTimeout(() => {
      if ((filters.search ?? "") !== searchInput) {
        onChange({ ...filters, search: searchInput });
      }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const tagOptions = useMemo(() => {
    const set = new Set<string>();
    for (const l of leads) for (const t of l.tags) set.add(t);
    return Array.from(set).sort();
  }, [leads]);

  const filteredAgentId = parseAgentOwnerFilter(filters.owner);

  /**
   * Responsáveis atribuíveis numa lista única — humanos e agentes ordenados
   * juntos. O dono de um lead é UM campo; quem pode ser dono aparece numa lista
   * só. A distinção é geométrica (avatar), nunca posicional.
   */
  const rotulos = useMemo(() => {
    const pessoas = (members ?? []).filter((m) => m.user_id !== user.id);
    return rotulosDeResponsaveis(
      pessoas.map((m) => ({ id: m.user_id, nome: m.full_name, papel: m.role })),
      t("Sem nome"),
      t,
    );
  }, [members, user.id, t]);

  const assignees = useMemo(() => {
    type Row = {
      key: string;
      owner: string;
      name: string;
      kind: OwnerKind;
      version: number | null;
    };
    const rows: Row[] = [
      ...(members ?? [])
        .filter((m) => m.user_id !== user.id)
        .map((m) => ({
          key: `u:${m.user_id}`,
          owner: m.user_id,
          name: rotulos.get(m.user_id) ?? t("Sem nome"),
          kind: "user" as OwnerKind,
          version: null,
        })),
      ...(agents ?? []).map((a) => ({
        key: `a:${a.agent_id}`,
        owner: agentOwnerFilter(a.agent_id),
        name: a.name,
        kind: "ai" as OwnerKind,
        version: a.version_number,
      })),
    ];
    return rows.sort((x, y) => x.name.localeCompare(y.name, "pt-BR"));
  }, [members, agents, user.id, t, rotulos]);
  const ownerLabel =
    filters.owner === "unassigned"
      ? t("Sem responsável")
      : !filters.owner || filters.owner === "any"
        ? t("Todas")
        : filteredAgentId
          ? (agents?.find((a) => a.agent_id === filteredAgentId)?.name ?? t("Agente"))
          : filters.owner === user.id
            ? t("Minhas negociações")
            : (rotulos.get(filters.owner) ??
              t("Responsável"));

  const statusLabel = t(
    STATUS_OPTIONS.find((o) => o.value === (filters.status ?? "all"))?.label ?? "Todos",
  );

  const tagLabel = filters.tag ?? t("Tag: todas");
  const motivoLabel = filters.lostReason ?? t("Todas");

  return (
    <div className="flex flex-col gap-2">
    <div className="flex items-center gap-2 md:hidden">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={filtrosAbertos}
        aria-controls="filtros-do-quadro"
        onClick={() => setFiltrosAbertos((aberto) => !aberto)}
      >
        {t("Filtros")}
        {filtrosAtivos > 0 ? ` (${filtrosAtivos})` : ""}
      </Button>
      {extra ? <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">{extra}</div> : null}
    </div>
    <div
      id="filtros-do-quadro"
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2",
        // No celular a barra inteira não pode ocupar a viewport: fica recolhida
        // e, aberta, rola dentro de si em vez de empurrar os cards para uma faixa.
        !filtrosAbertos && "max-md:hidden",
        "max-md:max-h-[45dvh] max-md:overflow-y-auto",
      )}
    >
      <Input
        type="search"
        placeholder={t("Buscar por título…")}
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        className="h-9 w-full sm:w-64"
      />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="min-w-0 max-w-full">
            <span className="truncate">{t("Negociações")}: {ownerLabel}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>{t("Negociações")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => onChange({ ...filters, owner: "any" })}>
            {t("Todas")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onChange({ ...filters, owner: "unassigned" })}>
            {t("Sem responsável")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onChange({ ...filters, owner: user.id })}>
            {t("Minhas negociações")}
          </DropdownMenuItem>
          {/*
            Humanos e agentes numa lista SÓ, ordenados juntos por nome. Não existe
            separador entre eles: separador agrupa, e agrupar comunica "as pessoas,
            e depois também os bots" — segregação por posição, que é a mesma ideia
            do badge "AI" colorido que o contrato de UI proíbe. Quem distingue é o
            avatar (disco preenchido = humano, círculo vazado com anel = agente),
            reusando o OwnerBadge do card para os dois não divergirem.
            O separador ACIMA (linha do "Eu") fica: ele divide as opções meta
            (Todos / Sem responsável / Eu) das pessoas, e ali agrupar está certo.
          */}
          {assignees.length > 0 && (
            <>
              <DropdownMenuSeparator />
              {assignees.map((a) => (
                <DropdownMenuItem key={a.key} onClick={() => onChange({ ...filters, owner: a.owner })}>
                  <OwnerBadge
                    ownerKind={a.kind}
                    ownerName={a.name}
                    agentVersion={a.version}
                  />
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="min-w-0 max-w-full">
            <span className="truncate">{t("Situação")}: {statusLabel}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {STATUS_OPTIONS.map((o) => (
            <DropdownMenuItem
              key={o.value}
              onClick={() => onChange({ ...filters, status: o.value })}
            >
              {t(o.label)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <FiltroDeQualificacao
        value={filters.qualification}
        onChange={(qualification) => onChange({ ...filters, qualification })}
      />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="min-w-0 max-w-full" disabled={tagOptions.length === 0}>
            <span className="truncate">{tagLabel}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onClick={() => onChange({ ...filters, tag: undefined })}>
            {t("Todas")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {tagOptions.map((tag) => (
            <DropdownMenuItem key={tag} onClick={() => onChange({ ...filters, tag })}>
              {tag}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="min-w-0 max-w-full">
            <span className="truncate">{t("Motivo da perda")}: {motivoLabel}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80">
          <DropdownMenuItem onClick={() => onChange({ ...filters, lostReason: undefined })}>
            {t("Todas")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {MOTIVOS_DE_PERDA.map((motivo) => (
            <DropdownMenuItem
              key={motivo}
              onClick={() => onChange({ ...filters, lostReason: motivo })}
            >
              {motivo}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <label
        className={cn(
          "flex cursor-pointer select-none items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm",
          filters.overdueOnly && "border-accent bg-accent/10",
        )}
      >
        <input
          type="checkbox"
          checked={!!filters.overdueOnly}
          onChange={(e) => onChange({ ...filters, overdueOnly: e.target.checked })}
        />
        {t("Apenas atrasados")}
      </label>

      <fieldset className="flex w-full min-w-0 max-w-full flex-wrap items-end gap-2 sm:w-auto">
        <legend className="text-xs text-muted-foreground">{t("Período · America/Sao_Paulo")}</legend>
        <label className="flex w-full min-w-0 flex-col gap-1 text-xs sm:w-auto">{t("Data")}
          <select aria-label={t("Data do período")} className="h-9 rounded-md border border-border bg-surface px-2 text-sm"
            value={filters.dateField ?? "created_at"}
            onChange={(e) => onChange({ ...filters, dateField: e.target.value as "created_at" | "last_activity_at" })}>
            <option value="created_at">{t("Criação")}</option><option value="last_activity_at">{t("Última atividade")}</option>
          </select>
        </label>
        <label className="flex min-w-36 flex-1 flex-col gap-1 text-xs sm:flex-none">{t("De")}
          <Input aria-label={t("Período de")} type="date" className="h-9 min-w-0 px-2 text-sm sm:w-36" value={filters.dateFrom ?? ""}
            max={filters.dateUntil} onChange={(e) => onChange({ ...filters, dateFrom: e.target.value || undefined })} />
        </label>
        <label className="flex min-w-36 flex-1 flex-col gap-1 text-xs sm:flex-none">{t("Até")}
          <Input aria-label={t("Período até")} type="date" className="h-9 min-w-0 px-2 text-sm sm:w-36" value={filters.dateUntil ?? ""}
            min={filters.dateFrom} onChange={(e) => onChange({ ...filters, dateUntil: e.target.value || undefined })} />
        </label>
      </fieldset>
      {(filters.dateFrom || filters.dateUntil || filters.search ||
        filters.owner ||
        filters.tag ||
        filters.lostReason ||
        filters.qualification !== undefined ||
        filters.overdueOnly ||
        (filters.status && filters.status !== "all")) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setSearchInput("");
            onChange(filtrosZerados());
          }}
        >
          {t("Limpar filtros")}
        </Button>
      )}

      {extra ? (
        <div className="hidden md:contents">
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">{extra}</div>
        </div>
      ) : null}
    </div>
    </div>
  );
}
