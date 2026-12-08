import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { unirMotivosDePerda } from "@/lib/leads/filtros-do-quadro";
import { motivosDePerdaConfigurados } from "@/lib/leads/motivo-da-perda";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * As opções do filtro de motivo são as que EXISTEM na organização, mais o
 * vocabulário que o banco aceita. Montar a lista só com a página carregada
 * escondia motivo que estava na página seguinte.
 */
export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const organizationId = authz.org.orgId;
  const gravados: string[] = [];
  const pagina = 1_000;

  for (let inicio = 0; inicio < 20_000; inicio += pagina) {
    const { data, error } = await supabase
      .from("crm_leads")
      .select("lost_reason")
      .eq("organization_id", organizationId)
      .not("lost_reason", "is", null)
      .order("id")
      .range(inicio, inicio + pagina - 1);
    if (error) {
      return fail("internal_error", "Não foi possível ler os motivos de perda.", 500, { requestId });
    }
    const linhas = (data ?? []) as Array<{ lost_reason: string | null }>;
    for (const linha of linhas) {
      if (linha.lost_reason?.trim()) gravados.push(linha.lost_reason.trim());
    }
    if (linhas.length < pagina) break;
  }

  const { data: funis, error: erroFunis } = await supabase
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId);
  if (erroFunis) {
    return fail("internal_error", "Não foi possível ler os motivos de perda.", 500, { requestId });
  }

  const configurados = ((funis ?? []) as Array<{ settings: unknown }>).flatMap((funil) =>
    motivosDePerdaConfigurados(funil.settings),
  );

  return ok(
    {
      motivos: unirMotivosDePerda([gravados, configurados, [...CANONICAL_LOST_REASONS]]),
    },
    { requestId },
  );
}
