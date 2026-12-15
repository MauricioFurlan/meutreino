-- =====================================================================
-- 41_motivo_pulo.sql
-- Motivo de o exercício ter sido pulado ("Sem tempo hoje", "Dor na região"...).
-- Texto, e não código: as opções da tela podem mudar sem migrar nada, e
-- "Outro motivo" é escrito pelo aluno. Vazio = preferiu não informar.
--
-- Rodar no SQL Editor do Supabase, DEPOIS de 39_exercise_skips.sql.
-- Idempotente: pode rodar mais de uma vez sem quebrar.
-- =====================================================================

alter table public.exercise_skips add column if not exists reason text;

alter table public.exercise_skips drop constraint if exists exercise_skips_reason_check;
alter table public.exercise_skips add constraint exercise_skips_reason_check
  check (reason is null or char_length(btrim(reason)) between 1 and 140);

comment on column public.exercise_skips.reason is
  'Motivo informado ao pular. Null quando não informado.';

notify pgrst, 'reload schema';
