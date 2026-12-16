-- 44_lembrete_diario_desligado.sql
-- As mensagens diárias (lembrete do treino e sequência em risco) passam a vir
-- DESLIGADAS. Quem ativa as notificações recebe só os lembretes do professor, e
-- liga as diárias em Configurações se quiser.
-- Vale para quem ativar daqui em diante: não muda a escolha de quem já ativou.
-- Idempotente.

alter table public.notification_prefs
  alter column reminder_on set default false,
  alter column risk_on set default false;
