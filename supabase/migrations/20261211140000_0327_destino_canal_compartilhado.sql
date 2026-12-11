-- A configuração é privada e vazia na instalação. O grupo abrange exatamente
-- dois canais lógicos; só o primeiro representa uma sessão de transporte.
create schema if not exists shared_inbox;
revoke all on schema shared_inbox from public, anon, authenticated;

create table if not exists shared_inbox.pairs (
  id uuid primary key default gen_random_uuid(),
  physical_channel_id uuid not null unique references public.channel_sessions(id)
);

create table if not exists shared_inbox.members (
  pair_id uuid not null references shared_inbox.pairs(id),
  slot smallint not null check (slot in (1, 2)),
  organization_id uuid not null unique,
  channel_id uuid not null unique,
  form_destination_id uuid references public.webhook_sources(id),
  primary key (pair_id, slot),
  unique (pair_id, organization_id),
  foreign key (organization_id, channel_id)
    references public.channel_sessions(organization_id, id)
);

-- Uma fonte cadastrada do lado do servidor constitui evidência de destino.
-- O nome ou a organização que vêm no corpo de um formulário não constituem.
create table if not exists shared_inbox.sources (
  pair_id uuid not null,
  source_key text not null,
  organization_id uuid not null,
  primary key (pair_id, source_key),
  foreign key (pair_id, organization_id) references shared_inbox.members(pair_id, organization_id)
);

