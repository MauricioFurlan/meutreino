-- =====================================================================
-- 47_professor_ve_notificacao_ativa.sql
-- O professor fica sabendo quais alunos dele ativaram as notificações (têm
-- algum aparelho em push_subscriptions), para saber se o recado chega no
-- celular ou só quando o aluno abrir o app.
--
-- push_subscriptions só é legível pelo dono (RLS): aqui sai apenas o id do
-- aluno, nunca o endereço do aparelho.
--
-- Rodar no SQL Editor do Supabase, DEPOIS de 36_push_notifications.sql.
-- Idempotente.
-- =====================================================================

create or replace function public.my_students_with_push()
returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select distinct ps.user_id
    from public.push_subscriptions ps
    join public.profiles p on p.id = ps.user_id
   where p.coach_id = auth.uid();
$$;

revoke all on function public.my_students_with_push() from public, anon;
grant execute on function public.my_students_with_push() to authenticated;
