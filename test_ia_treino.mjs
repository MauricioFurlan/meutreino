// Testes do rascunho de treino com IA: resumo do histórico enviado à IA,
// peso sugerido (IA → ficha → editor → app do aluno) e tela do resultado.
// Não chama a IA nem o banco: as funções são extraídas e rodadas com dados falsos.
import fs from 'fs';
import vm from 'vm';
import { transformSync } from 'esbuild';

const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const eq = (nome, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  console.log(`${ok ? 'PASS' : 'FALHOU'}  ${nome}` + (ok ? '' : `\n        esperado ${JSON.stringify(esperado)}, obtido ${JSON.stringify(real)}`));
  ok ? pass++ : fail++;
};
const fnFrom = (source, name) => {
  const m = source.match(new RegExp(`^(async )?function ${name}\\([\\s\\S]*?^}`, 'm'));
  if (!m) throw new Error('não achei ' + name);
  return m[0];
};

// === Edge Function ===
const ts = read('supabase/functions/ia-treino/index.ts');
const js = transformSync(ts, { loader: 'ts', format: 'esm' }).code
  .replace(/^import .*$/gm, '')
  .replace(/^const anthropic = .*$/m, '')
  .replace(/Deno\.serve\([\s\S]*$/, '');

const tabelas = { workout_logs: [], workout_sessions: [] };
const createClient = () => ({
  from: (t) => {
    let linhas = tabelas[t];
    const q = {
      select: () => q, eq: () => q, gte: () => q, order: () => q,
      // Como no Supabase: nunca mais de 1000 linhas por consulta.
      range: (a, b) => { linhas = linhas.slice(a, Math.min(b + 1, a + 1000)); return q; },
      limit: (n) => { linhas = linhas.slice(0, n); return q; },
      then: (ok) => ok({ data: linhas, error: null }),
    };
    return q;
  },
});
const ctx = vm.createContext({ createClient, Anthropic: {}, Deno: { env: { get: () => '' } }, crypto, TextEncoder, console });
vm.runInContext(js + '\nglobalThis.api = { historySummary, toPlan, planToRaw, ehNomeCombinado };', ctx);
const { historySummary, toPlan, planToRaw } = ctx.api;

const log = (d, ex, tipo, n, w, r, plan) => ({ session_date: d, exercise_name: ex, set_type: tipo, set_number: n, weight: w, reps: r, duration_minutes: null, plan_id: plan });
tabelas.workout_logs = [
  log('2026-11-01', 'Supino', 'hard', 1, 60, 8, 'velho'),
  ...Array.from({ length: 1200 }, (_, i) => log('2026-11-05', 'Enchimento', 'hard', i + 1, 10, 10, 'velho')),
  log('2026-11-10', 'Supino', 'aquec', 1, 20, 12, 'novo'),
  log('2026-11-10', 'Supino', 'hard', 2, 40, 10, 'novo'),
  log('2026-11-17', 'Supino', 'hard', 2, 44, 10, 'novo'),
];
tabelas.workout_sessions = [
  { started_at: '2026-11-18T01:00:00Z', weekday: 'Terça', duration_seconds: 3600, rating: 2, feedback_text: 'Ombro doeu no supino', plan_id: 'novo' },
  { started_at: '2026-11-10T20:00:00Z', weekday: 'Terça', duration_seconds: 3600, rating: 4, feedback_text: null, plan_id: 'novo' },
];
const h = await historySummary('aluno');
const sup = h.exercicios.find((e) => e.nome === 'Supino');
eq('histórico com mais de 1000 séries chega até a última sessão', h.ultimo_treino, '2026-11-17');
eq('progresso é medido dentro do treino anterior', sup.variacao_carga_pct, 10);
eq('recorde considera todo o período', sup.recorde, '60kg x 8 em 2026-11-01');
eq('últimas sessões mostram cada série', sup.ultimas_sessoes, ['2026-11-10: aquec 20kg x 12; hard 40kg x 10', '2026-11-17: hard 44kg x 10']);
eq('exercício de ficha antiga não conta como do treino anterior', h.exercicios.find((e) => e.nome === 'Enchimento').no_treino_anterior, null);
eq('comentário vai com nota, treino e data no fuso do Brasil', h.comentarios_do_aluno,
  [{ data: '2026-11-17', treino: 'Terça', nota: 2, do_treino_anterior: true, comentario: 'Ombro doeu no supino' }]);
eq('nota média por dia de treino', h.notas_do_aluno_0_a_5.por_dia_no_treino_anterior, { 'Terça': 'média 3 em 2 treino(s)' });
tabelas.workout_logs = []; tabelas.workout_sessions = [];
eq('aluno sem registro não quebra', (await historySummary('x')).dias_treinados, 0);

const raw = {
  titulo: 'T', justificativa: { resumo: 'r' }, sequencia_ciclica: [],
  dias: [{ chave: 'Segunda', subtitulo: 'Peito', exercicios: [{ nome: 'Supino', observacao: '', series: [
    { tipo: 'hard', reps: '8-10', carga_kg: 42.5, descanso: '90s', observacao: '' },
    { tipo: 'série', reps: '12', carga_kg: 0, descanso: '60s', observacao: '' },
    { tipo: 'cardio', reps: '20 min', carga_kg: 5, descanso: '', observacao: '' }] }] }],
};
const plano = toPlan(raw, 'weekly', 3, []);
eq('peso sugerido entra na série; zero e cardio ficam sem', plano.structure.Segunda[0].sets.map((s) => s.weight), [42.5, null, null]);
eq('rascunho volta para a IA sem perder nada', planToRaw(plano).dias[0].exercicios[0].series[0], raw.dias[0].exercicios[0].series[0]);

// === Biset/triset montados com o agrupamento do app ===
const exIA = (nome, grupo) => ({ nome, grupo, observacao: '', series: [{ tipo: 'hard', reps: '10', carga_kg: 0, descanso: '', observacao: '' }] });
const comGrupos = toPlan({ ...raw, dias: [{ chave: 'Segunda', subtitulo: '', exercicios: [
  exIA('A', ''), exIA('B', 'a'), exIA('C', 'a'), exIA('D', 'b'), exIA('E', 'b'), exIA('F', 'b'), exIA('G', 'c'), exIA('H', ''), exIA('I', 'a'), exIA('J', 'A ')] }] }, 'weekly', 3, []);
const g = comGrupos.structure.Segunda.map((e) => e.group ?? null);
eq('biset, triset e segundo biset com a mesma letra ficam em grupos próprios',
  [g[0], g[1] === g[2], g[3] === g[4] && g[4] === g[5], g[6], g[7], g[8] === g[9], new Set([g[1], g[3], g[8]]).size], [null, true, true, null, null, true, 3]);
eq('grupo volta para a IA no ajuste do rascunho', planToRaw(comGrupos).dias[0].exercicios.map((e) => e.grupo).join(','), ',a,a,b,b,b,,,c,c');
eq('nome combinado sai da biblioteca enviada', ['Crucifixo inverso + Face pull (biset)', 'Tri-set ombro', 'Supino Reto', 'Remada Baixa (Triângulo)'].map(ctx.api.ehNomeCombinado), [true, true, false, false]);

// === treinos.html: texto do resultado ===
const tr = read('treinos.html');
const sit = tr.match(/const IA_SITUACAO = .*/)[0];
const render = vm.runInNewContext(`const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;');${sit}\n${fnFrom(tr, 'renderJustificativa')}; renderJustificativa`);
const html = render({ ajustes: [], resumo: 'Ideia <b>', progresso: [{ exercicio: 'Supino', situacao: 'evoluiu', comentario: '40 → 44' }], feedback_aluno: [], decisoes: ['a', 'b'], conferir: [] });
eq('texto da IA é escapado', html.includes('Ideia &lt;b>'), true);
eq('bloco vazio não aparece', /O que mudou|Confira antes/.test(html), false);
eq('escolhas viram lista', html.includes('<ul><li>a</li><li>b</li></ul>'), true);
eq('resposta antiga (texto) ainda aparece', render('texto').includes('texto'), true);

// === Títulos sem cara de IA ===
const titulo = vm.runInNewContext(`${fnFrom(tr, 'tituloNatural')}; tituloNatural`);
[
  ['Hipertrofia — foco em costas', 'Hipertrofia, foco em costas'],
  ['Treino ABC: força - fase 2', 'Treino ABC, força, fase 2'],
  ['🔥 "Full-body" 3x na semana:', 'Full-body 3x na semana'],
  ['Semanas 1–4', 'Semanas 1 a 4'],
  ['Peito e tríceps', 'Peito e tríceps'],
  ['', ''],
].forEach(([de, para]) => eq(`título ${JSON.stringify(de)}`, titulo(de), para));
eq('rascunho salvo sem prefixo de IA', /Rascunho IA/.test(tr), false);

// === editor.html e index.html: o peso não se perde no caminho ===
const ed = read('editor.html');
const parseWeight = vm.runInNewContext(`${fnFrom(ed, 'parseWeight')}; parseWeight`);
eq('peso aceita vírgula; vazio, zero e texto = sem sugestão', ['22,5', '40', '', '0', 'abc'].map(parseWeight), [22.5, 40, null, null, null]);
eq('editor salva o peso da série', /weight: si\.classList/.test(fnFrom(ed, 'extractExerciseData')), true);
const idx = read('index.html');
const fill = vm.runInNewContext(`const rowRef = (r) => r.ref;${fnFrom(idx, 'prescribedReps')};${fnFrom(idx, 'fillRowFromSuggestion')}; fillRowFromSuggestion`);
const linha = (ref) => {
  const wi = { value: '', dataset: { suggested: '40' } }, ri = { value: '', dataset: {} };
  return { wi, ref, dataset: {}, querySelector: (s) => (s === '.weight-input' ? wi : s === '.reps-input' ? ri : null) };
};
const l1 = linha(null); fill(l1);
const l2 = linha({ weight: '45', reps: '8' }); fill(l2);
eq('sem treino anterior usa o peso sugerido; com registro, o registro vence', [l1.wi.value, l2.wi.value], ['40', '45']);

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
