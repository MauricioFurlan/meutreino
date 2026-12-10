// Edge Function ia-treino — IA (Claude Opus 5.5) para o professor.
//
// Ações (POST JSON, com o JWT do usuário logado):
//   { action: 'analisar_fotos', assessment_id, check? }
//       Analisa as fotos da avaliação e salva em assessments.ai_analise.
//       Aparece na anamnese, logo depois das fotos (aluno e professor veem).
//       Se as fotos e os dados não mudaram, devolve a análise salva (cache):
//       refazer só é possível quando algo mudou.
//       check=true: não chama a IA, só responde { mudou } (o front usa para
//       mostrar ou esconder o botão "Refazer análise").
//   { action: 'gerar_treino', student_id | invite_id, opcoes:{...}, force? }
//       Monta um rascunho de treino com o histórico, a última avaliação e a
//       análise das fotos. Devolve { treino } para o front salvar como
//       rascunho inativo e abrir no editor. Mesmo pedido = cache (ai_cache).
//       Se a avaliação mais recente tem fotos sem análise, devolve
//       { precisa_analise: assessment_id } e o front chama analisar_fotos antes.
//
// Secrets: ANTHROPIC_API_KEY (SUPABASE_URL, SUPABASE_ANON_KEY e
// SUPABASE_SERVICE_ROLE_KEY já vêm do Supabase).
import Anthropic from 'npm:@anthropic-ai/sdk@1.9.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});
const anthropic = new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') });

const MODEL = 'claude-opus-5-5';
// Mudou o texto de um prompt ou o formato da resposta? Suba a versão: isso
// invalida o cache das respostas antigas.
const PROMPT_VERSION = 'v1';
// Chamadas reais à IA por professor por mês (cache não conta). Owner não tem limite.
const MONTHLY_LIMIT = 60;
const HISTORY_DAYS = 84; // 12 semanas de histórico
const PHOTO_BUCKET = 'assessment-photos';
const PHOTO_ORDER = ['frente', 'costas', 'lateral_esq', 'lateral_dir', 'livre_1', 'livre_2'];
const PHOTO_LABEL: Record<string, string> = {
  frente: 'Frente', costas: 'Costas', lateral_esq: 'Lateral esquerda',
  lateral_dir: 'Lateral direita', livre_1: 'Livre 1', livre_2: 'Livre 2',
};
const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const SET_TYPES = ['ativação', 'aquec', 'feeder', 'hard', 'série', 'cardio'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ---------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------
async function sha256(data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64(bytes: Uint8Array) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

function ageFrom(birth?: string | null) {
  if (!birth) return null;
  const b = new Date(birth + 'T00:00:00');
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  if (now < new Date(now.getFullYear(), b.getMonth(), b.getDate())) age--;
  return age;
}

function sexLabel(sex?: string | null) {
  return sex === 'M' ? 'masculino' : sex === 'F' ? 'feminino' : null;
}

// Tira campos vazios para o pedido ficar menor (menos tokens).
function compact(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(compact).filter((v) => v !== undefined);
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const c = compact(v);
      if (c === undefined || c === null || c === '') continue;
      if (typeof c === 'object' && Object.keys(c as object).length === 0) continue;
      out[k] = c;
    }
    return out;
  }
  return obj;
}

// ---------------------------------------------------------------------
// Autorização: as regras de RLS já existem no banco (is_my_student,
// can_access_assessment...). Chamamos essas funções COMO o usuário, com o
// JWT dele, em vez de reescrever as regras aqui.
// ---------------------------------------------------------------------
type Caller = { id: string; isOwner: boolean; db: SupabaseClient };

async function getCaller(req: Request): Promise<Caller> {
  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) throw new HttpError(401, 'Não autenticado.');
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: isOwner } = await db.rpc('is_owner');
  if (!isOwner) {
    const { data: ok } = await db.rpc('i_have_access');
    if (!ok) throw new HttpError(403, 'Seu acesso de professor está inativo.');
  }
  return { id: user.id, isOwner: !!isOwner, db };
}

