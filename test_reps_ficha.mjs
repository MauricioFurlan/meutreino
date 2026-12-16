// Série só com o peso: as repetições saem da ficha (maior valor da faixa).
import fs from 'node:fs';
const src = fs.readFileSync('index.html', 'utf8').replaceAll('\r\n', '\n');
const pega = (nome) => src.match(new RegExp(`\\nfunction ${nome}\\([\\s\\S]*?\\n}`))[0];
const api = new Function(['prescribedReps', 'rowReps', 'showAutoReps', 'clearAutoReps', 'readSetRow', 'fillRowFromSuggestion', 'rowRef'].map(pega).join('\n')
  + '\nreturn { prescribedReps, showAutoReps, clearAutoReps, readSetRow, fillRowFromSuggestion };')();

let pass = 0, fail = 0;
const eq = (nome, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS  ' : 'FALHOU ') + nome + (ok ? '' : ` esperado ${JSON.stringify(want)}, obtido ${JSON.stringify(got)}`));
};

// Formatos que existem nas fichas
for (const [t, v] of [['10-12', '12'], ['8-12', '12'], ['10 a 12', '12'], ['12', '12'], ['08', '8'], ['8-12 + drop', '12'],
  ['8-12 + parciais', '12'], ['15 + 15', '15'], ['10 cada lado', '10'], ['10-12 cada perna', '12'],
  ['até falha', ''], ['até a falha', ''], ['40 min', ''], ['30-40 min', ''], ['30s', ''], ['', ''], [null, '']]) {
  eq(`ficha "${t}"`, api.prescribedReps(t), v);
}

const linha = (peso, reps, ficha, data = {}) => {
  const wi = { value: peso, dataset: {} }, ri = { value: reps, dataset: { prescribed: ficha } };
  return { ri, wi, dataset: { setType: 'hard', ...data }, classList: { contains: () => false },
    querySelector: (q) => q === '.weight-input' ? wi : q === '.reps-input' ? ri : null };
};
const lido = (l) => { const r = api.readSetRow(l, 1, {}); return r && [r.weight, r.reps]; };
eq('só o peso, 10-12 → 12', lido(linha('50', '', '10-12')), [50, 12]);
eq('só o peso, 12 → 12', lido(linha('50', '', '12')), [50, 12]);
eq('o que o aluno digitou vale', lido(linha('50', '9', '10-12')), [50, 9]);
eq('até falha fica em branco', lido(linha('50', '', 'até falha')), [50, null]);
eq('linha vazia não vira série', lido(linha('', '', '10-12')), null);

let l = linha('50', '', '10-12');
api.showAutoReps(l); eq('mostra no campo ao sair', l.ri.value, '12');
api.clearAutoReps(l); eq('abre vazio para corrigir', l.ri.value, '');
l = linha('50', '9', '10-12');
api.showAutoReps(l); api.clearAutoReps(l); eq('não mexe no digitado', l.ri.value, '9');
l = linha('', '', '10-12', { refWeight: '40' });
eq('bolinha: peso anterior + reps da ficha', [api.fillRowFromSuggestion(l), l.wi.value, l.ri.value], [null, '40', '12']);
l = linha('', '', '10-12', { refWeight: '40', refReps: '10' });
api.fillRowFromSuggestion(l); eq('bolinha: reps da última vez têm prioridade', l.ri.value, '10');

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
