-- =====================================================================
-- 43_lembrete_para_aluno.sql
-- O lembrete do professor pode ir para o app do ALUNO ("Envie suas fotos
-- atualizadas", "Dia 15 temos retorno").
--
--   to_student        → false: só o professor vê (como sempre foi).
--                       true: aparece também no app do aluno até alert_date.
--   student_seen_at   → quando o aluno tocou em "Ok, entendi".
--   student_pushed_on → último dia em que a notificação foi enviada (na criação
--                       e de novo no dia do lembrete). Quem grava é a send-push.
--
-- Também fecha duas brechas: o aluno podia ler pela API os lembretes que o
-- professor escreveu só para si, e um professor podia gravar lembrete para
-- aluno que não é dele (antes inofensivo, agora chegaria no celular do aluno).
--
-- Rodar no SQL Editor do Supabase, DEPOIS de 40_treino_professor_e_espelhado.sql.
-- Idempotente: pode rodar mais de uma vez sem quebrar.
-- =====================================================================

alter table public.trainer_reminders
  add column if not exists to_student boolean not null default false,
  add column if not exists student_seen_at timestamptz,
  add column if not exists student_pushed_on date;

-- Aluno lê só o que foi escrito para ele.
drop policy if exists "student_read_own_reminders" on public.trainer_reminders;
create policy "student_read_own_reminders"
  on public.trainer_reminders for select
  using (student_id = auth.uid() and to_student);

drop policy if exists "trainer_insert_reminder" on public.trainer_reminders;
create policy "trainer_insert_reminder"
  on public.trainer_reminders for insert
  with check (
    coach_id = auth.uid() and public.i_have_access()
    and (student_id is null or public.is_my_student(student_id))
    and (invite_id is null or public.is_my_invite(invite_id))
  );

drop policy if exists "trainer_update_reminder" on public.trainer_reminders;
create policy "trainer_update_reminder"
  on public.trainer_reminders for update
  using (coach_id = auth.uid())
  with check (
    coach_id = auth.uid() and public.i_have_access()
    and (student_id is null or public.is_my_student(student_id))
    and (invite_id is null or public.is_my_invite(invite_id))
  );

-- O aluno não tem update na tabela (poderia reescrever o recado): marca como
-- visto por aqui, e só o que é dele.
create or replace function public.mark_reminder_seen(p_id uuid)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update public.trainer_reminders
     set student_seen_at = now()
   where id = p_id and student_id = auth.uid() and to_student;
$$;

revoke all on function public.mark_reminder_seen(uuid) from public, anon;
grant execute on function public.mark_reminder_seen(uuid) to authenticated;
