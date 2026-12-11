import { createHash } from "node:crypto";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { isSharedInboxOrganization } from "./shared-inbox";

export function projectEvidence(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 240) return null;
  const text = value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
  return text || null;
}

export interface SharedIntake {
  organizationId: string;
  sourceId: string;
  kind: "waha" | "form" | "import";
  eventId: string;
  phone: string | null;
  evidence: string | null;
  additionalEvidence?: string[];
  payload: unknown;
}

export async function prepareSharedIntake(input: SharedIntake) {
  const eventKey = createHash("sha256")
    .update(JSON.stringify([input.kind, input.sourceId, input.eventId]))
    .digest("hex");
  const pool = getRequestPool();
  // Se duas referências válidas discordam, a decisão permanece com a triagem.
  const evidence = [input.evidence, ...(input.additionalEvidence ?? [])].filter(
    (v): v is string => !!v,
  );
  const { rows } = await pool.query<{ org_id: string | null; local_channel_id: string | null }>(
    `select org_id,local_channel_id from shared_inbox.prepare($1,$2,$3,$4,$5,(
      select case when count(distinct s.organization_id)=1 then min(s.source_key) end
        from shared_inbox.sources s join shared_inbox.members m on m.pair_id=s.pair_id
        where m.organization_id=$1 and s.source_key=any($6::text[])
    ),$7::jsonb)`,
    [
      input.organizationId,
      input.sourceId,
      input.kind,
      eventKey,
      input.phone,
      evidence,
      JSON.stringify(input.payload),
    ],
  );
  if (rows.length !== 1) throw new Error("shared_intake_unavailable");
  const target = rows[0]!;
  if (target.org_id && !isSharedInboxOrganization(target.org_id))
    throw new Error("shared_pair_mismatch");
  return { ...target, eventKey };
}