async function checkQuota(caller: Caller) {
  if (caller.isOwner) return;
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const { count } = await sb.from('ai_usage').select('id', { count: 'exact', head: true })
    .eq('coach_id', caller.id).gte('created_at', start.toISOString());
  if ((count ?? 0) >= MONTHLY_LIMIT) {
    throw new HttpError(429, `Limite de ${MONTHLY_LIMIT} usos da IA neste mês atingido.`);
  }
}

// ---------------------------------------------------------------------
// Chamada ao Claude com resposta em JSON (structured outputs)
// ---------------------------------------------------------------------
type CallOpts = {
  kind: 'analise_fotos' | 'gerar_treino';
  caller: Caller;
  studentId: string | null;
  system: Anthropic.Beta.BetaTextBlockParam[];
  content: Anthropic.Beta.BetaContentBlockParam[];
  schema: Record<string, unknown>;
};

async function callClaude(o: CallOpts) {
  const resp = await anthropic.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    // Se o filtro de segurança recusar (raro, mas fotos de corpo podem
    // disparar), a API refaz o pedido num modelo reserva sozinha.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: o.schema } },
    system: o.system,
    messages: [{ role: 'user', content: o.content }],
  });

  const u = resp.usage;
  await sb.from('ai_usage').insert({
    coach_id: o.caller.id,
    student_id: o.studentId,
    kind: o.kind,
    model: resp.model,
    input_tokens: u.input_tokens,
    output_tokens: u.output_tokens,
    cache_read_tokens: u.cache_read_input_tokens ?? 0,
    cache_write_tokens: u.cache_creation_input_tokens ?? 0,
  });

  if (resp.stop_reason === 'refusal') {
    throw new HttpError(422, 'A IA não conseguiu processar este pedido. Tente com outras fotos ou outras informações.');
  }
  if (resp.stop_reason === 'max_tokens') {
    throw new HttpError(502, 'A resposta da IA ficou grande demais. Tente de novo.');
  }
  const text = resp.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new HttpError(502, 'A IA não devolveu resposta.');
  try {
    return JSON.parse(text.text);
  } catch {
    throw new HttpError(502, 'Resposta da IA em formato inválido. Tente de novo.');
  }
}

// ---------------------------------------------------------------------
// 1. Análise do físico pelas fotos
// ---------------------------------------------------------------------
const ANALISE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['resumo', 'regioes', 'postura', 'composicao', 'prioridades', 'evolucao', 'limitacoes'],
  properties: {
    resumo: { type: 'string', description: 'Visão geral em 2 a 3 frases, falando direto com o aluno.' },
    regioes: {
      type: 'array',
      description: 'O que foi avaliado, região por região.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['regiao', 'status', 'avaliacao'],
        properties: {
          regiao: { type: 'string', description: 'Ex.: Ombros, Peitoral, Costas, Braços, Abdômen/Core, Glúteos, Quadríceps, Posterior de coxa, Panturrilhas.' },
          status: { type: 'string', enum: ['ponto_forte', 'equilibrado', 'desenvolver'] },
          avaliacao: { type: 'string', description: '1 a 2 frases sobre como esta região está.' },
        },
      },
    },
    postura: { type: 'string', description: 'Observações de postura e simetria visíveis nas fotos.' },
    composicao: { type: 'string', description: 'Impressão visual de composição corporal, sem inventar números.' },
    prioridades: { type: 'array', items: { type: 'string' }, description: '3 a 5 focos de treino, em ordem de importância.' },
    evolucao: { type: 'string', description: 'Comparação com a análise anterior. String vazia se não houver análise anterior.' },
    limitacoes: { type: 'string', description: 'O que não deu para avaliar pelas fotos (ângulo, luz, roupa, pose faltando).' },
  },
};

const ANALISE_SYSTEM = `Você é um assistente de personal trainer experiente. Recebe as fotos de progresso de um aluno (poses de frente, costas e laterais), os dados da avaliação física e, quando houver, a análise anterior.

Sua tarefa é avaliar visualmente o físico para orientar o treino. O texto será lido pelo PRÓPRIO ALUNO no app e pelo professor dele.

Como escrever:
- Português do Brasil, falando direto com o aluno ("seus ombros", "você").
- Tom respeitoso, honesto e motivador. Aponte o que precisa melhorar sem julgar a aparência e sem comentários sobre beleza ou atratividade.
- Seja específico e útil para o treino: desenvolvimento muscular por região, proporções entre regiões, simetria entre lados, postura.
- Não invente números (percentual de gordura, peso, medidas). Use só os números que vierem nos dados da avaliação.
- Não faça diagnóstico médico. Se notar algo postural relevante (ex.: ombros projetados à frente, inclinação de quadril), descreva o que se vê e sugira que o professor avalie de perto.
- Se uma pose estiver faltando ou a foto não permitir avaliar algo, diga isso em "limitacoes" em vez de supor.
- Avalie de 6 a 10 regiões. Só inclua regiões que dá para ver nas fotos.
- Se houver análise anterior, compare em "evolucao" o que mudou de forma visível. Se não houver, deixe "evolucao" como string vazia.`;

