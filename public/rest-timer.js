// =====================================================================
// Cronômetro de descanso: o que é comum às telas do aluno.
//
// O cronômetro grande vive em index.html. Aqui ficam o apito, as preferências,
// a contagem guardada no aparelho e a pílula que aparece quando o descanso
// está minimizado. Como cada tela do app é uma página separada, a contagem
// guardada é o que permite abrir Evoluções ou Configurações sem perder o
// descanso: a pílula continua lá e o tempo sai de endsAt, não de ticks.
// =====================================================================

function formatRestClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// Preferências (som, vibração, tela ligada, começar sozinho) — ficam em
// config.html. Padrão ligado: só o valor '0' desliga.
const REST_PREF_KEYS = { sound: 'rest-timer-sound', vibrate: 'rest-timer-vibrate', screen: 'rest-timer-screen', auto: 'rest-timer-auto' };
function restPref(key) {
  try { return localStorage.getItem(REST_PREF_KEYS[key]) !== '0'; } catch (e) { return true; }
}

// --- Apito (Web Audio, sem arquivo de áudio) ---------------------------
// Sopro = ruído filtrado; a "bolinha" do apito = vibrato rápido no tom.
let restAudioCtx = null;
let restNoiseBuffer = null;

function restEnsureAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!restAudioCtx) restAudioCtx = new Ctx();
    // iOS/Chrome só liberam áudio dentro de um gesto do usuário — este
    // resume roda no mesmo toque que abriu o cronômetro.
    if (restAudioCtx.state === 'suspended') restAudioCtx.resume();
    return restAudioCtx;
  } catch (e) { return null; }
}

function restGetNoise(ctx) {
  if (restNoiseBuffer) return restNoiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.8);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  restNoiseBuffer = buf;
  return buf;
}

function restWhistleBlast(ctx, t0, dur) {
  const master = ctx.createGain();
  master.connect(ctx.destination);
  master.gain.setValueAtTime(0.0001, t0);
  master.gain.exponentialRampToValueAtTime(0.45, t0 + 0.02);
  master.gain.setValueAtTime(0.45, t0 + Math.max(0.04, dur - 0.06));
  master.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(2350, t0);
  const vibrato = ctx.createOscillator();
  vibrato.frequency.value = 38;
  const vibratoGain = ctx.createGain();
  vibratoGain.gain.value = 120;
  vibrato.connect(vibratoGain);
  vibratoGain.connect(osc.frequency);
  const oscGain = ctx.createGain();
  oscGain.gain.value = 0.55;
  osc.connect(oscGain);
  oscGain.connect(master);

  const noise = ctx.createBufferSource();
  noise.buffer = restGetNoise(ctx);
  noise.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2400;
  bp.Q.value = 5;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.22;
  noise.connect(bp);
  bp.connect(noiseGain);
  noiseGain.connect(master);

  osc.start(t0); vibrato.start(t0); noise.start(t0);
  osc.stop(t0 + dur); vibrato.stop(t0 + dur); noise.stop(t0 + dur);
}

function restPlayWhistle() {
  const ctx = restEnsureAudio();
  if (!ctx) return;
  const pedido = Date.now();
  const tocar = () => {
    // Áudio liberado tarde demais (só no próximo toque): apito fora de hora
    // confunde mais do que ajuda.
    if (Date.now() - pedido > 1500) return;
    const now = ctx.currentTime + 0.02;
    restWhistleBlast(ctx, now, 0.16);
    restWhistleBlast(ctx, now + 0.24, 0.16);
    restWhistleBlast(ctx, now + 0.48, 0.55);
  };
  if (ctx.state === 'running') tocar();
  else ctx.resume().then(tocar).catch(() => {});
}

function restAlert() {
  if (restPref('sound')) restPlayWhistle();
  if (restPref('vibrate') && navigator.vibrate) {
    try { navigator.vibrate([220, 120, 220, 120, 500]); } catch (e) {}
  }
}

// --- Contagem guardada -------------------------------------------------
const REST_STORE_KEY = 'rest-timer-state';
const REST_LATE_MS = 15000; // acabou há mais que isso: não avisa mais

function restStore(state) {
  try {
    if (!state) { localStorage.removeItem(REST_STORE_KEY); return; }
    localStorage.setItem(REST_STORE_KEY, JSON.stringify({
      total: state.total, endsAt: state.endsAt, restante: state.restante,
      pausado: state.pausado, label: state.label
    }));
  } catch (e) { /* sem armazenamento: a contagem vale só nesta tela */ }
}

// Contagem em andamento, pausada ou recém-terminada; null quando não há.
function restStored() {
  try {
    const s = JSON.parse(localStorage.getItem(REST_STORE_KEY));
    if (!s || !(s.total > 0)) return null;
    if (!s.pausado && !(s.endsAt > Date.now() - REST_LATE_MS)) { restStore(null); return null; }
    return s;
  } catch (e) { return null; }
}

