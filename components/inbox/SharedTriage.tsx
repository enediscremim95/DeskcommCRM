import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { decideSharedEvent, listSharedTriage } from "@/lib/channels/shared-triage";
import { z } from "zod";

async function choose(form: FormData) {
  "use server";
  if (await requireSupportWrite()) throw new Error("Acesso de escrita necessário.");
  const user = await requireAuth();
  const active = await resolveActiveOrg(user);
  if (!active || user.support) throw new Error("Acesso de escrita necessário.");
  const phone = form.get("phone");
  await decideSharedEvent(
    active.orgId,
    user.id,
    z.uuid().parse(form.get("event")),
    z.uuid().parse(form.get("org")),
    phone
      ? z
          .string()
          .regex(/^\+[1-9]\d{7,14}$/)
          .parse(phone)
      : null,
  );
  revalidatePath("/app/inbox");
}

export async function SharedTriage({ org, user }: { org: string; user: string }) {
  const queue = await listSharedTriage(org, user);
  if (!queue) redirect("/app/kanban");
  return (
    <section className="mx-auto max-w-3xl space-y-5 p-6">
      <h1 className="text-xl font-semibold">Triagem do canal compartilhado</h1>
      {queue.events.length === 0 && <p>Nenhuma entrada pendente.</p>}
      {queue.events.map((event) => (
        <form key={event.id} action={choose} className="space-y-2 rounded-md border p-4">
          <input type="hidden" name="event" value={event.id} />
          <p className="font-medium">{event.identity_key ?? "Telefone ainda sem confirmação"}</p>
          <p>
            {event.kind === "form" ? "Formulário" : event.kind === "import" ? "Importação" : "Mensagem"}
            {event.reason === "conflict" ? " · Histórico nas duas carteiras" : ""}
          </p>
          {event.hint && <p>{event.hint}</p>}
          {!event.identity_key && (
            <label className="block">
              Telefone confirmado, com código do país
              <input
                className="block rounded border px-2 py-1"
                type="tel"
                name="phone"
                required
                placeholder="+55…"
              />
            </label>
          )}
          {
            <div className="flex flex-wrap gap-2">
              {queue.members
                .filter(
                  (m) => !event.organization_id || event.organization_id === m.organization_id,
                )
                .map((m) => (
                  <button
                    key={m.organization_id}
                    type="submit"
                    name="org"
                    value={m.organization_id}
                    className="rounded-md border px-3 py-2"
                  >
                    {event.organization_id ? "Processar em " : "Atribuir a "}
                    {m.display_name}
                  </button>
                ))}
            </div>
          }
        </form>
      ))}
    </section>
  );
}
