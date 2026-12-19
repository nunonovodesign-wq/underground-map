-- Underground Map: base de dados (Supabase). Cola tudo no SQL Editor e carrega em Run.

-- 1) Perfis (nome e se é administrador)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

drop policy if exists "ver o proprio perfil" on public.profiles;
create policy "ver o proprio perfil" on public.profiles for select using (auth.uid() = id or public.is_admin());
-- Não há política de update/insert: ninguém consegue tornar-se administrador pela app.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name) values (new.id, left(coalesce(new.raw_user_meta_data->>'name', ''), 60));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- 2) Definições do site (aspeto, textos, filtros): todos leem, só o admin escreve
create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
drop policy if exists "ler definicoes" on public.settings;
create policy "ler definicoes" on public.settings for select using (true);
drop policy if exists "admin escreve definicoes" on public.settings;
create policy "admin escreve definicoes" on public.settings for all using (public.is_admin()) with check (public.is_admin());

-- 3) Sugestões
create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  kind text not null check (kind in ('new', 'edit')),
  venue_id text,
  data jsonb not null check (octet_length(data::text) < 6000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.submissions enable row level security;
drop policy if exists "ver sugestoes" on public.submissions;
create policy "ver sugestoes" on public.submissions for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists "admin apaga sugestoes" on public.submissions;
create policy "admin apaga sugestoes" on public.submissions for delete using (public.is_admin());

create or replace function public.pending_count() returns int
language sql security definer set search_path = public stable as $$
  select count(*)::int from public.submissions where user_id = auth.uid() and status = 'pending'
$$;
drop policy if exists "criar sugestao" on public.submissions;
create policy "criar sugestao" on public.submissions for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and email = (auth.jwt() ->> 'email') and public.pending_count() < 10);

-- 4) Espaços acrescentados e correções aprovadas (todos leem, só o admin altera)
create table if not exists public.community_venues (
  id text primary key,
  data jsonb not null,
  lat double precision not null,
  lon double precision not null,
  created_at timestamptz not null default now()
);
create table if not exists public.venue_overrides (
  venue_id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.community_venues enable row level security;
alter table public.venue_overrides enable row level security;
drop policy if exists "ler comunidade" on public.community_venues;
create policy "ler comunidade" on public.community_venues for select using (true);
drop policy if exists "admin comunidade" on public.community_venues;
create policy "admin comunidade" on public.community_venues for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "ler correcoes" on public.venue_overrides;
create policy "ler correcoes" on public.venue_overrides for select using (true);
drop policy if exists "admin correcoes" on public.venue_overrides;
create policy "admin correcoes" on public.venue_overrides for all using (public.is_admin()) with check (public.is_admin());

-- 5) Aceitar ou recusar (só o admin)
create or replace function public.review_submission(p_id uuid, p_decision text, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare s public.submissions;
begin
  if not public.is_admin() then raise exception 'Sem permissão'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Decisão inválida'; end if;
  select * into s from public.submissions where id = p_id for update;
  if not found then raise exception 'Sugestão não encontrada'; end if;
  if s.status <> 'pending' then raise exception 'Esta sugestão já foi revista'; end if;
  if p_decision = 'approved' then
    if s.kind = 'new' then
      insert into public.community_venues (id, data, lat, lon)
      values ('s' || substr(replace(s.id::text, '-', ''), 1, 12), s.data - 'lat' - 'lon' - 'note' - 'newGenres' - 'newKinds' - 'venueName', (s.data ->> 'lat')::float8, (s.data ->> 'lon')::float8);
    else
      insert into public.venue_overrides (venue_id, data) values (s.venue_id, s.data - 'note' - 'newGenres' - 'newKinds' - 'venueName')
      on conflict (venue_id) do update set data = public.venue_overrides.data || excluded.data, updated_at = now();
    end if;
  end if;
  update public.submissions set status = p_decision, admin_note = nullif(p_note, ''), reviewed_at = now() where id = p_id;
  return json_build_object('ok', true);
end $$;
revoke all on function public.review_submission(uuid, text, text) from public, anon;
grant execute on function public.review_submission(uuid, text, text) to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.pending_count() to authenticated;

-- 6) Permissões das tabelas (o Supabase novo já não as dá por omissão). As regras RLS acima continuam a mandar.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

-- 7) Torna-te administrador (troca pelo teu email DEPOIS de te registares no site):
-- update public.profiles set is_admin = true where id = (select id from auth.users where email = 'o-teu-email@exemplo.com');
