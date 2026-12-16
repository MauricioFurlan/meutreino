// =====================================================================
// Imagem do treino para compartilhar (WhatsApp, Instagram...).
// Desenhada em <canvas>, sem biblioteca e sem rede. Três estilos:
//   simples      cores do tema do aluno, altura do conteúdo
//   foto         foto do aluno no formato story (9:16), dados embaixo
//   transparente só os dados, para colar por cima de uma foto no story
// Quem busca os dados e abre a janela é index.html.
// =====================================================================

const SHARE_W = 1080;
const SHARE_PAD = 72;
const SHARE_STORY_H = 1920;

// '42,5 kg × 10' · '40 kg' · '12 reps' · '20 min'
function shareSetText(r) {
  const n = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  if (r.duration_minutes != null) return n(r.duration_minutes) + ' min';
  const peso = Number(r.weight) > 0 ? n(r.weight) + ' kg' : '';
  const reps = Number(r.reps) > 0 ? n(r.reps) : '';
  if (peso && reps) return peso + ' × ' + reps;
  return peso || (reps ? reps + (reps === '1' ? ' rep' : ' reps') : '');
}

// Linhas de workout_logs → [{ name, sets: ['40 kg × 10'], improved }], na ordem
// da ficha. Aquecimento e preparatória ficam fora (a imagem é do que valeu),
// a não ser que o exercício só tenha elas.
function shareExercises(rows, order, improvedNames) {
  const porNome = new Map();
  (rows || []).forEach(r => {
    if (!porNome.has(r.exercise_name)) porNome.set(r.exercise_name, []);
    porNome.get(r.exercise_name).push(r);
  });
  const pos = (nome) => { const i = (order || []).indexOf(nome); return i < 0 ? 999 : i; };
  return [...porNome.entries()]
    .sort((a, b) => pos(a[0]) - pos(b[0]))
    .map(([name, sets]) => {
      sets.sort((a, b) => a.set_number - b.set_number);
      const valem = sets.filter(s => isEffectiveSet(s.set_type) || isCardio(s.set_type));
      return {
        name,
        sets: (valem.length ? valem : sets).map(shareSetText).filter(Boolean),
        improved: (improvedNames || []).includes(name)
      };
    })
    .filter(e => e.sets.length);
}

function shareWrap(ctx, text, max) {
  const linhas = [];
  let atual = '';
  String(text).split(/\s+/).forEach(p => {
    const tenta = atual ? atual + ' ' + p : p;
    if (atual && ctx.measureText(tenta).width > max) { linhas.push(atual); atual = p; }
    else atual = tenta;
  });
  if (atual) linhas.push(atual);
  return linhas;
}

