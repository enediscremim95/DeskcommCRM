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
  update shared_inbox.assignments set organization_id=destination, reason=a.reason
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
  update shared_inbox.assignments set organization_id=p_destination,reason='operator',decided_by=p_user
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
