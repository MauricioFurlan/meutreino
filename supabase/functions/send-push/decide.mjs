// Regras do push do aluno. Só funções PURAS (sem rede, sem Deno): é o que o
// test_push.mjs testa em Node. Quem busca dados e envia é o index.ts.
//
// O único aviso é o lembrete que o professor manda (trainer_reminders com
// to_student): uma notificação ao enviar e outra no dia marcado.
//
// Datas: `now` é um Date "deslocado" para o horário de Brasília, de modo que
// getDate()/getHours() devolvam o dia e a hora de Brasília num runtime em UTC
// (o da Edge Function). Ver brazilNow().

export const BR_OFFSET_MIN = -180;      // Brasil sem horário de verão desde 2019

// No dia marcado sai a partir das 8h; o dia fica gravado, então é uma vez só.
export const COACH_REMINDER_MIN = 8 * 60;
export const COACH_REMINDER_END_MIN = 21 * 60;

// Date cujos getters locais (num runtime em UTC) mostram o horário de Brasília.
export function brazilNow(utcMs = Date.now()) {
  return new Date(utcMs + BR_OFFSET_MIN * 60 * 1000);
}

export function toISODate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function coachReminderTime(now) {
  const m = now.getHours() * 60 + now.getMinutes();
  return m >= COACH_REMINDER_MIN && m < COACH_REMINDER_END_MIN;
}

export function coachReminderMessage(r, todayStr) {
  const [, m, d] = r.alert_date.split('-');
  return {
    title: r.alert_date === todayStr ? 'Lembrete do seu professor para hoje' : `Lembrete do seu professor para ${d}/${m}`,
    body: r.message || 'Abra o app para ver.',
  };
}

// O aluno ainda pode receber? (acesso vencido ou suspenso: não)
export function canReceive(profile, todayStr) {
  if (!profile || profile.role !== 'student' || profile.status !== 'active') return false;
  return !profile.access_expires_at || profile.access_expires_at >= todayStr;
}