// --- Pílula (descanso minimizado) --------------------------------------
const REST_MINI_CSS = `
  #restMini {
    position: fixed; left: 50%; transform: translateX(-50%); z-index: 1250;
    bottom: calc(16px + env(safe-area-inset-bottom));
    display: none; align-items: center; gap: 12px; overflow: hidden;
    max-width: min(320px, calc(100vw - 32px)); padding: 12px 18px;
    background: var(--bg-card, #101419); color: var(--text, #f0f0f0);
    border: 1px solid var(--accent, #00d5ff); border-radius: 14px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
    font-family: inherit; cursor: pointer; touch-action: manipulation;
  }
  #restMini.show { display: flex; }
  #restMini .rm-time {
    font-size: 1.2rem; font-weight: 800; line-height: 1; white-space: nowrap;
    font-variant-numeric: tabular-nums; color: var(--accent, #00d5ff);
  }
  #restMini .rm-label {
    font-size: 0.75rem; color: var(--text-muted, #9aa3ad); min-width: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  #restMini .rm-bar {
    position: absolute; left: 0; bottom: 0; height: 3px; width: 0;
    background: var(--accent, #00d5ff);
  }
  #restMini.warning { border-color: var(--warning, #ff9800); }
  #restMini.warning .rm-time { color: var(--warning, #ff9800); }
  #restMini.warning .rm-bar { background: var(--warning, #ff9800); }
  #restMini.paused .rm-time { color: var(--text-muted, #9aa3ad); }
  #restMini.done { background: var(--accent, #00d5ff); }
  #restMini.done .rm-time, #restMini.done .rm-label { color: var(--text-dark, #000); }
  /* No modo foco o rodapé tem os botões Anterior e Próximo: sobe acima deles. */
  html.focus-lock #restMini { bottom: calc(88px + env(safe-area-inset-bottom)); }
  html:has(#restMini.show) .toast { bottom: calc(80px + env(safe-area-inset-bottom)); }
  html.focus-lock:has(#restMini.show) .toast { bottom: calc(152px + env(safe-area-inset-bottom)); }
`;

// state: { total, restante, pausado, concluido, label }
function restMiniShow(state, onTap) {
  let el = document.getElementById('restMini');
  if (!el) {
    const css = document.createElement('style');
    css.textContent = REST_MINI_CSS;
    document.head.appendChild(css);
    el = document.createElement('button');
    el.type = 'button';
    el.id = 'restMini';
    el.innerHTML = '<span class="rm-time"></span><span class="rm-label"></span><span class="rm-bar"></span>';
    document.body.appendChild(el);
  }
  const restante = Math.max(0, state.restante);
  el.onclick = onTap;
  el.querySelector('.rm-time').textContent = state.concluido ? 'Pode voltar' : formatRestClock(restante);
  el.querySelector('.rm-label').textContent =
    state.concluido ? 'Descanso concluído' : (state.pausado ? 'Pausado' : (state.label || 'Descanso'));
  el.querySelector('.rm-bar').style.width =
    (state.concluido ? 0 : Math.min(100, restante / state.total * 100)) + '%';
  el.className = 'show' + (state.concluido ? ' done'
    : state.pausado ? ' paused' : restante <= 5 ? ' warning' : '');
  el.setAttribute('aria-label', state.concluido ? 'Descanso concluído' : 'Abrir cronômetro de descanso');
}

function restMiniHide() {
  const el = document.getElementById('restMini');
  if (el) el.classList.remove('show');
}

// --- Fora da tela do treino --------------------------------------------
// Só a pílula: conta, avisa no fim e, no toque, volta ao cronômetro grande.
let restWatchId = null;

function restWatch() {
  clearInterval(restWatchId);
  restMiniHide();
  if (!restStored()) return;
  // A página nova nasce com o áudio bloqueado: o primeiro toque libera.
  document.addEventListener('click', restEnsureAudio, { once: true });
  const abrir = () => { location.href = 'index.html#descanso'; };
  const tick = () => {
    const s = restStored();
    if (!s) { clearInterval(restWatchId); restMiniHide(); return; }
    if (!s.pausado) s.restante = (s.endsAt - Date.now()) / 1000;
    if (s.restante > 0) { restMiniShow(s, abrir); return; }
    clearInterval(restWatchId);
    restStore(null);
    restMiniShow({ total: s.total, restante: 0, concluido: true }, restMiniHide);
    restAlert();
    setTimeout(() => { if (!restStored()) restMiniHide(); }, 10000);
  };
  restWatchId = setInterval(tick, 250);
  tick();
}

if (!document.getElementById('restModal')) {
  restWatch();
  window.addEventListener('pageshow', (e) => { if (e.persisted) restWatch(); });
}
