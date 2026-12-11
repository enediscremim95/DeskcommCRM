import { randomUUID } from "node:crypto";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { createAdminClient } from "@/lib/supabase/admin";
import { encontrarOuCriarContatoPorTelefone } from "./contato-por-telefone";
import { isSharedInboxOrganization, sharedPhysicalChannel } from "./shared-inbox";
import { wahaEnvelopeSchema } from "@/lib/waha/envelope";
import { dispatchWahaEvent } from "@/lib/waha/ingest";
import { bareWaMessageId } from "@/lib/waha/message-id";
import { getWahaClient } from "@/lib/waha/client";
import { importarPayloadsSilenciosamente } from "@/lib/waha/historico";
import { replaySharedForm } from "@/app/api/v1/webhooks/in/[token]/route";

interface Pending {
  id: string;
  kind: "form" | "waha" | "import";
  identity_key: string | null;
  payload: Record<string, unknown>;
  source_org: string;
  source_id: string;
  event_key: string;
}

export async function listSharedTriage(org: string, user: string) {
  if (!isSharedInboxOrganization(org)) return null;
  const db = getRequestPool();
  const { rows: members } = await db.query<{ organization_id: string; display_name: string }>(
    `select m.organization_id,o.display_name from shared_inbox.members m
       join public.organizations o on o.id=m.organization_id
       where m.pair_id=shared_inbox.operator_pair($1,$2) order by m.slot`,
    [org, user],
  );
  if (members.length !== 2 || members.some((m) => !isSharedInboxOrganization(m.organization_id)))
    return null;
  const { rows } = await db.query<{
    id: string;
    identity_key: string | null;
    kind: string;
    reason: string | null;
    organization_id: string | null;
    hint: string | null;
  }>(
    `select e.id,e.identity_key,e.kind,a.reason,a.organization_id,
       left(coalesce(e.payload#>>'{payload,body}',e.payload#>>'{body,empreendimento}',e.payload->>'name'),160) as hint
       from shared_inbox.pending_events e left join shared_inbox.assignments a
         on a.pair_id=e.pair_id and a.identity_key=e.identity_key
       where e.pair_id=shared_inbox.operator_pair($1,$2) and e.processed_at is null
       order by e.created_at,e.id limit 100`,
    [org, user],
  );
  return { members, events: rows };
}

export async function decideSharedEvent(
  org: string,
  user: string,
  id: string,
  destination: string,
  verifiedPhone: string | null,
) {
  if (!isSharedInboxOrganization(org) || !isSharedInboxOrganization(destination))
    throw new Error("shared_choice_forbidden");
  const pool = getRequestPool();
  // A escolha é confirmada antes do replay: os consumidores usam outras conexões.
  const choice = await pool.query("select shared_inbox.choose_event($1,$2,$3,$4,$5)", [
    org,
    user,
    id,
    destination,
    verifiedPhone,
  ]);
  if (choice.rowCount !== 1) throw new Error("shared_choice_unavailable");
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    const { rows } = await conn.query<Pending & { local_channel: string }>(
      `select e.*, m.channel_id as local_channel from shared_inbox.pending_events e
        join shared_inbox.assignments a on a.pair_id=e.pair_id and a.identity_key=e.identity_key
        join shared_inbox.members m on m.pair_id=e.pair_id and m.organization_id=a.organization_id
        where e.id=$3 and e.pair_id=shared_inbox.operator_pair($1,$2) and a.organization_id=$4
        and e.processed_at is null for update of e`,
      [org, user, id, destination],
    );
    const e = rows[0];
    if (e && e.identity_key) {
      const admin = createAdminClient();
      if (e.kind === "form") {
        const result = await conn.query<{ path_token: string }>(
          "select path_token from public.webhook_sources where id=$1 and organization_id=$2 and is_active",
          [e.source_id, e.source_org],
        );
        if (!result.rows[0]) throw new Error("shared_source_unavailable");
        await replaySharedForm(
          result.rows[0].path_token,
          e.source_id,
          e.payload.body as Record<string, unknown>,
          e.event_key,
          e.identity_key,
        );
      } else if (e.kind === "waha") {
        const envelope = wahaEnvelopeSchema.parse(e.payload);
        await dispatchWahaEvent(
          admin,
          {
            id: e.local_channel,
            organization_id: destination,
            is_warmup_complete: null,
            warmup_started_at: null,
          },
          envelope,
          randomUUID(),
          e.identity_key,
        );
        const external =
          envelope.payload?.editedMessageId ??
          envelope.payload?.revokedMessageId ??
          envelope.payload?.id;
        const receipt = await conn.query(
          "select 1 from public.messages where organization_id=$1 and channel_session_id=$2 and external_id=any($3)",
          [destination, e.local_channel, external ? [external, bareWaMessageId(external)] : []],
        );
        if (!receipt.rowCount) throw new Error("shared_message_replay_pending");
      } else {
        const contact = await encontrarOuCriarContatoPorTelefone(admin, {
          organizationId: destination,
          phone: e.identity_key,
          name: typeof e.payload.name === "string" ? e.payload.name : e.identity_key,
          email: typeof e.payload.email === "string" ? e.payload.email : null,
          matchPhoneOnly: true,
          source: e.payload.chatId ? "whatsapp" : "import_csv",
        });
        if (!contact.contato) throw new Error("shared_contact_replay_pending");
        if (typeof e.payload.chatId === "string") {
          const physical = await sharedPhysicalChannel(destination);
          const client = getWahaClient();
          if (!client) throw new Error("shared_history_unavailable");
          const history = await client.getChatMessages(
            physical.waha_session_name,
            e.payload.chatId,
            { limit: 200, offset: 0, downloadMedia: false },
          );
          if (history.status !== "ok") throw new Error("shared_history_unavailable");
          const result = await importarPayloadsSilenciosamente({
            admin,
            sessao: {
              id: e.local_channel,
              organization_id: destination,
              waha_session_name: physical.waha_session_name,
              metadata: {},
            },
            contato: contact.contato,
            payloads: history.data,
          });
          if (!result.conversationId) throw new Error("shared_history_replay_pending");
        }
      }
      await conn.query(
        "update shared_inbox.pending_events set processed_at=now(),payload='{}'::jsonb where id=$1",
        [id],
      );
    }
    await conn.query("commit");
  } catch (err) {
    await conn.query("rollback");
    throw err;
  } finally {
    conn.release();
  }
}
