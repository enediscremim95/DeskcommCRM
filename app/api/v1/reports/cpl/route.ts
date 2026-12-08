import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { montarRelatorioCpl, type GastoParaCpl, type LeadParaCpl } from "@/lib/marketing/cpl";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllPages } from "@/lib/supabase/fetch-all-pages";

export const dynamic = "force-dynamic";

const dataCivil = /^\d{4}-\d{2}-\d{2}$/;
const consulta = z
  .object({
    from: z.string().regex(dataCivil),
    to: z.string().regex(dataCivil),
    incluir_importados: z.enum(["0", "1"]).optional(),
  })
  .superRefine((valor, contexto) => {
    const dias =
      (Date.parse(`${valor.to}T00:00:00Z`) - Date.parse(`${valor.from}T00:00:00Z`)) / 86_400_000;
    if (dias < 0 || dias > 731) {
      contexto.addIssue({ code: "custom", message: "Período deve ter até 731 dias." });
    }
  });

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "reports" });
  if (!authz.ok) return authz.response;

  const params = new URL(request.url).searchParams;
  const parsed = consulta.safeParse({
    from: params.get("from"),
    to: params.get("to"),
    incluir_importados: params.get("incluir_importados") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_error", "Período inválido.", 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const organizationId = authz.org.orgId;
  const admin = createAdminClient();
  const { data: config, error: erroConfig } = await admin
    .from("traffic_dashboard_configs" as never)
    .select("published_generation")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroConfig) {
    return fail("internal_error", "Não foi possível ler o custo por lead.", 500, { requestId });
  }
  const geracao = (config as { published_generation?: string | null } | null)?.published_generation ?? null;

  const { data: contas, error: erroContas } = await admin
    .from("traffic_dashboard_accounts" as never)
    .select("currency")
    .eq("organization_id", organizationId);
  if (erroContas) {
    return fail("internal_error", "Não foi possível ler o custo por lead.", 500, { requestId });
  }
  const moedas = [
    ...new Set(
      ((contas ?? []) as Array<{ currency: string | null }>)
        .map((conta) => conta.currency)
        .filter((moeda): moeda is string => Boolean(moeda)),
    ),
  ];

  const de = `${parsed.data.from}T00:00:00.000Z`;
  const ateExclusivo = new Date(`${parsed.data.to}T00:00:00.000Z`);
  ateExclusivo.setUTCDate(ateExclusivo.getUTCDate() + 2);

  try {
    const [leads, gastos] = await Promise.all([
      fetchAllPages<LeadParaCpl & { id: string }>(
        (inicio, fim) =>
          admin
            .from("crm_leads")
            .select("id, created_at, status, source, source_metadata, lost_reason, tags")
            .eq("organization_id", organizationId)
            .gte("created_at", new Date(Date.parse(de) - 86_400_000).toISOString())
            .lt("created_at", ateExclusivo.toISOString())
            .order("created_at")
            .order("id")
            .range(inicio, fim),
        { resource: "cpl.leads", logContext: { request_id: requestId } },
      ),
      geracao
        ? fetchAllPages<GastoParaCpl & { id: string }>(
            (inicio, fim) =>
              admin
                .from("traffic_dashboard_facts" as never)
                .select(
                  "id, occurred_on, platform, campaign_name, adset_name, ad_id, ad_name, spend",
                )
                .eq("organization_id", organizationId)
                .eq("sync_generation", geracao)
                .gte("occurred_on", parsed.data.from)
                .lte("occurred_on", parsed.data.to)
                .order("occurred_on")
                .order("id")
                .range(inicio, fim),
            { resource: "cpl.gastos", logContext: { request_id: requestId } },
          )
        : Promise.resolve([]),
    ]);

    return ok(
      montarRelatorioCpl({
        from: parsed.data.from,
        to: parsed.data.to,
        currency: moedas.length === 1 ? moedas[0]! : null,
        incluirImportados: parsed.data.incluir_importados === "1",
        leads,
        gastos,
      }),
      { requestId },
    );
  } catch {
    return fail("internal_error", "Não foi possível ler o custo por lead.", 500, { requestId });
  }
}
