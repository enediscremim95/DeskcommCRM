"use client";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/hooks/i18n/useT";
import {
  opcoesDeQualificacao,
  type FiltroDeQualificacao,
} from "@/lib/leads/opcoes-de-qualificacao";

export function rotuloDeQualificacao(
  valor: FiltroDeQualificacao | undefined,
  t: (texto: string) => string,
): string {
  if (valor === undefined) return t("Todas");
  if (valor === "none") return t("Não informado");
  return `★ ${valor}`;
}

/**
 * Menu da nota do lead. As opções vêm da escala, não dos cards visíveis.
 */
export function FiltroDeQualificacao({
  value,
  onChange,
}: {
  value: FiltroDeQualificacao | undefined;
  onChange: (next: FiltroDeQualificacao | undefined) => void;
}) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-testid="filtro-qualificacao">
          {t("Qualificação")}: {rotuloDeQualificacao(value, t)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={() => onChange(undefined)}>{t("Todas")}</DropdownMenuItem>
        {opcoesDeQualificacao().map((opcao) => (
          <DropdownMenuItem key={String(opcao)} onClick={() => onChange(opcao)}>
            {rotuloDeQualificacao(opcao, t)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
