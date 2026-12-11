import type { NextResponse } from "next/server";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { fail, ok } from "@/lib/api/wrappers";
import type { createAdminClient } from "@/lib/supabase/admin";
import { isSharedInboxOrganization, sharedPhysicalChannel } from "@/lib/channels/shared-inbox";
import { prepareSharedIntake, projectEvidence } from "@/lib/channels/shared-intake";
import { conferirContratoWaha, type WahaRoteamento } from "./envelope";
import { bodyOf, dispatchWahaEvent, parseChatId, telefoneAlternativoDe } from "./ingest";
import { bareWaMessageId, chatIdFromWaMessageId } from "./message-id";

type Session = Parameters<typeof dispatchWahaEvent>[1];

export async function handleSharedWebhook(
  admin: ReturnType<typeof createAdminClient>,
  session: Session,
  routed: WahaRoteamento,
  signed: boolean,
  requestId: string,
): Promise<NextResponse | null> {
  if (!isSharedInboxOrganization(session.organization_id)) return null;
  if (!signed) return fail("unauthenticated", "shared_signature_required", 401, { requestId });
  const parsed = conferirContratoWaha(routed);
  if (!parsed.ok) return fail("validation_failed", "invalid_shared_event", 400, { requestId });
  const envelope = parsed.envelope;
  const p = envelope.payload;
  const event = envelope.event ?? "";
  if (event === "session.status" || event === "state.change") {
    const physical = await sharedPhysicalChannel(session.organization_id);
    return physical.id === session.id ? null : ok({ accepted: true }, { requestId });
  }
  if (
    !p ||
    !["message", "message.any", "message.ack", "message.edited", "message.revoked"].includes(event)
  ) {
    return ok({ accepted: true }, { requestId });
  }
  if (
    (event === "message" || event === "message.any") &&
    !bodyOf(p) &&
    !p.hasMedia &&
    !p.media &&
    !p.mediaUrl
  ) {
    return ok({ accepted: true }, { requestId });
  }
  const id = p.editedMessageId ?? p.revokedMessageId ?? p.id;
  if (!id) return fail("validation_failed", "shared_event_without_id", 422, { requestId });
  const chat = p.fromMe
    ? (p.to ?? chatIdFromWaMessageId(id) ?? p.from)
    : (chatIdFromWaMessageId(id) ?? p.from);
  const identity = parseChatId(chat ?? "");
  if (identity.kind === "group") return ok({ accepted: true }, { requestId });
  let phone = identity.kind === "phone" ? identity.phone : telefoneAlternativoDe(p);
  if (!phone && identity.kind === "lid") {
    const { rows } = await getRequestPool().query<{ phone: string | null }>(
      `select case when count(distinct shared_inbox.phone_key(c.phone_number))=1
        then min(shared_inbox.phone_key(c.phone_number)) end as phone
        from shared_inbox.members mine join shared_inbox.members m on m.pair_id=mine.pair_id
        join public.contacts c on c.organization_id=m.organization_id
        where mine.organization_id=$1 and c.wa_lid=$2 and c.is_merged_into is null and not c.is_anonymized`,
      [session.organization_id, identity.lid],
    );
    phone = rows[0]?.phone ?? null;
  }
  const message = event === "message" || event === "message.any";
  const evidence = message && !p.fromMe ? projectEvidence(bodyOf(p)) : null;
  const key = JSON.stringify([
    message ? "message" : event,
    bareWaMessageId(id),
    event === "message.ack" ? p.ack : null,
    event === "message.edited" ? [p.timestamp, bodyOf(p)] : null,
  ]);
  const target = await prepareSharedIntake({
    organizationId: session.organization_id,
    sourceId: session.id,
    kind: "waha",
    eventId: key,
    phone,
    evidence: evidence ? "message:" + evidence : null,
    additionalEvidence: evidence ? ["project:" + evidence] : [],
    payload: envelope,
  });
  if (!target.org_id || !target.local_channel_id)
    return ok({ accepted: true }, { status: 202, requestId });
  const db = getRequestPool();
  const where = `from public.messages msg join public.contacts c on c.id=msg.contact_id and c.organization_id=msg.organization_id
    where msg.organization_id=$1 and msg.channel_session_id=$2
    and shared_inbox.phone_key(c.phone_number)=shared_inbox.phone_key($3)`;
  const keys = [target.org_id, target.local_channel_id, phone];
  // Durante a requisição de envio ainda não temos o ID devolvido pelo WAHA.
  // Devolver erro transitório preserva a reentrega sem materializar um eco.
  if (message && p.fromMe) {
    const pending = await db.query(
      `select 1 ${where} and msg.direction='outbound' and msg.external_id is null
      and msg.sent_via in ('user','ai') and msg.status in ('queued','sending') limit 1`,
      keys,
    );
    if (pending.rowCount)
      return fail("service_unavailable", "shared_send_pending", 503, { requestId });
  }
  await dispatchWahaEvent(
    admin,
    { ...session, id: target.local_channel_id, organization_id: target.org_id },
    envelope,
    requestId,
    phone ?? undefined,
  );
  if (message) {
    const receipt = await db.query(`select 1 ${where} and msg.external_id=any($4) limit 1`, [
      ...keys,
      [id, bareWaMessageId(id)],
    ]);
    if (!receipt.rowCount)
      return fail("service_unavailable", "shared_message_pending", 503, { requestId });
  }
  return ok({ accepted: true }, { requestId });
}
