import { notFound, redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { PipelinePageClient } from "./_client";

export const dynamic = "force-dynamic";

export default async function PipelinePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const { id } = await params;
  const supabase = await createClient();
  // Mesma razão da Agenda: a RLS é piso, não escopo. Sem este filtro o funil de
  // OUTRA organização do mesmo usuário abre, e o quadro monta com as etapas de
  // um lugar e o cabeçalho de outro.
  const { data: pipeline } = await supabase
    .from("crm_pipelines")
    .select("id, name, vocabulary")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!pipeline) notFound();
  return (
    <div className="flex min-w-0 flex-col p-2 sm:p-4 md:px-6 md:pt-6 md:pb-0">
      {/* Sem "voltar para Funis": o quadro é destino de uso diário, alcançado
          pelo menu, não uma subtela das configurações. O link levava para a
          tela de configurar etapas, que não é de onde a pessoa veio. */}
      <div className="min-h-0 flex-1">
        <PipelinePageClient key={id} pipelineId={id} initialName={pipeline.name} />
      </div>
    </div>
  );
}
