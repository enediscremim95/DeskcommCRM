-- 0326. Aceita os motivos do modal em todo funil da organização do lead.
-- Mantém os códigos canônicos anteriores para integrações já instaladas.
-- A configuração do funil só pode acrescentar strings da própria organização.
create or replace function public.fn_validate_lost_reason_required()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
declare
  -- Espelha MOTIVOS_DE_PERDA em lib/leads/motivo-da-perda.ts.
  v_canonical text[] := array[
    'Região indisponível', 'Dados inválidos/Fake', 'Duplicidade', 'Fornecedor',
    'Teste', 'Motivos pessoais', 'Não se identificou com o modelo',
    'Sem capital para investir', 'Fora do perfil de investimento',
    'Optou por outra franquia', 'Projeto para o futuro', 'Perfil não aprovado',
    'Sem contato / +7 tentativas', 'Sem interesse / Apenas curioso', 'Outro',
    'requested_by_customer', 'price', 'no_response', 'product_unavailable',
    'cancelled_by_store', 'cancelled_by_customer', 'payment_failed', 'other'
  ];
  v_pipeline_extra jsonb;
begin
  if new.status <> 'lost' then
    return new;
  end if;

  if new.lost_reason is null or btrim(new.lost_reason) = '' then
    raise exception 'lost_reason_required' using errcode = '22023';
  end if;

  select settings->'lost_reasons' into v_pipeline_extra
  from public.crm_pipelines
  where id = new.pipeline_id and organization_id = new.organization_id;

  if not found then
    raise exception 'lost_reason_invalid: pipeline fora da organização do lead'
      using errcode = '22023';
  end if;

  if new.lost_reason = any (v_canonical) then
    return new;
  end if;

  if jsonb_typeof(v_pipeline_extra) = 'array' and v_pipeline_extra ? new.lost_reason then
    return new;
  end if;

  raise exception 'lost_reason_invalid' using errcode = '22023';
end;
$$;
