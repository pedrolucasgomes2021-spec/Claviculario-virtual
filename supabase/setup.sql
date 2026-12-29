-- ============================================================================
-- Claviculário Virtual — setup completo do Supabase (Postgres)
-- Rode este arquivo inteiro UMA vez no SQL Editor do seu projeto Supabase.
-- Ele é idempotente: rodar de novo não apaga dados nem duplica tabelas.
--
-- Modelo de segurança:
--   * Visitante (anon, sem login): vê os quadros e usa SOMENTE as funções
--     RPC checkout_blue_key / request_red_key / return_key, que validam as
--     regras no servidor. Não escreve direto em nenhuma tabela.
--   * Gerenciador (authenticated, Supabase Auth): cadastra/edita/remove
--     chaves e locais, vê solicitações e histórico, aprova/recusa via RPC.
--   * A anon key é pública por desenho; quem protege é o RLS abaixo.
--     NUNCA exponha a service_role key no site.
-- ============================================================================

-- ---------------------------------------------------------------- tabelas
create table if not exists public.locations (
  id         bigint generated always as identity primary key,
  board      text not null check (board in ('portaria', 'fm')),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
create unique index if not exists locations_board_name_uidx
  on public.locations (board, lower(btrim(name)));

create table if not exists public.keys (
  id             bigint generated always as identity primary key,
  board          text not null check (board in ('portaria', 'fm')),
  number         integer not null check (number between 1 and 9999),
  name           text not null check (char_length(btrim(name)) between 1 and 120),
  location_id    bigint references public.locations (id) on delete set null,
  category       text not null default 'azul' check (category in ('azul', 'vermelha')),
  status         text not null default 'available' check (status in ('available', 'out')),
  current_holder text,
  checked_out_at timestamptz,
  created_at     timestamptz not null default now(),
  unique (board, number)
);

create table if not exists public.movements (
  id          bigint generated always as identity primary key,
  key_id      bigint references public.keys (id) on delete set null,
  board       text not null,
  key_number  integer not null,
  key_name    text not null,
  category    text not null,
  type        text not null check (type in ('checkout', 'return')),
  person      text not null,
  released_by text, -- preenchido quando chave vermelha é liberada pelo gerenciador
  created_at  timestamptz not null default now()
);
create index if not exists movements_created_idx on public.movements (created_at desc);
create index if not exists movements_board_idx on public.movements (board, created_at desc);

create table if not exists public.checkout_requests (
  id         bigint generated always as identity primary key,
  key_id     bigint not null references public.keys (id) on delete cascade,
  person     text not null check (char_length(btrim(person)) between 2 and 80),
  status     text not null default 'pending'
             check (status in ('pending', 'approved', 'refused')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists checkout_requests_status_idx
  on public.checkout_requests (status, created_at);
-- Uma solicitação pendente por pessoa/chave (evita duplicar tocando de novo).
create unique index if not exists checkout_requests_one_pending_uidx
  on public.checkout_requests (key_id, lower(btrim(person)))
  where status = 'pending';

-- ------------------------------------------------------------------- RLS
alter table public.locations         enable row level security;
alter table public.keys              enable row level security;
alter table public.movements         enable row level security;
alter table public.checkout_requests enable row level security;

-- Leitura pública dos quadros (a grade precisa aparecer sem login).
drop policy if exists "quadros visiveis" on public.keys;
create policy "quadros visiveis" on public.keys
  for select to anon, authenticated using (true);

drop policy if exists "locais visiveis" on public.locations;
create policy "locais visiveis" on public.locations
  for select to anon, authenticated using (true);

-- Gerenciador logado: CRUD de chaves e locais.
drop policy if exists "gerenciador gerencia chaves" on public.keys;
create policy "gerenciador gerencia chaves" on public.keys
  for all to authenticated using (true) with check (true);

drop policy if exists "gerenciador gerencia locais" on public.locations;
create policy "gerenciador gerencia locais" on public.locations
  for all to authenticated using (true) with check (true);

-- Histórico e solicitações: só o gerenciador lê.
drop policy if exists "gerenciador ve historico" on public.movements;
create policy "gerenciador ve historico" on public.movements
  for select to authenticated using (true);

drop policy if exists "gerenciador ve solicitacoes" on public.checkout_requests;
create policy "gerenciador ve solicitacoes" on public.checkout_requests
  for select to authenticated using (true);

-- Sem políticas de insert/update/delete para anon: toda escrita do visitante
-- passa pelas funções RPC security definer abaixo.

-- ------------------------------------------------------- funções públicas
-- Estado público dos quadros, com a contagem de solicitações pendentes por
-- chave (para mostrar "aguardando liberação" sem expor quem solicitou).
create or replace function public.public_state()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'keys', coalesce((
      select jsonb_agg(row_to_json(k) order by k.board, k.number)
      from (
        select keys.id, keys.board, keys.number, keys.name, keys.location_id,
               locations.name as location_name, keys.category, keys.status,
               keys.current_holder, keys.checked_out_at,
               (select count(*) from public.checkout_requests r
                 where r.key_id = keys.id and r.status = 'pending') as pending_count
        from public.keys
        left join public.locations on locations.id = keys.location_id
      ) k
    ), '[]'::jsonb),
    'locations', coalesce((
      select jsonb_agg(row_to_json(l) order by l.board, l.name)
      from (select id, board, name from public.locations) l
    ), '[]'::jsonb)
  );
$$;

-- Retirada direta: SOMENTE chave azul disponível. Transição atômica:
-- o UPDATE só acerta se a chave continuar azul e disponível naquele instante.
create or replace function public.checkout_blue_key(p_key_id bigint, p_person text)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person text := btrim(regexp_replace(coalesce(p_person, ''), '\s+', ' ', 'g'));
  v_key public.keys%rowtype;
  v_now timestamptz := now();
begin
  if char_length(v_person) < 2 or char_length(v_person) > 80 then
    raise exception 'Informe um nome válido (2 a 80 caracteres).';
  end if;

  update public.keys
     set status = 'out', current_holder = v_person, checked_out_at = v_now
   where id = p_key_id and category = 'azul' and status = 'available'
  returning * into v_key;

  if not found then
    if exists (select 1 from public.keys where id = p_key_id and category = 'vermelha') then
      raise exception 'Chave restrita: a retirada precisa de liberação do gerenciador.';
    elsif exists (select 1 from public.keys where id = p_key_id) then
      raise exception 'Esta chave já está retirada.';
    else
      raise exception 'Chave não encontrada.';
    end if;
  end if;

  insert into public.movements (key_id, board, key_number, key_name, category, type, person, created_at)
  values (v_key.id, v_key.board, v_key.number, v_key.name, v_key.category, 'checkout', v_person, v_now);

  return v_now;
end;
$$;

-- Solicitação de chave vermelha: cria pedido pendente, NÃO retira a chave.
create or replace function public.request_red_key(p_key_id bigint, p_person text)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person text := btrim(regexp_replace(coalesce(p_person, ''), '\s+', ' ', 'g'));
  v_key public.keys%rowtype;
  v_id bigint;
begin
  if char_length(v_person) < 2 or char_length(v_person) > 80 then
    raise exception 'Informe um nome válido (2 a 80 caracteres).';
  end if;

  select * into v_key from public.keys where id = p_key_id;
  if not found then
    raise exception 'Chave não encontrada.';
  end if;
  if v_key.category <> 'vermelha' then
    raise exception 'Chave normal: retire direto, sem solicitação.';
  end if;
  if v_key.status <> 'available' then
    raise exception 'Esta chave já está retirada.';
  end if;

  insert into public.checkout_requests (key_id, person)
  values (p_key_id, v_person)
  on conflict (key_id, lower(btrim(person))) where status = 'pending'
  do nothing
  returning id into v_id;

  if v_id is null then
    raise exception 'Você já tem uma solicitação pendente para esta chave. Aguarde a liberação do gerenciador.';
  end if;

  return v_id;
end;
$$;

-- Devolução: simples para qualquer chave retirada.
create or replace function public.return_key(p_key_id bigint, p_person text)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person text := btrim(regexp_replace(coalesce(p_person, ''), '\s+', ' ', 'g'));
  v_key public.keys%rowtype;
  v_now timestamptz := now();
begin
  if char_length(v_person) < 2 or char_length(v_person) > 80 then
    raise exception 'Informe um nome válido (2 a 80 caracteres).';
  end if;

  update public.keys
     set status = 'available', current_holder = null, checked_out_at = null
   where id = p_key_id and status = 'out'
  returning * into v_key;

  if not found then
    if exists (select 1 from public.keys where id = p_key_id) then
      raise exception 'Esta chave não está retirada.';
    else
      raise exception 'Chave não encontrada.';
    end if;
  end if;

  insert into public.movements (key_id, board, key_number, key_name, category, type, person, created_at)
  values (v_key.id, v_key.board, v_key.number, v_key.name, v_key.category, 'return', v_person, v_now);

  return v_now;
end;
$$;

-- ------------------------------------------- funções do gerenciador (auth)
-- Aprovação: só usuário logado (Supabase Auth). Registra a retirada com
-- quem pegou + liberação do gerenciador, e recusa as outras pendências
-- da mesma chave. Tudo numa transação só (a função é atômica).
create or replace function public.approve_request(p_request_id bigint)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.checkout_requests%rowtype;
  v_key public.keys%rowtype;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Apenas o gerenciador logado pode liberar chaves restritas.';
  end if;

  select * into v_req from public.checkout_requests
   where id = p_request_id for update;
  if not found then
    raise exception 'Solicitação não encontrada.';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Esta solicitação já foi decidida.';
  end if;

  update public.keys
     set status = 'out', current_holder = v_req.person, checked_out_at = v_now
   where id = v_req.key_id and status = 'available'
  returning * into v_key;

  if not found then
    raise exception 'A chave não está mais disponível.';
  end if;

  update public.checkout_requests
     set status = 'approved', decided_at = v_now
   where id = v_req.id;

  update public.checkout_requests
     set status = 'refused', decided_at = v_now
   where key_id = v_req.key_id and status = 'pending' and id <> v_req.id;

  insert into public.movements
    (key_id, board, key_number, key_name, category, type, person, released_by, created_at)
  values
    (v_key.id, v_key.board, v_key.number, v_key.name, v_key.category,
     'checkout', v_req.person, 'Gerenciador de facilities', v_now);

  return v_now;
end;
$$;

create or replace function public.refuse_request(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Apenas o gerenciador logado pode recusar solicitações.';
  end if;

  update public.checkout_requests
     set status = 'refused', decided_at = now()
   where id = p_request_id and status = 'pending';

  if not found then
    raise exception 'Solicitação não encontrada ou já decidida.';
  end if;
end;
$$;

-- ------------------------------------------------------------- permissões
revoke all on function public.public_state() from public;
revoke all on function public.checkout_blue_key(bigint, text) from public;
revoke all on function public.request_red_key(bigint, text) from public;
revoke all on function public.return_key(bigint, text) from public;
revoke all on function public.approve_request(bigint) from public;
revoke all on function public.refuse_request(bigint) from public;

grant execute on function public.public_state() to anon, authenticated;
grant execute on function public.checkout_blue_key(bigint, text) to anon, authenticated;
grant execute on function public.request_red_key(bigint, text) to anon, authenticated;
grant execute on function public.return_key(bigint, text) to anon, authenticated;
grant execute on function public.approve_request(bigint) to authenticated;
grant execute on function public.refuse_request(bigint) to authenticated;

-- Realtime (opcional): o site escuta mudanças e atualiza a grade sozinho.
-- Se a publicação não existir neste projeto, esta parte é ignorada.
do $$
begin
  alter publication supabase_realtime add table public.keys;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.checkout_requests;
exception when others then null;
end $$;

-- ------------------------------------------------------------------- grants
-- Privilégios de tabela (o RLS acima continua decidindo quem vê/escreve o quê;
-- sem estes grants o PostgREST recusa até a leitura pública e o CRUD do
-- gerenciador logado).
grant select on public.keys, public.locations to anon, authenticated;
grant insert, update, delete on public.keys, public.locations to authenticated;
grant select on public.movements, public.checkout_requests to authenticated;
grant usage, select on all sequences in schema public to authenticated;
