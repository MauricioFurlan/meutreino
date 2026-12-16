// Edge Function send-push — envia as notificações push dos alunos.
//
// Três formas de chamar:
//   1. Cron (sql/37_push_cron.sql), a cada 15 min, com o header x-cron-secret.
//      Manda os lembretes do professor marcados para hoje.
//   2. Botão "Enviar teste" em config.html, com o JWT do aluno e {test:true}.
//      Manda uma notificação de teste só para os aparelhos dele.
//   3. Professor mandando um lembrete para o aluno (professor.html), com o JWT
//      dele e {reminder:id}. Só vale para lembrete dele, e uma vez por lembrete.
//
// Deploy com --no-verify-jwt: a função confere o segredo do cron ou o JWT por
// conta própria. Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_CRON_SECRET
// (SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já vêm do Supabase).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { brazilNow, canReceive, coachReminderMessage, coachReminderTime, toISODate } from './decide.mjs';

const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});
webpush.setVapidDetails('https://meutreino.app', env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };
type Msg = { title: string; body: string };

// Envia para todos os aparelhos e apaga os endereços que o serviço de push
// diz que não existem mais (app desinstalado, permissão retirada).
async function sendToSubs(subs: Sub[], msg: Msg, tag: string) {
  const payload = JSON.stringify({ ...msg, tag, url: '/index.html' });
  let sent = 0;
  const dead: string[] = [];
  await Promise.all(subs.map(async (s) => {
    try {
      // TTL de 6h: lembrete de hoje não deve chegar amanhã.
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { TTL: 6 * 3600, urgency: 'normal' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) dead.push(s.id);
      else console.error('push falhou', code, (e as Error).message);
    }
  }));
  if (dead.length) await sb.from('push_subscriptions').delete().in('id', dead);
  return sent;
}

type Reminder = { id: string; student_id: string; alert_date: string; message: string | null };

async function pushReminder(r: Reminder, today: string) {
  const { data: profile } = await sb.from('profiles')
    .select('role, status, access_expires_at').eq('id', r.student_id).maybeSingle();
  if (!canReceive(profile, today)) return 0;
  const { data: subs } = await sb.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', r.student_id);
  if (!subs?.length) return 0;
  return await sendToSubs(subs, coachReminderMessage(r, today), 'meutreino-lembrete-' + r.id);
}

// Cron: lembretes do professor marcados para hoje. Marca antes de enviar: se o
// envio falhar no meio, o pior caso é perder um, não repetir a cada 15 min.
async function runReminders() {
  const now = brazilNow();
  if (!coachReminderTime(now)) return 0;
  const today = toISODate(now);
  const { data, error } = await sb.from('trainer_reminders')
    .update({ student_pushed_on: today })
    .eq('to_student', true).eq('alert_date', today).not('student_id', 'is', null)
    .or(`student_pushed_on.is.null,student_pushed_on.lt.${today}`)
    .select('id, student_id, alert_date, message');
  if (error) { console.error('lembretes do professor', error.message); return 0; }
  let sent = 0;
  for (const r of data ?? []) sent += await pushReminder(r, today);
  return sent;
}

// Professor acabou de criar o lembrete.
async function runReminderNow(req: Request, id: string) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: 'não autenticado' }, 401);
  const today = toISODate(brazilNow());
  const { data: r, error } = await sb.from('trainer_reminders')
    .update({ student_pushed_on: today })
    .eq('id', id).eq('coach_id', user.id).eq('to_student', true)
    .is('student_pushed_on', null).not('student_id', 'is', null)
    .select('id, student_id, alert_date, message').maybeSingle();
  if (error) throw error;
  if (!r) return json({ sent: 0 });
  // Confere no banco que o aluno é mesmo dele: aqui o RLS não vale.
  const { data: aluno } = await sb.from('profiles').select('id')
    .eq('id', r.student_id).eq('coach_id', user.id).maybeSingle();
  if (!aluno) return json({ sent: 0 });
  return json({ sent: await pushReminder(r, today) });
}

async function runTest(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: 'não autenticado' }, 401);
  const { data: subs } = await sb.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', user.id);
  if (!subs?.length) return json({ sent: 0, error: 'nenhum aparelho inscrito' }, 404);
  const sent = await sendToSubs(subs, {
    title: 'Notificações ligadas',
    body: 'É assim que os lembretes do seu professor vão aparecer.',
  }, 'meutreino-test');
  return json({ sent });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const secret = env('PUSH_CRON_SECRET');
    if (secret && req.headers.get('x-cron-secret') === secret) return json({ sent: await runReminders() });
    const body = await req.json().catch(() => ({}));
    if (body?.test) return await runTest(req);
    if (typeof body?.reminder === 'string') return await runReminderNow(req, body.reminder);
    return json({ error: 'não autorizado' }, 401);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
