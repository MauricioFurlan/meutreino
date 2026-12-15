-- =====================================================================
-- 40_treino_professor_e_espelhado.sql
-- Duas permissões novas para o professor:
--
--   1. Montar e fazer o PRÓPRIO treino. Ele usa o próprio perfil como dono dos
--      registros (student_id = id dele). Continua com role 'trainer', então não
--      aparece como aluno nem ocupa vaga no limite de alunos.
--   2. Preencher o treino de um aluno dele (séries, pulos e cronômetro),
--      quando treinam juntos. Antes o professor só lia.
--
-- Enquanto este arquivo não roda, as telas abrem mas não conseguem gravar.
-- Rodar no SQL Editor do Supabase, DEPOIS de 39_exercise_skips.sql.
-- Idempotente: pode rodar mais de uma vez sem quebrar.
-- =====================================================================

-- "Meu aluno" passa a incluir o próprio professor. É a regra usada por
-- workout_plans, assessments, fotos e pela função ia-treino.
create or replace function public.is_my_student(p_student uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
    where id = p_student
      and (coach_id = auth.uid() or (id = auth.uid() and role = 'trainer'))
  );
$$;

-- Séries
drop policy if exists logs_insert on public.workout_logs;
create policy logs_insert on public.workout_logs
  for insert to authenticated
  with check ( (student_id = auth.uid() or public.is_my_student(student_id)) and public.i_have_access() );

drop policy if exists logs_update on public.workout_logs;
create policy logs_update on public.workout_logs
  for update to authenticated
  using ( student_id = auth.uid() or public.is_my_student(student_id) )
  with check ( (student_id = auth.uid() or public.is_my_student(student_id)) and public.i_have_access() );

drop policy if exists logs_delete on public.workout_logs;
create policy logs_delete on public.workout_logs
  for delete to authenticated
  using ( student_id = auth.uid() or (public.is_my_student(student_id) and public.i_have_access()) );

-- Exercícios pulados
drop policy if exists skips_insert on public.exercise_skips;
create policy skips_insert on public.exercise_skips
  for insert to authenticated
  with check ( (student_id = auth.uid() or public.is_my_student(student_id)) and public.i_have_access() );

drop policy if exists skips_delete on public.exercise_skips;
create policy skips_delete on public.exercise_skips
  for delete to authenticated
  using ( student_id = auth.uid() or (public.is_my_student(student_id) and public.i_have_access()) );

-- Cronômetro do treino. A leitura (trainer_read_sessions) e o acesso do aluno
-- (students_own_sessions) continuam como estão; esta só acrescenta.
drop policy if exists trainer_write_sessions on public.workout_sessions;
create policy trainer_write_sessions on public.workout_sessions
  for all to authenticated
  using ( public.is_my_student(student_id) and public.i_have_access() )
  with check ( public.is_my_student(student_id) and public.i_have_access() );
