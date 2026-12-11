import { createHash } from "node:crypto";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { prepareSharedIntake, projectEvidence } from "@/lib/channels/shared-intake";
import { mapInboundPayload, type FieldMap } from "./inbound";
import { isRespondiPayload, mapRespondiPayload } from "./respondi";
import { isRdStationPayload, mapRdStationPayload } from "./rdstation";
import type { WebhookSourceSnapshot } from "./lead-reserve";

export async function routeSharedForm(
  source: WebhookSourceSnapshot,
  payload: Record<string, unknown>,
  rawBody: string,
  contentType: string,
  confirmedPhone?: string,
) {
  const mapped = isRespondiPayload(payload)
    ? mapRespondiPayload(payload)
    : isRdStationPayload(payload)
      ? mapRdStationPayload(payload)
      : mapInboundPayload(payload, (source.field_map ?? {}) as FieldMap);
  const eventId =
    typeof payload.external_id === "string" && payload.external_id.trim()
      ? payload.external_id
      : createHash("sha256").update(rawBody).digest("hex");
  const refs = ["empreendimento", "imovel", "imóvel", "property", "projeto"]
    .map((key) => projectEvidence(payload[key]))
    .filter((v): v is string => !!v)
    .map((v) => "project:" + v);
  // O produto de um formulário público só identifica a marca junto com a fonte que o recebeu.
  const product = projectEvidence(payload.produto);
  if (product) refs.push("form-product:" + source.id + ":" + product);
  if (typeof payload.pagina === "string" && payload.pagina.length <= 500) {
    try {
      const page = new URL(
        payload.pagina.includes("://") ? payload.pagina : "https://" + payload.pagina,
      );
      if (["http:", "https:"].includes(page.protocol) && !page.username && !page.password)
        refs.push("page:" + page.host + page.pathname);
    } catch {
      /* Uma página sem referência válida não fornece evidência. */
    }
  }
  const target = await prepareSharedIntake({
    organizationId: source.organization_id,
    sourceId: source.id,
    kind: "form",
    eventId,
    phone: confirmedPhone ?? mapped?.phone ?? null,
    evidence: "form:" + source.id,
    additionalEvidence: refs,
    payload: { body: payload, contentType },
  });
  if (!target.org_id) return null;
  if (target.org_id === source.organization_id) return { ...source, eventKey: target.eventKey };
  const { rows } = await getRequestPool().query<
    Pick<
      WebhookSourceSnapshot,
      | "id"
      | "name"
      | "organization_id"
      | "default_pipeline_id"
      | "default_stage_id"
      | "default_owner_user_id"
      | "merge_repeated_submissions"
    >
  >(
    `select s.id,s.name,s.organization_id,s.default_pipeline_id,s.default_stage_id,s.default_owner_user_id,s.merge_repeated_submissions
       from shared_inbox.members m join public.webhook_sources s
         on s.organization_id=m.organization_id and s.id=m.form_destination_id and s.is_active
         join public.crm_pipelines p on p.organization_id=m.organization_id and p.id=s.default_pipeline_id
         join public.crm_stages st on st.pipeline_id=p.id and st.id=s.default_stage_id
       where m.organization_id=$1 and m.channel_id=$2`,
    [target.org_id, target.local_channel_id],
  );
  if (rows.length !== 1) throw new Error("shared_destination_form_unavailable");
  return {
    ...source,
    ...rows[0]!,
    source_secret: null,
    secret_encrypted: null,
    redirect_to: null,
    eventKey: target.eventKey,
  };
}
