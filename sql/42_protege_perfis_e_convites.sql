-- =====================================================================
-- 42_protege_perfis_e_convites.sql
-- Fecha dois caminhos de escalada de privilégio pela API:
--
--   1. profiles_update deixa cada um editar o próprio perfil, mas RLS só
--      escolhe LINHAS, não colunas: um aluno podia trocar o próprio role
--      para 'owner', o vencimento, o professor ou o limite de alunos.
--   2. invites_update só conferia o coach_id: um professor podia trocar o
--      role do convite para 'trainer' e criar professores sem o owner.
--
-- A regra de perfis é uma lista do que PODE mudar. Coluna nova nasce
-- protegida: se a tela precisar editá-la, acrescente na lista abaixo.
--
-- Rodar no SQL Editor do Supabase. Idempotente.
-- =====================================================================

-- SECURITY INVOKER de propósito: current_user diz quem está gravando. Pela API
-- é 'authenticated'/'anon'; SQL Editor, service_role e funções SECURITY DEFINER
-- (handle_new_user) têm outro papel e passam direto.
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
  allowed := array['full_name', 'gym_name', 'birth_date', 'sex', 'app_theme', 'updated_at'];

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

drop trigger if exists trg_profiles_protect on public.profiles;
create trigger trg_profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- Convite: professor só mantém convite de aluno dele (mesma regra do insert).
drop policy if exists invites_update on public.invites;
create policy invites_update on public.invites
  for update to authenticated
  using ( public.is_owner() or coach_id = auth.uid() )
  with check (
    public.is_owner()
    or (public.my_role() = 'trainer' and role = 'student' and coach_id = auth.uid())
  );

notify pgrst, 'reload schema';