create table if not exists shared_inbox.assignments (
  pair_id uuid not null references shared_inbox.pairs(id),
  identity_key text not null,
  organization_id uuid,
  reason text not null check (reason in ('unknown','conflict','history','source','operator')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  primary key (pair_id, identity_key),
  foreign key (pair_id, organization_id) references shared_inbox.members(pair_id, organization_id),
  check ((reason in ('unknown','conflict')) = (organization_id is null)),
  check ((reason = 'operator') = (decided_by is not null))
);

-- O argumento é um telefone já validado, nunca um LID, telefone da sessão ou
-- texto livre. A forma antiga de celular brasileiro corresponde à atual.
create or replace function shared_inbox.phone_key(p_phone text)
returns text language sql immutable strict set search_path = '' as $$
  select case
    when p_phone ~ '^\+55[1-9][0-9][6-9][0-9]{7}$'
      then left(p_phone, 5) || '9' || substr(p_phone, 6)
    when p_phone ~ '^\+[1-9][0-9]{7,14}$' then p_phone
  end
$$;

create or replace function shared_inbox.resolve(
  p_pair uuid, p_phone text, p_source_key text default null
) returns shared_inbox.assignments language plpgsql set search_path = '' as $$
declare
  k text := shared_inbox.phone_key(p_phone);
  a shared_inbox.assignments;
  history uuid[];
  destination uuid;
  alternate text;
begin
  if k is null then raise exception 'shared_phone_required'; end if;
  if (select count(*) from shared_inbox.members where pair_id=p_pair) <> 2
     or not exists (
       select 1 from shared_inbox.members m join shared_inbox.pairs p on p.id=m.pair_id
       join public.channel_sessions c on c.id=p.physical_channel_id
       where p.id=p_pair and m.channel_id=p.physical_channel_id and c.provider='waha'
     ) then raise exception 'shared_pair_incomplete'; end if;

  insert into shared_inbox.assignments(pair_id, identity_key, reason)
    values (p_pair, k, 'unknown') on conflict do nothing returning * into a;
  if not found then
    -- Quem já foi para a fila só sai por escolha humana, inclusive se outra
    -- fonte aparecer enquanto o corretor estiver decidindo.
    select * into strict a from shared_inbox.assignments
      where pair_id=p_pair and identity_key=k for update;
    return a;
  end if;

  if k ~ '^\+55[1-9][0-9]9[6-9][0-9]{7}$' then
    alternate := left(k, 5) || substr(k, 7);
  end if;
  select array_agg(distinct c.organization_id) into history
    from public.contacts c join shared_inbox.members m on m.organization_id=c.organization_id
    where m.pair_id=p_pair and c.phone_number in (k, alternate)
      and c.is_merged_into is null and not c.is_anonymized;
  if cardinality(history)>1 then
    a.reason := 'conflict';
  elsif cardinality(history)=1 then
    destination := history[1];
    a.reason := 'history';
  else
    select organization_id into destination from shared_inbox.sources
      where pair_id=p_pair and source_key=p_source_key;
    if destination is null then return a; end if;
    a.reason := 'source';
  end if;
  update shared_inbox.assignments set organization_id=destination, reason=a.reason,
    decided_at=case when destination is not null then now() end
    where pair_id=p_pair and identity_key=k returning * into a;
  return a;
end $$;

-- O chamador interno passa o usuário autenticado. O próprio banco verifica
-- participação ativa de escrita nas duas marcas antes de decidir a pendência.
create or replace function shared_inbox.choose(
  p_pair uuid, p_phone text, p_destination uuid, p_user uuid
) returns shared_inbox.assignments language plpgsql set search_path = '' as $$
declare
  k text := shared_inbox.phone_key(p_phone);
  a shared_inbox.assignments;
begin
  if not exists (select 1 from shared_inbox.members where pair_id=p_pair and organization_id=p_destination)
     or 2 <> (select count(distinct m.organization_id) from shared_inbox.members m
       join public.user_organizations u on u.organization_id=m.organization_id
       where m.pair_id=p_pair and u.user_id=p_user and u.accepted_at is not null
         and u.revoked_at is null and u.role in ('agent','manager','admin'))
    then raise exception 'shared_choice_forbidden' using errcode='42501'; end if;
  select * into strict a from shared_inbox.assignments where pair_id=p_pair and identity_key=k for update;
  if a.organization_id=p_destination then return a; end if;
  if a.organization_id is not null then raise exception 'shared_already_assigned'; end if;
  update shared_inbox.assignments set organization_id=p_destination,reason='operator',decided_by=p_user,decided_at=now()
    where pair_id=p_pair and identity_key=k returning * into a;
  return a;
end $$;

revoke all on all tables in schema shared_inbox from public, anon, authenticated;
revoke all on all functions in schema shared_inbox from public, anon, authenticated;

-- Só devolve transporte para a conversa que pertence à marca e à ficha escolhida.
-- Uma atribuição pendente, um canal estranho ou uma segunda ficha nunca enviam.
create or replace function shared_inbox.reply_transport(
  p_organization uuid, p_conversation uuid
) returns table (session_name text, session_status text) language sql stable
set search_path = '' as $$
  select physical.waha_session_name, physical.status::text
    from shared_inbox.members m
    join shared_inbox.pairs p on p.id=m.pair_id
    join shared_inbox.members owner on owner.pair_id=p.id and owner.channel_id=p.physical_channel_id
    join public.channel_sessions physical on physical.id=owner.channel_id
      and physical.organization_id=owner.organization_id
    join public.conversations c on c.organization_id=m.organization_id and c.channel_session_id=m.channel_id
    join public.contacts contact on contact.id=c.contact_id and contact.organization_id=c.organization_id
    join shared_inbox.assignments a on a.pair_id=p.id and a.organization_id=c.organization_id
      and a.identity_key=shared_inbox.phone_key(contact.phone_number)
    where c.organization_id=p_organization and c.id=p_conversation and not c.is_group
      and contact.is_merged_into is null and not contact.is_anonymized and not contact.is_blocked
      and physical.provider='waha' and physical.archived_at is null
$$;

revoke all on function shared_inbox.reply_transport(uuid, uuid) from public, anon, authenticated;

-- Guarda final para consumidores antigos, incluindo importadores. Só entra em
-- ação quando a operação cadastra explicitamente os dois canais. Uma falha
-- aborta a transação em vez de gravar uma ficha na carteira errada.
create or replace function shared_inbox.guard_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  group_id uuid;
  a shared_inbox.assignments;
  k text;
begin
  if new.is_anonymized or new.is_merged_into is not null then return new; end if;
  if tg_op='UPDATE' then
    if new.organization_id=old.organization_id and new.phone_number is not distinct from old.phone_number
       and new.is_merged_into is not distinct from old.is_merged_into then return new; end if;
  end if;
  select pair_id into group_id from shared_inbox.members where organization_id=new.organization_id;
  if not found then return new; end if;
  k := shared_inbox.phone_key(new.phone_number);
  if k is null then raise exception 'shared_triage_required' using errcode='23514'; end if;
  select * into a from shared_inbox.assignments
    where pair_id=group_id and identity_key=k for update;
  if not found or a.organization_id is distinct from new.organization_id then
    raise exception 'shared_triage_required' using errcode='23514';
  end if;
  -- O índice já existente usa a grafia armazenada. Se o legado guarda a
  -- forma curta, o novo INSERT deve encontrar essa mesma chave única.
  select coalesce((select c.phone_number from public.contacts c
    where c.organization_id=new.organization_id and c.is_merged_into is null
      and not c.is_anonymized and c.phone_number in
        (k, case when k ~ '^\+55[1-9][0-9]9[6-9][0-9]{7}$' then left(k,5)||substr(k,7) end)
    order by c.created_at,c.id limit 1),k) into new.phone_number;
  return new;
end $$;
revoke all on function shared_inbox.guard_contact() from public, anon, authenticated;
create or replace trigger shared_inbox_contact_before_create
  before insert or update of organization_id,phone_number,is_merged_into on public.contacts
  for each row execute function shared_inbox.guard_contact();

-- Uma chegada ainda sem dono precisa sobreviver à resposta HTTP sem aparecer
-- nos logs ou filas de nenhuma das duas organizações. Só os consumidores
-- internos podem ler esta reserva, inclusive quando chega apenas um LID.
create table if not exists shared_inbox.pending_events (
  id uuid primary key default gen_random_uuid(),
  pair_id uuid not null references shared_inbox.pairs(id),
  event_key text not null,
  identity_key text,
  kind text not null check (kind in ('form','waha','import')),
  source_org uuid not null,
  source_id uuid not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (pair_id,event_key),
  foreign key (pair_id,source_org) references shared_inbox.members(pair_id,organization_id)
);
revoke all on shared_inbox.pending_events from public, anon, authenticated;

create or replace function shared_inbox.prepare(
  p_org uuid, p_source uuid, p_kind text, p_event_key text,
  p_phone text, p_evidence text, p_payload jsonb
) returns table (org_id uuid, local_channel_id uuid, physical_id uuid)
language plpgsql set search_path = '' as $$
declare
  m shared_inbox.members;
  p shared_inbox.pairs;
  a shared_inbox.assignments;
begin
  select * into strict m from shared_inbox.members where organization_id=p_org;
  select * into strict p from shared_inbox.pairs where id=m.pair_id;
  if p_kind='waha' and p.physical_channel_id<>p_source then
    raise exception 'shared_secondary_session';
  end if;
  if p_kind='form' and not exists (select 1 from public.webhook_sources where id=p_source and organization_id=p_org and is_active)
    then raise exception 'shared_source_missing'; end if;
  if shared_inbox.phone_key(p_phone) is not null then
    a := shared_inbox.resolve(p.id,p_phone,p_evidence);
  end if;
  if a.organization_id is null then
    insert into shared_inbox.pending_events(pair_id,event_key,identity_key,kind,source_org,source_id,payload)
      values (p.id,p_event_key,shared_inbox.phone_key(p_phone),p_kind,p_org,p_source,p_payload)
      on conflict (pair_id,event_key) do nothing;
  end if;
  return query select a.organization_id, dest.channel_id, p.physical_channel_id
    from (select 1) anchor left join shared_inbox.members dest
      on dest.pair_id=p.id and dest.organization_id=a.organization_id;
end $$;
revoke all on function shared_inbox.prepare(uuid,uuid,text,text,text,text,jsonb) from public,anon,authenticated;

-- O histórico e o retorno do provedor podem gravar sem passar pela criação de
-- contato. Validar a conversa aqui também protege importações de fichas legadas.
create or replace function shared_inbox.guard_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  m shared_inbox.members;
begin
  select * into m from shared_inbox.members where channel_id=new.channel_session_id;
  if not found then return new; end if;
  if m.organization_id<>new.organization_id then
    raise exception 'shared_message_not_assigned' using errcode='23514';
  end if;
  if not exists (
    select 1 from public.conversations v join public.contacts c
      on c.organization_id=v.organization_id and c.id=v.contact_id
    join shared_inbox.assignments a on a.pair_id=m.pair_id and a.organization_id=c.organization_id
      and a.identity_key=shared_inbox.phone_key(c.phone_number)
    where v.id=new.conversation_id and v.organization_id=m.organization_id
      and v.channel_session_id=m.channel_id and c.id=new.contact_id
      and not c.is_anonymized and c.is_merged_into is null
  ) then raise exception 'shared_message_not_assigned' using errcode='23514'; end if;
  if new.direction='outbound' and new.external_id ~ '^true_[^_]+@[^_]+_[^_]+$' then
    new.external_id := split_part(new.external_id,'_',3);
  end if;
  return new;
end $$;
revoke all on function shared_inbox.guard_message() from public,anon,authenticated;
create or replace trigger shared_inbox_message_before_write
  before insert or update of external_id,conversation_id,contact_id,channel_session_id,organization_id
  on public.messages for each row execute function shared_inbox.guard_message();

-- A decisão e a leitura da fila exigem participação de escrita atual nas duas
-- organizações. O ator vem da sessão autenticada da aplicação.
create or replace function shared_inbox.operator_pair(p_org uuid,p_user uuid)
returns uuid language sql stable set search_path='' as $$
  select mine.pair_id from shared_inbox.members mine
    join shared_inbox.members peer on peer.pair_id=mine.pair_id
    join public.user_organizations u on u.organization_id=peer.organization_id
    where mine.organization_id=p_org and u.user_id=p_user and u.accepted_at is not null
      and u.revoked_at is null and u.role in ('agent','manager','admin')
    group by mine.pair_id having count(distinct peer.organization_id)=2
$$;
revoke all on function shared_inbox.operator_pair(uuid,uuid) from public,anon,authenticated;


create or replace function shared_inbox.choose_event(
  p_org uuid,p_user uuid,p_event uuid,p_destination uuid,p_confirmed_phone text
) returns uuid language plpgsql set search_path='' as $$
declare
  e shared_inbox.pending_events;
  phone text;
  a shared_inbox.assignments;
begin
  select * into strict e from shared_inbox.pending_events
    where id=p_event and pair_id=shared_inbox.operator_pair(p_org,p_user) for update;
  phone := coalesce(e.identity_key,shared_inbox.phone_key(p_confirmed_phone));
  if phone is null then raise exception 'shared_phone_required'; end if;
  if e.identity_key is null then
    perform shared_inbox.resolve(e.pair_id,phone,null);
    update shared_inbox.pending_events set identity_key=phone where id=e.id;
  end if;
  a := shared_inbox.choose(e.pair_id,phone,p_destination,p_user);
  return a.organization_id;
end $$;
revoke all on function shared_inbox.choose_event(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
