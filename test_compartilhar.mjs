// Valida os textos da imagem de compartilhar (public/share-card.js): quais
// séries entram, em que ordem e como peso e repetições aparecem.
import fs from 'fs';
import vm from 'vm';

const src = fs.readFileSync('public/metrics.js', 'utf8') + fs.readFileSync('public/share-card.js', 'utf8');
const { shareExercises, shareSetText } = vm.runInNewContext(src + '\n;({ shareExercises, shareSetText })', { window: {} });

let pass = 0, fail = 0;
const eq = (nome, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  console.log(`${ok ? 'PASS' : 'FALHOU'}  ${nome}` + (ok ? '' : `\n        esperado ${JSON.stringify(esperado)}, obtido ${JSON.stringify(real)}`));
  ok ? pass++ : fail++;
};
const s = (exercise_name, set_number, set_type, weight, reps, duration_minutes = null) =>
  ({ exercise_name, set_number, set_type, weight, reps, duration_minutes });

eq('peso e reps', shareSetText(s('', 1, 'hard', 42.5, 10)), '42,5 kg × 10');
eq('só peso', shareSetText(s('', 1, 'hard', 40, null)), '40 kg');
eq('peso corporal', shareSetText(s('', 1, 'hard', null, 12)), '12 reps');
eq('cardio', shareSetText(s('', 1, 'cardio', null, null, 20)), '20 min');
eq('ordem da ficha, sem aquecimento, séries em ordem', shareExercises([
  s('Tríceps', 1, 'hard', 25, 12),
  s('Supino', 3, 'hard', 42, 8), s('Supino', 1, 'aquec', 20, 15), s('Supino', 2, 'hard', 40, 10),
], ['Supino', 'Tríceps'], ['Supino']), [
  { name: 'Supino', sets: ['40 kg × 10', '42 kg × 8'], improved: true },
  { name: 'Tríceps', sets: ['25 kg × 12'], improved: false },
]);
eq('exercício só com aquecimento aparece', shareExercises([s('Rosca', 1, 'aquec', 10, 15)], [], []).length, 1);

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
