// Regras do push do aluno (supabase/functions/send-push/decide.mjs).
// Roda em UTC de propósito: é o fuso do runtime da Edge Function, e é ali que
// o brazilNow() precisa acertar o dia e a hora de Brasília.
process.env.TZ = 'UTC';

import fs from 'node:fs';
const { brazilNow, canReceive, coachReminderMessage, coachReminderTime, toISODate } =
  await import('./supabase/functions/send-push/decide.mjs');

let pass = 0, fail = 0;
const eq = (nome, real, esperado) => {
  const ok = JSON.stringify(real) === JSON.stringify(esperado);
  console.log(`${ok ? 'PASS' : 'FALHOU'}  ${nome}` + (ok ? '' : `\n        esperado ${JSON.stringify(esperado)}, obtido ${JSON.stringify(real)}`));
  ok ? pass++ : fail++;
};

// Horário de Brasília → instante real (UTC = BR + 3h)
const br = (y, mo, d, h, mi = 0) => brazilNow(Date.UTC(y, mo - 1, d, h + 3, mi));

// ---------- fuso ----------
const seg7 = br(2026, 11, 16, 7, 5);        // segunda 16/11, 07:05 em Brasília
eq('brazilNow: dia de Brasília', toISODate(seg7), '2026-11-16');
eq('brazilNow: hora de Brasília', seg7.getHours(), 7);
eq('brazilNow: 22h30 de Brasília ainda é o mesmo dia', toISODate(br(2026, 11, 16, 22, 30)), '2026-11-16');

// ---------- lembrete do professor ----------
eq('7h59 ainda não', coachReminderTime(br(2026, 11, 16, 7, 59)), false);
eq('8h sai', coachReminderTime(br(2026, 11, 16, 8, 0)), true);
eq('21h não', coachReminderTime(br(2026, 11, 16, 21, 0)), false);
eq('outro dia', coachReminderMessage({ alert_date: '2026-11-20', message: 'Dia do retorno' }, '2026-11-16'),
  { title: 'Lembrete do seu professor para 20/11', body: 'Dia do retorno' });
eq('hoje', coachReminderMessage({ alert_date: '2026-11-16', message: 'x' }, '2026-11-16').title, 'Lembrete do seu professor para hoje');

// ---------- mensagens diárias saíram ----------
const fn = fs.readFileSync('supabase/functions/send-push/index.ts', 'utf8');
const cfg = fs.readFileSync('config.html', 'utf8');
eq('a função não manda mais aviso diário', /buildMessage|dueKinds|notification_prefs/.test(fn), false);
eq('configurações não oferecem aviso diário', /pushReminder|pushRisk|pushTime|notification_prefs/.test(cfg), false);

// ---------- acesso ----------
const aluno = { role: 'student', status: 'active', access_expires_at: '2026-11-30' };
eq('acesso em dia', canReceive(aluno, '2026-11-16'), true);
eq('acesso vencido', canReceive({ ...aluno, access_expires_at: '2026-11-15' }, '2026-11-16'), false);
eq('suspenso', canReceive({ ...aluno, status: 'suspended' }, '2026-11-16'), false);
eq('professor não recebe', canReceive({ ...aluno, role: 'trainer' }, '2026-11-16'), false);

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
