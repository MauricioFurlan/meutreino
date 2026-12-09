// =====================================================================
// desk.js — telas do professor no computador
// 1. Marca <html data-page="..."> já no <head>, para o desk.css aplicar o
//    layout de cada tela sem piscar.
// 2. Quando a URL tem ?aluno= ou ?invite=, injeta no cabeçalho a navegação
//    entre as telas daquele aluno (Resultados, Treinos, Anamnese, Anotações).
//    No celular ela fica escondida pelo CSS; no desktop o professor pula de
//    uma tela para outra sem voltar ao painel a cada vez.
// Sem dependências: roda antes do supabase e do auth-guard.
// =====================================================================
(function () {
  var page = (location.pathname.split('/').pop() || '').replace(/\.html$/, '') || 'index';
  document.documentElement.setAttribute('data-page', page);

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

  function build() {
    var header = document.querySelector('.header');
    if (!header || header.querySelector('.desk-nav')) return;
    var nav = document.createElement('nav');
    nav.className = 'desk-nav';
    var html = '<a class="desk-nav-home" href="professor.html">Painel</a><span class="desk-nav-sep"></span>';
    items.forEach(function (it) {
      html += '<a href="' + it[0] + '.html?' + qs + '"' + (it[0] === current ? ' class="on" aria-current="page"' : '') + '>' + it[1] + '</a>';
    });
    nav.innerHTML = html;
    // O editor não salva sozinho: sair por aqui perderia o que foi digitado.
    if (page === 'editor') {
      nav.addEventListener('click', function (e) {
        var a = e.target.closest('a');
        if (a && !confirm('Sair do editor? O que não foi salvo será perdido.')) e.preventDefault();
      });
    }
    header.appendChild(nav);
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
