import { z } from "zod";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ApiError } from "@/lib/api/types";
import type { ChannelSessionRef } from "./session-ref";

const pairSchema = z.tuple([z.uuid(), z.uuid()]).refine(([left, right]) => left !== right);

export function isSharedInboxOrganization(
  orgId: string,
  setting = process.env.SHARED_INBOX_ORGANIZATIONS,
): boolean {
  if (!setting?.trim()) return false;
  const pair = pairSchema.parse(
    setting
      .toLowerCase()
      .split(",")
      .map((id) => id.trim()),
  );
  return pair.includes(orgId.toLowerCase());
}

export async function sharedPhysicalChannel(orgId: string) {
  const { rows } = await getRequestPool().query<{
    id: string;
    organization_id: string;
    waha_session_name: string;
  }>(
    `select c.id,c.organization_id,c.waha_session_name from shared_inbox.members m
       join shared_inbox.pairs p on p.id=m.pair_id
       join shared_inbox.members owner on owner.pair_id=p.id and owner.channel_id=p.physical_channel_id
       join public.channel_sessions c on c.id=owner.channel_id and c.organization_id=owner.organization_id
       where m.organization_id=$1 and c.provider='waha' and c.archived_at is null`,
    [orgId],
  );
  if (rows.length !== 1 || !isSharedInboxOrganization(rows[0]!.organization_id))
    throw new Error("shared_channel_unavailable");
  return rows[0]!;
}

type Channel = ChannelSessionRef & { status: string; archived_at?: string | null };

export async function resolveSharedInboxReply(
  orgId: string,
  conversationId: string,
  channel: Channel | null,
  requestId: string,
): Promise<Channel | null> {
  if (!isSharedInboxOrganization(orgId) || channel?.provider !== "waha") return channel;
  if (channel.archived_at) return channel;
  const { rows } = await getRequestPool().query<{ session_name: string; session_status: string }>(
    "select session_name, session_status from shared_inbox.reply_transport($1, $2)",
    [orgId, conversationId],
  );
  if (rows.length !== 1) {
    throw new ApiError(
      403,
      "forbidden",
      undefined,
      requestId,
      "A conversa não está atribuída a esta carteira.",
    );
  }
  return { ...channel, waha_session_name: rows[0]!.session_name, status: rows[0]!.session_status };
}
