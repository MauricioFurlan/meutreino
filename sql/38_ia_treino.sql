-- =====================================================================
-- 38_ia_treino.sql
-- IA no app (Edge Function ia-treino, modelo Claude Opus 5.5):
--   1. Análise do físico pelas fotos da avaliação — fica salva na própria
--      avaliação e aparece na anamnese, logo depois das fotos, para o aluno
--      e para o professor.
--   2. Geração de rascunho de treino a partir do histórico + análise.
--   3. Cache das respostas e registro de uso (cota mensal por professor).
-- Idempotente: pode rodar mais de uma vez sem quebrar.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Análise do físico na avaliação
-- ai_analise: JSON devolvido pela IA ({resumo, regioes:[...], postura, ...}).
-- ai_analise_hash: hash das fotos + dados usados. Se as fotos não mudaram, a
--   Edge Function devolve a análise salva sem chamar a IA de novo (cache).
-- Só a Edge Function (service role) escreve nessas colunas; aluno e professor
-- leem pelas políticas que já existem em assessments.
-- ---------------------------------------------------------------------
alter table public.assessments
  add column if not exists ai_analise      jsonb,
  add column if not exists ai_analise_hash text,
  add column if not exists ai_analise_at   timestamptz;

comment on column public.assessments.ai_analise is 'Análise do físico feita pela IA a partir das fotos desta avaliação (visível ao aluno).';
comment on column public.assessments.ai_analise_hash is 'Hash das fotos/dados usados na análise — evita chamar a IA de novo se nada mudou.';

-- O professor edita a avaliação pelo client (update em assessments). Impede
-- que alguém pelo client grave uma análise "falsa": só service role mexe.
create or replace function public.protect_ai_analise()
returns trigger
language plpgsql
as $$
begin
  -- service role (Edge Function) e o SQL Editor (postgres) passam.
  if coalesce(auth.role(), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    new.ai_analise      := old.ai_analise;
    new.ai_analise_hash := old.ai_analise_hash;
    new.ai_analise_at   := old.ai_analise_at;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_ai_analise on public.assessments;
create trigger trg_protect_ai_analise
  before update on public.assessments
  for each row execute function public.protect_ai_analise();

-- ---------------------------------------------------------------------
-- 2. Cache de respostas da IA (treinos gerados)
-- cache_key = sha256 de tudo que entrou no pedido (histórico resumido,
-- análise, opções do professor, versão do prompt). Mesmo pedido = mesma
-- resposta, sem gastar tokens. RLS ligado e SEM políticas: só service role.
-- ---------------------------------------------------------------------
create table if not exists public.ai_cache (
  cache_key   text primary key,
  kind        text not null,
  coach_id    uuid references public.profiles(id) on delete cascade,
  student_id  uuid references public.profiles(id) on delete cascade,
  result      jsonb not null,
  created_at  timestamptz not null default now()
);

alter table public.ai_cache enable row level security;

create index if not exists idx_ai_cache_created on public.ai_cache (created_at);

-- ---------------------------------------------------------------------
-- 3. Registro de uso (custo e cota mensal por professor)
-- Uma linha por chamada real à IA (cache não conta).
-- ---------------------------------------------------------------------
create table if not exists public.ai_usage (
  id                 uuid primary key default gen_random_uuid(),
  coach_id           uuid references public.profiles(id) on delete set null,
  student_id         uuid references public.profiles(id) on delete set null,
  kind               text not null,            -- 'analise_fotos' | 'gerar_treino'
  model              text,
  input_tokens       int,
  output_tokens      int,
  cache_read_tokens  int,
  cache_write_tokens int,
  created_at         timestamptz not null default now()
);

alter table public.ai_usage enable row level security;

create index if not exists idx_ai_usage_coach_month on public.ai_usage (coach_id, created_at desc);

-- Owner acompanha o consumo; professor não precisa ver.
drop policy if exists ai_usage_owner_select on public.ai_usage;
create policy ai_usage_owner_select on public.ai_usage
  for select to authenticated
  using ( public.is_owner() );
