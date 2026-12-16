-- =====================================================================
-- 45_instagram_professor.sql
-- Instagram do professor, para assinar a imagem do treino que o aluno
-- compartilha ("Treino montado por Fulano · @fulano").
--
--   profiles.instagram   → só o usuário, sem @ e sem link.
--   my_coach_instagram() → o aluno não lê a linha do professor em profiles
--                          (RLS); como em my_coach_name(), sai só este texto.
--
-- Rodar no SQL Editor do Supabase, DEPOIS de 42_protege_perfis_e_convites.sql.
-- Idempotente.
-- =====================================================================

alter table public.profiles add column if not exists instagram text;

alter table public.profiles drop constraint if exists chk_profiles_instagram;
alter table public.profiles add constraint chk_profiles_instagram
  check (instagram is null or instagram ~ '^[A-Za-z0-9._]{1,30}$');

-- Coluna nova nasce protegida (sql/42): libera a edição no próprio perfil.
-- É a função do 42 com 'instagram' na lista.
create or replace function public.protect_profile_columns()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  allowed text[];
  blocked text;
begin
  if current_user not in ('authenticated', 'anon') or public.is_owner() then
    return new;
  end if;

  -- o que qualquer um muda no próprio perfil (updated_at é do trigger)
  allowed := array['full_name', 'gym_name', 'birth_date', 'sex', 'app_theme', 'updated_at', 'instagram'];

  -- o professor, no perfil do aluno dele, também cuida do acesso
  if old.id is distinct from auth.uid()
     and old.coach_id = auth.uid()
     and old.role = 'student' then
    allowed := allowed || array['status', 'access_starts_at', 'access_expires_at', 'is_deleted'];
  end if;

  select string_agg(n.key, ', ' order by n.key) into blocked
  from jsonb_each(to_jsonb(new)) n
  where n.value is distinct from to_jsonb(old) -> n.key
    and n.key <> all (allowed);

  if blocked is not null then
    raise exception 'Sem permissão para alterar: %', blocked using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.my_coach_instagram()
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.instagram
  from public.profiles me
  join public.profiles c on c.id = me.coach_id
  where me.id = auth.uid();
$$;

revoke all on function public.my_coach_instagram() from public, anon;
grant execute on function public.my_coach_instagram() to authenticated;

notify pgrst, 'reload schema';