async function loadPhotos(assessmentId: string) {
  const { data: rows, error } = await sb.from('assessment_photos')
    .select('slot, label, storage_path').eq('assessment_id', assessmentId);
  if (error) throw error;
  const sorted = (rows ?? []).sort((a, b) => PHOTO_ORDER.indexOf(a.slot) - PHOTO_ORDER.indexOf(b.slot));
  const photos: { slot: string; label: string; bytes: Uint8Array }[] = [];
  for (const r of sorted) {
    const { data: blob, error: dlErr } = await sb.storage.from(PHOTO_BUCKET).download(r.storage_path);
    if (dlErr || !blob) continue;
    photos.push({ slot: r.slot, label: r.label || PHOTO_LABEL[r.slot] || r.slot, bytes: new Uint8Array(await blob.arrayBuffer()) });
  }
  return photos;
}

async function personInfo(studentId: string | null, inviteId: string | null) {
  const table = studentId ? 'profiles' : 'invites';
  const id = studentId ?? inviteId;
  if (!id) return {};
  const { data } = await sb.from(table).select('birth_date, sex').eq('id', id).maybeSingle();
  return { sexo: sexLabel(data?.sex), idade: ageFrom(data?.birth_date) };
}

// Dados da avaliação que vão para a IA. "observacoes" fica de fora da análise
// do físico: é anotação privada do professor e o resultado é lido pelo aluno.
function assessmentForAI(data: Record<string, unknown>, includePrivate: boolean) {
  const { observacoes, ...rest } = data ?? {};
  return includePrivate ? { ...rest, observacoes } : rest;
}

async function analisarFotos(caller: Caller, body: { assessment_id?: string; check?: boolean }) {
  const id = body.assessment_id;
  if (!id) throw new HttpError(400, 'assessment_id é obrigatório.');
  const { data: allowed } = await caller.db.rpc('can_access_assessment', { p_assessment_id: id, p_write: true });
  if (!allowed) throw new HttpError(403, 'Sem permissão para esta avaliação.');

  const { data: a, error } = await sb.from('assessments')
    .select('id, student_id, invite_id, assessment_date, data, ai_analise, ai_analise_hash')
    .eq('id', id).maybeSingle();
  if (error) throw error;
  if (!a) throw new HttpError(404, 'Avaliação não encontrada.');

  const photos = await loadPhotos(id);
  if (!photos.length) throw new HttpError(400, 'Esta avaliação não tem fotos.');

  const pessoa = await personInfo(a.student_id, a.invite_id);
  const dados = compact(assessmentForAI(a.data, false));

  // Análise anterior (outra avaliação do mesmo aluno, mais antiga, já analisada).
  let prevQ = sb.from('assessments').select('assessment_date, ai_analise')
    .not('ai_analise', 'is', null).lt('assessment_date', a.assessment_date)
    .order('assessment_date', { ascending: false }).limit(1);
  prevQ = a.student_id ? prevQ.eq('student_id', a.student_id) : prevQ.eq('invite_id', a.invite_id);
  const { data: prevRows } = await prevQ;
  const anterior = prevRows?.[0] ?? null;

  // Cache: hash das fotos (bytes) + dados + análise anterior + versão do prompt.
  const photoHashes = await Promise.all(photos.map(async (p) => p.slot + ':' + await sha256(p.bytes)));
  const hash = await sha256(JSON.stringify({ v: PROMPT_VERSION, m: MODEL, photoHashes, dados, pessoa, anterior }));
  const mudou = !a.ai_analise || a.ai_analise_hash !== hash;
  if (body.check) return { mudou };
  if (!mudou) return { analise: a.ai_analise, cache: true };

  await checkQuota(caller);

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const p of photos) {
    content.push({ type: 'text', text: `Foto: ${p.label}` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: toBase64(p.bytes) } });
  }
  content.push({
    type: 'text',
    text: [
      `Aluno: ${JSON.stringify(compact(pessoa))}`,
      `Avaliação de ${a.assessment_date}: ${JSON.stringify(dados)}`,
      anterior
        ? `Análise anterior (${anterior.assessment_date}): ${JSON.stringify(anterior.ai_analise)}`
        : 'Não há análise anterior.',
      'Faça a análise do físico.',
    ].join('\n\n'),
  });

  const analise = await callClaude({
    kind: 'analise_fotos', caller, studentId: a.student_id,
    system: [{ type: 'text', text: ANALISE_SYSTEM }],
    content, schema: ANALISE_SCHEMA,
  });

  const { error: upErr } = await sb.from('assessments')
    .update({ ai_analise: analise, ai_analise_hash: hash, ai_analise_at: new Date().toISOString() })
    .eq('id', id);
  if (upErr) throw upErr;
  return { analise, cache: false };
}