function shareFit(ctx, text, max) {
  let t = String(text);
  if (ctx.measureText(t).width <= max) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

// Cor de destaque legível sobre foto escurecida? Nos temas claros não é.
function shareIsDark(cor) {
  const m = /^#([0-9a-f]{6})$/i.exec(cor);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 110;
}

// d: { kicker, title, date, name, gym, coach, coachInsta, stats: [{ v, l }], exercises }
// coach: nome do professor, em destaque no rodapé (divulga o trabalho dele), com
// o Instagram embaixo se ele cadastrou;
// vazio = rodapé só com aluno e academia.
// estilo: 'simples' | 'foto' | 'transparente'; foto: ImageBitmap (só em 'foto')
function drawShareCard(canvas, d, estilo, foto) {
  const css = getComputedStyle(document.documentElement);
  const cor = (v, padrao) => css.getPropertyValue(v).trim() || padrao;
  const accent = cor('--accent', '#00d5ff');
  const c = estilo === 'simples' || !estilo ? {
    bg: cor('--bg-body', '#08090c'), chip: cor('--bg-secondary', '#161b22'),
    line: cor('--border', '#232a33'), accent,
    text: cor('--text', '#f0f0f0'), bright: cor('--text-bright', '#fff'), muted: cor('--text-muted', '#9aa3ad')
  } : {
    chip: 'rgba(0,0,0,0.5)', line: 'rgba(255,255,255,0.35)', accent: shareIsDark(accent) ? '#fff' : accent,
    text: '#fff', bright: '#fff', muted: 'rgba(255,255,255,0.85)'
  };
  const ctx = canvas.getContext('2d');
  const font = (peso, px) => { ctx.font = `${peso} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`; };
  const W = SHARE_W - SHARE_PAD * 2;
  const COLS = 4, GAP = 14, CHIP_H = 68;
  const chipW = (W - GAP * (COLS - 1)) / COLS;

  // A altura sai do conteúdo: mede antes, porque mudar o tamanho limpa o canvas.
  font(800, 76);
  const titulo = shareWrap(ctx, d.title, W).slice(0, 3);
  const yTitulo = 212;
  const yStats = yTitulo + (titulo.length - 1) * 86 + 52;
  const yLista = yStats + 166 + 66;
  const exH = (e) => 28 + Math.ceil(e.sets.length / COLS) * (CHIP_H + GAP) - GAP + 62;
  const yRodape = yLista + d.exercises.reduce((s, e) => s + exH(e), 0);
  const altura = yRodape + (d.coach ? (d.coachInsta ? 192 : 146) : 100);

  // No story a altura é fixa: treino longo encolhe por igual até 60%.
  const story = estilo === 'foto';
  const escala = story ? Math.max(0.6, Math.min(1, SHARE_STORY_H / altura)) : 1;
  canvas.width = SHARE_W;
  canvas.height = story ? Math.max(SHARE_STORY_H, Math.ceil(altura * escala)) : altura;
  const H = canvas.height;

  if (c.bg) { ctx.fillStyle = c.bg; ctx.fillRect(0, 0, SHARE_W, H); }
  if (story) {
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, SHARE_W, H);
    if (foto) {
      const k = Math.max(SHARE_W / foto.width, H / foto.height);
      ctx.drawImage(foto, (SHARE_W - foto.width * k) / 2, (H - foto.height * k) / 2, foto.width * k, foto.height * k);
    }
    // Escurece só onde o texto está; acima dele a foto aparece inteira.
    const topo = H - altura * escala;
    const g = ctx.createLinearGradient(0, Math.max(0, topo - 160), 0, Math.max(1, topo + 260));
    g.addColorStop(0, topo > 160 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SHARE_W, H);
    ctx.translate(SHARE_W * (1 - escala) / 2, topo);
    ctx.scale(escala, escala);
  }

  const txt = (t, x, y, color, align) => {
    ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.fillText(t, x, y);
  };
  const linha = (y) => { ctx.fillStyle = c.line; ctx.fillRect(SHARE_PAD, y, W, 2); };
  const dir = SHARE_W - SHARE_PAD;
  ctx.textBaseline = 'alphabetic';
  // Sem fundo próprio, a sombra segura a leitura sobre qualquer foto.
  if (!c.bg) { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2; }

  font(700, 34);
  txt(shareFit(ctx, d.kicker, W * 0.55), SHARE_PAD, 106, c.accent);
  font(500, 32);
  txt(d.date, dir, 106, c.muted, 'right');
  font(800, 76);
  titulo.forEach((l, i) => txt(shareFit(ctx, l, W), SHARE_PAD, yTitulo + i * 86, c.bright));

  // Rótulo pequeno em cima, número grande embaixo.
  linha(yStats);
  linha(yStats + 164);
  d.stats.forEach((s, i) => {
    const x = SHARE_PAD + i * (W / d.stats.length);
    font(500, 28); txt(s.l, x, yStats + 54, c.muted);
    font(800, 58); txt(shareFit(ctx, s.v, W / d.stats.length - 16), x, yStats + 124, c.bright);
  });

  let y = yLista;
  d.exercises.forEach(e => {
    let max = W;
    if (e.improved) {
      font(600, 26);
      const selo = 'superou a última vez';
      txt(selo, dir, y, c.accent, 'right');
      max -= ctx.measureText(selo).width + 28;
    }
    font(700, 36);
    txt(shareFit(ctx, e.name, max), SHARE_PAD, y, c.text);
    e.sets.forEach((s, i) => {
      const x = SHARE_PAD + (i % COLS) * (chipW + GAP);
      const top = y + 24 + Math.floor(i / COLS) * (CHIP_H + GAP);
      const sombra = ctx.shadowColor;
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.fillStyle = c.chip;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, top, chipW, CHIP_H, 14); else ctx.rect(x, top, chipW, CHIP_H);
      ctx.fill();
      ctx.shadowColor = sombra;
      font(700, 30);
      txt(shareFit(ctx, s, chipW - 16), x + chipW / 2, top + 45, c.bright, 'center');
    });
    y += exH(e);
  });

  linha(yRodape - 14);
  if (d.coach) {
    font(500, 28);
    txt('Treino montado por', SHARE_PAD, yRodape + 40, c.muted);
    font(800, 42);
    txt(shareFit(ctx, d.coach, W * 0.6), SHARE_PAD, yRodape + 90, c.accent);
    if (d.coachInsta) {
      font(600, 32);
      txt(shareFit(ctx, '@' + d.coachInsta, W * 0.6), SHARE_PAD, yRodape + 138, c.text);
    }
    font(600, 28);
    txt(shareFit(ctx, d.name || '', W * 0.36), dir, yRodape + 40, c.text, 'right');
    font(500, 28);
    txt(shareFit(ctx, d.gym || 'MeuTreino', W * 0.36), dir, yRodape + 88, c.muted, 'right');
    return;
  }
  font(600, 30);
  txt(shareFit(ctx, d.name || '', W * 0.55), SHARE_PAD, yRodape + 42, c.text);
  font(500, 30);
  txt(shareFit(ctx, d.gym || 'MeuTreino', W * 0.4), dir, yRodape + 42, c.muted, 'right');
}
