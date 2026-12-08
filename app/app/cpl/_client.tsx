"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { LinhaDeCpl, MesDeCpl, RelatorioCpl } from "@/lib/marketing/cpl";

function hojeEmSaoPaulo(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function inicioPadrao(): string {
  const [ano, mes] = hojeEmSaoPaulo().split("-").map(Number);
  return new Date(Date.UTC(ano!, mes! - 1 - 3, 1)).toISOString().slice(0, 10);
}

function nomeDaOrigem(plataforma: string, t: (texto: string) => string): string {
  if (plataforma === "meta_ads") return "Meta";
  if (plataforma === "google_ads") return "Google";
  return t("Sem origem");
}

export function CplClient() {
  const t = useT();
  const { activeOrg } = useAuth();
  const [from, setFrom] = useState(inicioPadrao);
  const [to, setTo] = useState(hojeEmSaoPaulo);
  const [incluirImportados, setIncluirImportados] = useState(false);

  const consulta = useQuery({
    queryKey: ["cpl", activeOrg?.orgId ?? null, from, to, incluirImportados],
    enabled: Boolean(from && to && from <= to),
    queryFn: async () => {
      const qs = new URLSearchParams({ from, to });
      if (incluirImportados) qs.set("incluir_importados", "1");
      const resposta = await apiClient.get<{ data: RelatorioCpl }>(`/api/v1/reports/cpl?${qs}`, {
        timeoutMs: 25_000,
        noRetryOnTimeout: true,
      });
      return resposta.data;
    },
  });

  const relatorio = consulta.data;
  const moeda = relatorio?.currency ?? null;
  const dinheiro = useMemo(() => {
    return (valor: number | null) => {
      if (valor == null || valor <= 0) return t("sem gasto");
      if (!moeda) return valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(valor);
    };
  }, [moeda, t]);

  function textoDoCpl(linha: { gasto: number | null; cpl: number | null }): string {
    if (linha.cpl != null) return dinheiro(linha.cpl);
    if (linha.gasto == null || linha.gasto <= 0) return t("sem gasto");
    return "—";
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Custo por lead")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Gasto do anúncio dividido pelos leads que chegaram ao CRM no período.")}
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs">
          {t("De")}
          <Input type="date" className="h-9 w-36" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          {t("Até")}
          <Input type="date" className="h-9 w-36" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={incluirImportados}
            onChange={(e) => setIncluirImportados(e.target.checked)}
          />
          {t("Incluir importados")}
        </label>
      </div>

      {consulta.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
      ) : consulta.isError || !relatorio ? (
        <div className="flex items-center gap-3">
          <p className="text-sm text-error-fg">{t("Não foi possível carregar o custo por lead.")}</p>
          <Button size="sm" variant="outline" onClick={() => void consulta.refetch()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t("Fora da conta")}: {relatorio.excluidos.teste} {t("teste")},{" "}
            {relatorio.excluidos.duplicado_arquivado} {t("duplicado arquivado")}
            {relatorio.incluir_importados
              ? ""
              : `, ${relatorio.excluidos.importado} ${t("importado")}`}
            .
          </p>
          <Secao titulo={t("Google x Meta")}>
            <Tabela
              colunas={[t("Origem"), t("Leads"), t("Gasto"), "CPL"]}
              linhas={relatorio.por_origem.map((linha) => [
                nomeDaOrigem(linha.plataforma, t),
                String(linha.leads),
                dinheiro(linha.gasto),
                textoDoCpl(linha),
              ])}
            />
          </Secao>
          <Secao titulo={t("Evolução mês a mês")}>
            <Tabela
              colunas={[t("Mês"), t("Leads"), "Meta", "Google", t("Sem origem"), t("Gasto"), "CPL"]}
              linhas={relatorio.por_mes.map((mes) => linhaDoMes(mes, dinheiro, textoDoCpl))}
            />
          </Secao>
          <Secao titulo={t("Campanhas")}>
            <TabelaRanking linhas={relatorio.por_campanha} dinheiro={dinheiro} textoDoCpl={textoDoCpl} t={t} />
          </Secao>
          <Secao titulo={t("Conjuntos")}>
            <TabelaRanking linhas={relatorio.por_conjunto} dinheiro={dinheiro} textoDoCpl={textoDoCpl} t={t} />
          </Secao>
          <Secao titulo={t("Criativos")}>
            <TabelaRanking linhas={relatorio.por_criativo} dinheiro={dinheiro} textoDoCpl={textoDoCpl} t={t} />
          </Secao>
          <Secao titulo={t("Motivos de perda")}>
            <Tabela
              colunas={[t("Motivo da perda"), t("Perdidos")]}
              linhas={relatorio.por_motivo.map((motivo) => [motivo.motivo, String(motivo.perdidos)])}
            />
          </Secao>
        </>
      )}
    </div>
  );
}

function linhaDoMes(
  mes: MesDeCpl,
  dinheiro: (valor: number | null) => string,
  textoDoCpl: (linha: { gasto: number | null; cpl: number | null }) => string,
): string[] {
  return [
    mes.mes,
    String(mes.leads),
    String(mes.leads_meta),
    String(mes.leads_google),
    String(mes.leads_sem_origem),
    dinheiro(mes.gasto),
    textoDoCpl(mes),
  ];
}

function TabelaRanking({
  linhas,
  dinheiro,
  textoDoCpl,
  t,
}: {
  linhas: LinhaDeCpl[];
  dinheiro: (valor: number | null) => string;
  textoDoCpl: (linha: { gasto: number | null; cpl: number | null }) => string;
  t: (texto: string) => string;
}) {
  return (
    <Tabela
      colunas={[t("Nome"), t("Origem"), t("Leads"), t("Gasto"), "CPL"]}
      linhas={linhas.map((linha) => [
        linha.nome,
        nomeDaOrigem(linha.plataforma, t),
        String(linha.leads),
        dinheiro(linha.gasto),
        textoDoCpl(linha),
      ])}
    />
  );
}

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{titulo}</h2>
      {children}
    </section>
  );
}

function Tabela({ colunas, linhas }: { colunas: string[]; linhas: string[][] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {colunas.map((coluna) => (
              <th key={coluna} className="px-3 py-2 font-medium">
                {coluna}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.length === 0 ? (
            <tr>
              <td className="px-3 py-3 text-muted-foreground" colSpan={colunas.length}>
                —
              </td>
            </tr>
          ) : (
            linhas.map((linha, indice) => (
              <tr key={`${linha[0]}-${indice}`} className="border-t border-border">
                {linha.map((celula, coluna) => (
                  <td key={coluna} className="px-3 py-2 align-top">
                    {celula}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
