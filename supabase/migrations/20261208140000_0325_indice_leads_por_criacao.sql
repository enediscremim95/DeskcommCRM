-- 0325. Índice para o relatório de custo por lead varrer a organização por data
-- de criação sem varrer a tabela inteira. Só aditivo. Não muda dado nem coluna.
--
-- Reversão: drop index if exists public.idx_crm_leads_org_created_at;

create index if not exists idx_crm_leads_org_created_at
  on public.crm_leads (organization_id, created_at, id);
