-- 0324, a junção automática de duplicados deixa de testar todo negócio aberto.
--
-- A 0286 calculava `fn_negocio_vazio_para_juncao` para cada negócio aberto com
-- contato antes de agrupar. Em produção (05/12/2026) eram 9.736 chamadas por
-- passada, e o cron `juntar-duplicados` respondia 500 com 57014 (statement
-- timeout de 8 s) em quase toda rodada: a junção não acontecia e o banco pagava
-- os 8 s a cada vez. Agora só entram os grupos que têm um par aberto dentro da
-- janela. Medido em produção com janela de 30 dias: os mesmos 1.042 pares
-- candidatos, com zero diferença nos dois sentidos. Com a janela real de 2 min,
-- a consulta caiu de 1,2 s para 0,09 s numa VPS ociosa.
--
-- Mesma assinatura, mesmas permissões, mesmo comportamento. Sem trigger, sem
-- backfill e sem dado tocado: só `create or replace`.
--
-- Reversão: reaplicar o bloco da função da migration 0286.

create or replace function public.fn_juntar_duplicados_recentes(
  p_lote int default 50,
  p_janela interval default '2 minutes',
  p_minimo_idade interval default '20 seconds',
  p_organizacao uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limite integer;
  v_par record;
  v_resultado jsonb;
  v_juntados integer := 0;
  v_ignorados_risco integer := 0;
begin
  if p_janela is null or p_janela <= interval '0 seconds'
     or p_minimo_idade is null or p_minimo_idade < interval '0 seconds' then
    raise exception using errcode = '22023', message = 'janela_de_juncao_invalida';
  end if;

  v_limite := least(500, greatest(1, coalesce(p_lote, 50)));
  perform pg_catalog.set_config('lock_timeout', '250ms', true);
  perform pg_catalog.set_config('app.juncao_negocio_actor', 'sistema', true);
  perform pg_catalog.set_config(
    'app.juncao_negocio_motivo',
    'junção automática: formulário e WhatsApp do mesmo contato em até 2 minutos',
    true
  );

  for v_par in
    -- 0324: só os grupos (organização, contato, funil) com pelo menos um par
    -- aberto nascido dentro da janela chegam a `base`. Antes, o teste de cartão
    -- vazio rodava para TODO negócio aberto (9.736 em 05/12/2026) a cada
    -- passada, e a passada estourava o statement_timeout de 8 s. O resultado é
    -- o mesmo: um grupo sem par na janela não produz candidato (a junção de `x`
    -- exige a janela), e funil nulo nunca produziu (`x.pipeline_id =
    -- e.pipeline_id`). O grupo continua inteiro em `base`, então as contagens
    -- de vazios e com contexto não mudam.
    with perto as (
      select distinct a.organization_id, a.contact_id, a.pipeline_id
        from public.crm_leads a
        join public.crm_leads b
          on b.organization_id = a.organization_id
         and b.contact_id = a.contact_id
         and b.pipeline_id = a.pipeline_id
         and b.id <> a.id
         and b.status = 'open'
       where a.status = 'open'
         and a.contact_id is not null
         and (p_organizacao is null or a.organization_id = p_organizacao)
         -- Mesma régua de `candidatos` (segundos absolutos), não `created_at ±
         -- p_janela`: somar intervalo de dias ou meses a timestamptz segue o
         -- calendário do fuso da sessão, e na virada do horário de verão o
         -- pré-filtro ficaria mais estreito que a janela e perderia par.
         and abs(extract(epoch from (b.created_at - a.created_at)))
               <= extract(epoch from p_janela)
    ), base as (
      select l.*,
             public.fn_negocio_vazio_para_juncao(l.organization_id, l.id) as vazio
        from public.crm_leads l
        join perto p
          on p.organization_id = l.organization_id
         and p.contact_id = l.contact_id
         and p.pipeline_id = l.pipeline_id
       where l.status = 'open'
         and l.contact_id is not null
         and (p_organizacao is null or l.organization_id = p_organizacao)
    ), grupos as (
      select organization_id, contact_id, pipeline_id,
             count(*) filter (where vazio) as vazios,
             count(*) filter (where not vazio) as com_contexto,
             (array_agg(id order by created_at, id) filter (where not vazio))[1] as contextual,
             (array_agg(id order by created_at, id))[1] as mais_antigo
        from base
       group by organization_id, contact_id, pipeline_id
      having count(*) > 1
         and count(*) filter (where vazio) > 0
         and count(*) filter (where not vazio) <= 1
    ), escolhas as (
      select g.*,
             coalesce(g.contextual, g.mais_antigo) as survivor_id
        from grupos g
    ), candidatos as (
      select e.organization_id,
             e.survivor_id,
             x.id as absorbed_id,
             greatest(s.created_at, x.created_at) as mais_novo_em,
             exists (
               select 1 from public.crm_lead_risk_states rs
                where rs.organization_id = e.organization_id
                  and rs.lead_id = e.survivor_id
             ) and exists (
               select 1 from public.crm_lead_risk_states ra
                where ra.organization_id = e.organization_id
                  and ra.lead_id = x.id
             ) as risco_bloqueante
        from escolhas e
        join base s
          on s.organization_id = e.organization_id and s.id = e.survivor_id
        join base x
          on x.organization_id = e.organization_id
         and x.contact_id = e.contact_id
         and x.pipeline_id = e.pipeline_id
         and x.id <> e.survivor_id
         and x.vazio
       where abs(extract(epoch from (s.created_at - x.created_at)))
               <= extract(epoch from p_janela)
         and greatest(s.created_at, x.created_at) <= pg_catalog.clock_timestamp() - p_minimo_idade
    )
    select organization_id, survivor_id, absorbed_id, risco_bloqueante
      from candidatos
     order by risco_bloqueante, mais_novo_em, absorbed_id
     limit v_limite
  loop
    if v_par.risco_bloqueante then
      v_ignorados_risco := v_ignorados_risco + 1;
      continue;
    end if;

    begin
      v_resultado := public.fn_juntar_negocios(
        v_par.organization_id,
        v_par.survivor_id,
        v_par.absorbed_id
      );
      if v_resultado->>'outcome' = 'merged' then
        v_juntados := v_juntados + 1;
      end if;
    exception
      when lock_not_available then
        null;
      when sqlstate '55000' then
        v_ignorados_risco := v_ignorados_risco + 1;
    end;
  end loop;

  return jsonb_build_object(
    'juntados', v_juntados,
    'ignorados_por_risco', v_ignorados_risco
  );
end;
$$;

revoke execute on function public.fn_juntar_duplicados_recentes(integer, interval, interval, uuid)
  from public, anon, authenticated;
grant execute on function public.fn_juntar_duplicados_recentes(integer, interval, interval, uuid)
  to service_role;

notify pgrst, 'reload schema';
