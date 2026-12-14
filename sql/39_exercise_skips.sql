-- =====================================================================
-- 39_exercise_skips.sql
-- Exercício que o aluno marcou como pulado no dia ("Pular hoje").
--
-- Tabela própria, e não uma linha em workout_logs: lá, existir registro
-- significa "treinou". Sequência, presença, volume, lembretes e histórico da
-- IA leem assim, e um pulo gravado ali contaria como treino feito.
--
-- Enquanto este arquivo não roda, o app só não mostra o botão de pular.
-- Rodar no SQL Editor do Supabase, DEPOIS de 30_logs_plan_id.sql.
-- Idempotente: pode rodar mais de uma vez sem quebrar.
-- =====================================================================

create table if not exists public.exercise_skips (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.profiles(id) on delete cascade,
  plan_id        uuid references public.workout_plans(id) on delete set null,
  session_date   date not null,
  weekday        text not null,
  exercise_name  text not null,
  created_at     timestamptz not null default now(),
  unique (student_id, session_date, weekday, exercise_name)
);

comment on table public.exercise_skips is
  'Exercícios que o aluno marcou como pulados no dia. Não conta como treino.';

alter table public.exercise_skips enable row level security;

-- Mesmas regras de workout_logs: aluno escreve os próprios; professor só lê.
drop policy if exists skips_select on public.exercise_skips;
create policy skips_select on public.exercise_skips
  for select to authenticated
  using ( student_id = auth.uid() or public.is_my_student(student_id) or public.is_owner() );

drop policy if exists skips_insert on public.exercise_skips;
create policy skips_insert on public.exercise_skips
  for insert to authenticated
  with check ( student_id = auth.uid() and public.i_have_access() );

drop policy if exists skips_delete on public.exercise_skips;
create policy skips_delete on public.exercise_skips
  for delete to authenticated
  using ( student_id = auth.uid() );

-- Faz a API enxergar a tabela nova na hora.
notify pgrst, 'reload schema';
