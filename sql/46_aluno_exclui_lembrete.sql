-- =====================================================================
-- 46_aluno_exclui_lembrete.sql
-- O aluno pode excluir do app dele o recado do professor (X no sino).
--
--   student_hidden_at → quando o aluno excluiu. Some só do app do aluno: o
--                       professor continua vendo o lembrete (e se foi lido).
--
-- "Lido" (student_seen_at) passa a ser marcado quando o aluno abre a mensagem,
-- não mais por um botão. Lida há mais de 10 dias, sai do app do aluno sozinha
-- (o filtro fica no index.html).
--
-- Rodar no SQL Editor do Supabase, DEPOIS de 43_lembrete_para_aluno.sql.
-- Idempotente.
-- =====================================================================

alter table public.trainer_reminders
  add column if not exists student_hidden_at timestamptz;

-- O aluno não tem update na tabela: exclui por aqui, e só o que é dele.
create or replace function public.hide_reminder(p_id uuid)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update public.trainer_reminders
     set student_hidden_at = now()
   where id = p_id and student_id = auth.uid() and to_student;
$$;

revoke all on function public.hide_reminder(uuid) from public, anon;
grant execute on function public.hide_reminder(uuid) to authenticated;

-- Abrir a mensagem de novo não troca a data da primeira leitura (é dela que
-- contam os 10 dias).
create or replace function public.mark_reminder_seen(p_id uuid)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update public.trainer_reminders
     set student_seen_at = coalesce(student_seen_at, now())
   where id = p_id and student_id = auth.uid() and to_student;
$$;