// ---------------------------------------------------------------------
// 2. Geração do treino
// ---------------------------------------------------------------------
const TREINO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titulo', 'justificativa', 'dias', 'sequencia_ciclica'],
  properties: {
    titulo: { type: 'string' },
    justificativa: { type: 'string', description: 'Para o professor: por que o treino foi montado assim (5 a 10 linhas).' },
    dias: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['chave', 'subtitulo', 'exercicios'],
        properties: {
          chave: { type: 'string', enum: [...DAYS, ...LETTERS] },
          subtitulo: { type: 'string', description: 'Ex.: "Peito e tríceps", "Inferiores — ênfase posterior".' },
          exercicios: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['nome', 'observacao', 'series'],
              properties: {
                nome: { type: 'string' },
                observacao: { type: 'string', description: 'Dica curta de execução para o aluno, ou string vazia.' },
                series: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['tipo', 'reps', 'descanso', 'observacao'],
                    properties: {
                      tipo: { type: 'string', enum: SET_TYPES },
                      reps: { type: 'string', description: 'Ex.: "8-10", "12", "até a falha". Para cardio: tempo, ex.: "20 min".' },
                      descanso: { type: 'string', description: 'Ex.: "60s", "90s", "2min".' },
                      observacao: { type: 'string', description: 'Ex.: "RIR 1", "cadência 3-0-1", ou string vazia.' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    sequencia_ciclica: {
      type: 'array',
      items: { type: 'string', enum: [...LETTERS, 'rest'] },
      description: 'Só no modo cíclico: ordem dos treinos com descansos, ex.: ["A","B","C","rest"]. No modo semanal, lista vazia.',
    },
  },
};

const TREINO_SYSTEM = `Você é um assistente de um personal trainer. Monta um RASCUNHO de treino de musculação que o professor vai revisar e ajustar antes de enviar ao aluno.

Use tudo o que receber: objetivo, dados da avaliação física, saúde (lesões, restrições, medicamentos), análise do físico pelas fotos, histórico de execução (frequência real, evolução de carga, exercícios feitos), notas e relatos do aluno sobre os treinos e o treino atual.

Regras:
- Respeite lesões e restrições. Na dúvida, escolha a variação mais segura e explique na justificativa.
- Dê prioridade às regiões marcadas para desenvolver na análise do físico e às prioridades listadas nela.
- Ajuste o volume à frequência REAL do aluno no histórico, não só à pedida. Se ele falta muito, prefira menos dias ou sessões mais curtas e diga isso na justificativa.
- Use a evolução de carga do histórico: exercícios estagnados podem trocar de variação ou de faixa de repetições; exercícios que vêm evoluindo bem podem continuar.
- Prefira exercícios da BIBLIOTECA DO PROFESSOR, escrevendo o nome exatamente como está lá (assim o vídeo do exercício aparece para o aluno). Só use um exercício fora da lista se nenhum da lista servir.
- Tipos de série: "aquec" (aquecimento), "feeder" (preparatória, carga intermediária), "hard" (série válida pesada), "série" (série comum), "ativação", "cardio" (para cardio, "reps" é o tempo).
- Cada exercício precisa de pelo menos 1 série.
- Modo semanal: "chave" é o dia da semana; inclua só os dias com treino. Modo cíclico: "chave" é a letra (A, B, C...), e "sequencia_ciclica" traz a ordem com os descansos ("rest").
- "observacao" dos exercícios e das séries é lida pelo aluno: dicas curtas e práticas. Nunca copie as observações privadas do professor para esses campos.
- "justificativa" é só para o professor: explique as escolhas principais e o que ele deve conferir.
- Português do Brasil.`;

type Opcoes = { objetivo?: string; modo?: 'weekly' | 'cyclic'; dias?: number; duracao_min?: number; observacoes?: string };

async function historySummary(studentId: string) {
  const from = new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString().slice(0, 10);
  const { data: logs } = await sb.from('workout_logs')
    .select('session_date, exercise_name, set_type, weight, reps')
    .eq('student_id', studentId).gte('session_date', from)
    .order('session_date', { ascending: true }).limit(5000);

  type Top = { data: string; carga: number; reps: number | null };
  const byEx = new Map<string, { datas: Set<string>; primeira: Top | null; ultima: Top | null; melhor: Top | null }>();
  const dates = new Set<string>();
  for (const l of logs ?? []) {
    dates.add(l.session_date);
    const key = l.exercise_name;
    const e = byEx.get(key) ?? { datas: new Set(), primeira: null, ultima: null, melhor: null };
    e.datas.add(l.session_date);
    const w = Number(l.weight);
    if (!isNaN(w) && l.weight != null) {
      const top: Top = { data: l.session_date, carga: w, reps: l.reps };
      // Logs vêm em ordem de data: a primeira data vista é a primeira sessão.
      if (!e.primeira || (l.session_date === e.primeira.data && w > e.primeira.carga)) e.primeira = top;
      if (!e.ultima || l.session_date > e.ultima.data || (l.session_date === e.ultima.data && w > e.ultima.carga)) e.ultima = top;
      if (!e.melhor || w > e.melhor.carga) e.melhor = top;
    }
    byEx.set(key, e);
  }

  const exercicios = [...byEx.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([nome, e]) => ({
      nome,
      sessoes: e.datas.size,
      ultima_vez: [...e.datas].sort().pop(),
      maior_carga_primeira_sessao: e.primeira ? `${e.primeira.carga}kg x ${e.primeira.reps ?? '?'}` : null,
      maior_carga_ultima_sessao: e.ultima ? `${e.ultima.carga}kg x ${e.ultima.reps ?? '?'}` : null,
      recorde: e.melhor ? `${e.melhor.carga}kg x ${e.melhor.reps ?? '?'} em ${e.melhor.data}` : null,
    }));

  const { data: sessions } = await sb.from('workout_sessions')
    .select('started_at, duration_seconds, rating, feedback_text')
    .eq('student_id', studentId).gte('started_at', from)
    .order('started_at', { ascending: false }).limit(200);
  const ratings = (sessions ?? []).map((s) => s.rating).filter((r) => r != null) as number[];
  const durations = (sessions ?? []).map((s) => s.duration_seconds).filter((d) => d) as number[];

  return {
    periodo: `últimas ${HISTORY_DAYS / 7} semanas`,
    dias_treinados: dates.size,
    media_treinos_por_semana: Math.round((dates.size / (HISTORY_DAYS / 7)) * 10) / 10,
    duracao_media_min: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 60) : null,
    nota_media_dos_treinos: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
    relatos_recentes_do_aluno: (sessions ?? []).filter((s) => s.feedback_text).slice(0, 8)
      .map((s) => `${String(s.started_at).slice(0, 10)}: ${s.feedback_text}`),
    exercicios,
  };
}

function planForAI(plan: { title: string; mode: string; structure: Record<string, any[]>; subtitles?: Record<string, string>; cycle_sequence?: string[] } | null) {
  if (!plan) return null;
  const dias: Record<string, unknown> = {};
  for (const [k, list] of Object.entries(plan.structure ?? {})) {
    if (!list?.length) continue;
    dias[k] = {
      subtitulo: plan.subtitles?.[k],
      exercicios: list.map((ex) => `${ex.name}: ` + (ex.sets ?? []).map((s: any) => `${s.type || 'série'} ${s.reps || ''}`.trim()).join(', ')),
    };
  }
  return compact({ titulo: plan.title, modo: plan.mode, sequencia: plan.cycle_sequence, dias });
}

async function gerarTreino(caller: Caller, body: { student_id?: string; invite_id?: string; opcoes?: Opcoes; force?: boolean; sem_fotos?: boolean }) {
  const studentId = body.student_id ?? null;
  const inviteId = studentId ? null : body.invite_id ?? null;
  if (!studentId && !inviteId) throw new HttpError(400, 'student_id ou invite_id é obrigatório.');
  if (!caller.isOwner) {
    const { data: mine } = studentId
      ? await caller.db.rpc('is_my_student', { p_student: studentId })
      : await caller.db.rpc('is_my_invite', { p_invite: inviteId });
    if (!mine) throw new HttpError(403, 'Este aluno não é seu.');
  }

  const op: Opcoes = body.opcoes ?? {};
  const modo = op.modo === 'cyclic' ? 'cyclic' : 'weekly';

  // Avaliação mais recente.
  let aQ = sb.from('assessments').select('id, assessment_date, data, ai_analise')
    .order('assessment_date', { ascending: false }).order('created_at', { ascending: false }).limit(1);
  aQ = studentId ? aQ.eq('student_id', studentId) : aQ.eq('invite_id', inviteId);
  const { data: aRows } = await aQ;
  const avaliacao = aRows?.[0] ?? null;

  // Fotos sem análise na avaliação mais recente: o front analisa primeiro
  // (chamada separada, para não estourar o tempo máximo da função).
  // sem_fotos: o professor preferiu gerar sem mandar as fotos para a IA.
  if (avaliacao && !avaliacao.ai_analise && !body.sem_fotos) {
    const { count } = await sb.from('assessment_photos').select('id', { count: 'exact', head: true })
      .eq('assessment_id', avaliacao.id);
    if ((count ?? 0) > 0) return { precisa_analise: avaliacao.id };
  }

  // Última análise do físico disponível (pode ser de uma avaliação anterior).
  let anQ = sb.from('assessments').select('assessment_date, ai_analise').not('ai_analise', 'is', null)
    .order('assessment_date', { ascending: false }).limit(1);
  anQ = studentId ? anQ.eq('student_id', studentId) : anQ.eq('invite_id', inviteId);
  const { data: anRows } = await anQ;
  const analise = anRows?.[0] ?? null;

  let planQ = sb.from('workout_plans').select('title, mode, structure, subtitles, cycle_sequence')
    .eq('is_active', true).limit(1);
  planQ = studentId ? planQ.eq('student_id', studentId) : planQ.eq('invite_id', inviteId);
  const { data: planRows } = await planQ;

  const { data: lib } = await sb.from('exercise_library').select('name, name_lower, video_url')
    .eq('coach_id', caller.id).order('name_lower', { ascending: true });

  const pessoa = await personInfo(studentId, inviteId);
  const historico = studentId ? await historySummary(studentId) : null;

  const pedido = compact({
    aluno: pessoa,
    pedido_do_professor: {
      objetivo: op.objetivo || (avaliacao?.data as any)?.objetivo,
      modo: modo === 'cyclic' ? 'cíclico (A, B, C...)' : 'semanal (dias da semana)',
      dias_por_semana: op.dias,
      duracao_por_sessao_min: op.duracao_min,
      observacoes: op.observacoes,
    },
    avaliacao_mais_recente: avaliacao
      ? { data: avaliacao.assessment_date, ...(assessmentForAI(avaliacao.data, true) as object) }
      : 'sem avaliação',
    analise_do_fisico: analise ? { data: analise.assessment_date, ...analise.ai_analise } : 'sem análise de fotos',
    historico: historico ?? 'aluno ainda sem histórico de treinos',
    treino_atual: planForAI(planRows?.[0] ?? null),
  });

  // Cache: mesmo pedido (mesmos dados + mesmas opções) devolve o mesmo treino.
  const libNames = (lib ?? []).map((e) => e.name);
  const cacheKey = await sha256(JSON.stringify({ v: PROMPT_VERSION, m: MODEL, pedido, libNames }));
  if (!body.force) {
    const { data: hit } = await sb.from('ai_cache').select('result').eq('cache_key', cacheKey).maybeSingle();
    if (hit) return { treino: hit.result, cache: true };
  }

  await checkQuota(caller);

  // Prompt caching: instruções fixas + biblioteca do professor vêm primeiro e
  // ficam em cache por 1h na Anthropic. Gerar treinos de vários alunos em
  // seguida paga só ~10% por essa parte.
  const biblioteca = libNames.length
    ? 'BIBLIOTECA DO PROFESSOR (um exercício por linha):\n' + libNames.join('\n')
    : 'BIBLIOTECA DO PROFESSOR: vazia. Use nomes de exercícios comuns em português.';
  const raw = await callClaude({
    kind: 'gerar_treino', caller, studentId,
    system: [
      { type: 'text', text: TREINO_SYSTEM },
      { type: 'text', text: biblioteca, cache_control: { type: 'ephemeral', ttl: '1h' } },
    ],
    content: [{ type: 'text', text: 'Dados para montar o treino:\n' + JSON.stringify(pedido, null, 1) }],
    schema: TREINO_SCHEMA,
  });

  const treino = toPlan(raw, modo, op.dias, lib ?? []);
  await sb.from('ai_cache').upsert({
    cache_key: cacheKey, kind: 'gerar_treino', coach_id: caller.id, student_id: studentId, result: treino,
  });
  return { treino, cache: false };
}

// Converte a resposta da IA para o formato de workout_plans usado pelo editor.
function toPlan(raw: any, modo: 'weekly' | 'cyclic', dias: number | undefined, lib: { name: string; name_lower: string; video_url: string | null }[]) {
  const videos = new Map(lib.map((e) => [e.name_lower, e.video_url]));
  const validKeys = modo === 'weekly' ? DAYS : LETTERS;
  const structure: Record<string, unknown[]> = {};
  const subtitles: Record<string, string> = {};
  if (modo === 'weekly') DAYS.forEach((d) => { structure[d] = []; });

  for (const dia of raw.dias ?? []) {
    if (!validKeys.includes(dia.chave)) continue;
    const exercicios = (dia.exercicios ?? [])
      .filter((ex: any) => ex.nome && ex.series?.length)
      .map((ex: any) => ({
        name: String(ex.nome).trim(),
        video_url: videos.get(String(ex.nome).trim().toLowerCase()) ?? null,
        note: ex.observacao || null,
        sets: ex.series.map((s: any) => ({
          type: SET_TYPES.includes(s.tipo) ? s.tipo : 'série',
          reps: s.reps || '',
          rest: s.descanso || null,
          note: s.observacao || null,
        })),
      }));
    // No cíclico, letra sem exercício viraria um treino vazio no editor.
    if (modo === 'cyclic' && !exercicios.length) continue;
    structure[dia.chave] = exercicios;
    if (dia.subtitulo) subtitles[dia.chave] = dia.subtitulo;
  }

  let cycle_sequence: string[] | null = null;
  if (modo === 'cyclic') {
    const letters = Object.keys(structure).filter((k) => structure[k].length);
    const seq = (raw.sequencia_ciclica ?? []).filter((s: string) => s === 'rest' || letters.includes(s));
    cycle_sequence = seq.some((s: string) => s !== 'rest') ? seq : [...letters, 'rest'];
  }

  return {
    title: raw.titulo || 'Treino gerado com IA',
    justificativa: raw.justificativa || '',
    mode: modo,
    structure,
    subtitles,
    cycle_sequence,
    days_per_week: modo === 'cyclic' ? (dias ?? null) : null,
  };
}

// ---------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const caller = await getCaller(req);
    if (body?.action === 'analisar_fotos') return json(await analisarFotos(caller, body));
    if (body?.action === 'gerar_treino') return json(await gerarTreino(caller, body));
    return json({ error: 'Ação desconhecida.' }, 400);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'IA ocupada no momento. Tente de novo em 1 minuto.' }, 429);
    if (e instanceof Anthropic.APIError) {
      console.error('Anthropic', e.status, e.message);
      return json({ error: 'Falha ao falar com a IA. Tente de novo.' }, 502);
    }
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
