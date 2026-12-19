-- Underground Map: atualização 2. Cola tudo no SQL Editor do Supabase e carrega em Run (pode correr-se várias vezes).

-- 1) O administrador pode apagar sugestões do histórico
drop policy if exists "admin apaga sugestoes" on public.submissions;
create policy "admin apaga sugestoes" on public.submissions for delete using (public.is_admin());
grant delete on public.submissions to authenticated;

-- 2) Aceitar sugestões com vários tipos e géneros novos (não guarda os campos auxiliares)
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
revoke all on function public.review_submission(uuid, text, text) from public, anon;
grant execute on function public.review_submission(uuid, text, text) to authenticated;
