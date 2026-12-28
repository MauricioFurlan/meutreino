// =====================================================================
// desk.js — telas do professor no computador
// 1. Marca <html data-page="..."> já no <head>, para o desk.css aplicar o
//    layout de cada tela sem piscar.
// 2. Quando a URL tem ?aluno= ou ?invite=, injeta o menu lateral com a navegação
//    entre as telas daquele aluno (Resultados, Treinos, Anamnese, Anotações).
//    No celular ela fica escondida pelo CSS; no desktop o professor pula de
//    uma tela para outra sem voltar ao painel a cada vez.
// Sem dependências: roda antes do supabase e do auth-guard.
// =====================================================================
(function () {
  var page = (location.pathname.split('/').pop() || '').replace(/\.html$/, '') || 'index';
  document.documentElement.setAttribute('data-page', page);
  // O painel já traz o menu lateral no próprio HTML.
  if (page === 'professor') document.documentElement.classList.add('has-side');

  var params = new URLSearchParams(location.search);
  var aluno = params.get('aluno');
  var invite = params.get('invite');
  if (!aluno && !invite) return;   // aluno vendo a própria anamnese, por exemplo
  document.documentElement.classList.add('coach-ctx');

  var qs = aluno ? 'aluno=' + encodeURIComponent(aluno) : 'invite=' + encodeURIComponent(invite);
  var items = [
    ['treinador', 'Resultados'],
    ['treinos', 'Treinos'],
    ['anamnese', 'Anamnese'],
    ['anotacoes', 'Anotações']
  ];
  if (!aluno) items.shift();        // convite pendente ainda não tem resultados
  var current = page === 'editor' ? 'treinos' : page;

  document.documentElement.classList.add('has-side');

  function build() {
    if (document.querySelector('.desk-side')) return;
    var nav = document.createElement('nav');
    nav.className = 'desk-side';
    var html = '<a class="ds-brand" href="professor.html">MeuTreino <span>Pro</span></a>' +
      '<a class="ds-link" href="professor.html">Todos os alunos</a><div class="ds-label">Este aluno</div>';
    items.forEach(function (it) {
      html += '<a class="ds-link' + (it[0] === current ? ' on" aria-current="page' : '') + '" href="' + it[0] + '.html?' + qs + '">' + it[1] + '</a>';
    });
    nav.innerHTML = html;
    // O editor não salva sozinho: sair por aqui perderia o que foi digitado.
    if (page === 'editor') {
      nav.addEventListener('click', function (e) {
        var a = e.target.closest('a');
        if (a && !confirm('Sair do editor? O que não foi salvo será perdido.')) e.preventDefault();
      });
    }
    document.body.appendChild(nav);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();

// Anotações: no desktop o editor e a visualização ficam lado a lado, então
// a visualização acompanha o texto enquanto o professor digita (inclusive
// quando o conteúdo chega do banco, é importado ou limpo).
(function () {
  if (document.documentElement.getAttribute('data-page') !== 'anotacoes') return;
  var mq = window.matchMedia ? matchMedia('(min-width: 1024px)') : null;
  var last = null;
  function sync() {
    if (!mq || !mq.matches || typeof window.renderPreview !== 'function') return;
    var ed = document.getElementById('noteEditor');
    if (!ed || ed.value === last) return;
    last = ed.value;
    window.renderPreview();
  }
  document.addEventListener('input', function (e) { if (e.target && e.target.id === 'noteEditor') sync(); });
  setInterval(sync, 600);
})();

// Resultados: os blocos de resumo do dia (exercícios, volume, percepção,
// comentário) chegam soltos no meio dos cards de exercício. Juntá-los numa
// faixa deixa a grade de exercícios sem buracos. No celular a faixa é um
// <div> comum, então nada muda lá.
(function () {
  if (document.documentElement.getAttribute('data-page') !== 'treinador') return;
  function wrap() {
    document.querySelectorAll('.day-content').forEach(function (dc) {
      if (dc.querySelector(':scope > .summary-row')) return;
      var sums = Array.prototype.filter.call(dc.children, function (c) { return c.classList.contains('summary'); });
      if (!sums.length) return;
      var row = document.createElement('div');
      row.className = 'summary-row';
      dc.insertBefore(row, sums[0]);
      sums.forEach(function (s) { row.appendChild(s); });
    });
  }
  function start() {
    var root = document.getElementById('content');
    if (!root) return;
    new MutationObserver(wrap).observe(root, { childList: true, subtree: true });
    wrap();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

// Botão "Fechar" no topo de todo modal. Antes o único jeito de sair era o
// botão no pé do modal, que nos modais compridos (ficha do treino, detalhe
// da avaliação) ficava lá embaixo. O de cima é "grudado" no topo enquanto o
// conteúdo rola e só repete o clique no botão de fechar que o modal já tem,
// então cada tela continua fechando do jeito dela (limpar estado etc.).
// Ficam de fora os modais que já têm o X no topo (.modal-x) e a escolha
// obrigatória do tipo de montagem no editor (não tem "fechar", só voltar).
(function () {
  var css = document.createElement('style');
  css.textContent =
    '.mtop-close-row{position:sticky;top:0;height:0;display:flex;justify-content:flex-end;align-items:flex-start;z-index:6;overflow:visible}' +
    '.mtop-close{flex:none;height:auto;min-height:0;width:auto;margin:-6px -6px 0 0;background:var(--bg-secondary,#161b22);color:var(--text-muted,#9aa3ad);' +
    'border:1px solid var(--border,#2a3442);border-radius:8px;padding:6px 12px;font:inherit;font-size:0.8rem;font-weight:600;cursor:pointer;line-height:1.2}' +
    '.mtop-close:hover{color:var(--text,#f0f0f0);border-color:var(--text-muted,#9aa3ad)}' +
    '.mtop-host>h3:first-of-type{padding-right:84px}';
  document.head.appendChild(css);

  var page = document.documentElement.getAttribute('data-page');
  function visible(el) { return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); }

  function add() {
    document.querySelectorAll('.modal > .modal-content, .note-modal > .note-modal-content').forEach(function (box) {
      var modal = box.parentElement;
      if (box.querySelector('.mtop-close') || box.querySelector('.modal-x')) return;
      if (page === 'editor' && modal.id === 'modeModal') return;
      var row = document.createElement('div');
      row.className = 'mtop-close-row';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mtop-close';
      btn.textContent = 'Fechar';
      btn.addEventListener('click', function () {
        var closers = Array.prototype.filter.call(
          box.querySelectorAll('.modal-close, .note-cancel-btn'),
          function (b) { return b !== btn && visible(b); });
        if (closers.length) closers[closers.length - 1].click();
        else { modal.classList.remove('show'); modal.classList.remove('open'); modal.style.display = ''; }
      });
      row.appendChild(btn);
      box.insertBefore(row, box.firstChild);
      box.classList.add('mtop-host');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
  else add();
})();
