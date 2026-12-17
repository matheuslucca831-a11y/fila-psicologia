/* Botão dentro do e-SUS PEC: lê o cidadão aberto na tela e coloca na fila da Psicologia.
 * Nada é enviado para fora do navegador. */
(function () {
  if (window.top !== window) return;
  // botão deixado por uma versão anterior da extensão (depois de atualizar): troca pelo novo
  const antigo = document.getElementById('fp-host');
  if (antigo) antigo.remove();

  let filaCache = [];
  let cidadaoAtual = null;
  let vivo = true;
  let ultimoCidadaoId = null; // { id, nomeTela, em }

  /* ---------------- aprendizado da API do PEC ----------------
   * A ponte (pec/ponte.js) avisa cada chamada que o PEC faz à API. Guardamos só as
   * chamadas de agenda/agendamento (o modelo da consulta), para depois repetir com outra data
   * ou outro paciente. Fica tudo neste computador. */
  const CABECALHOS_IGNORADOS = /^(content-length|cookie|host|origin|referer|accept-encoding|connection)$/i;

  function procurarChave(obj, re, prof) {
    if (!obj || typeof obj !== 'object' || prof > 4) return undefined;
    for (const [k, v] of Object.entries(obj)) {
      if (re.test(k) && (typeof v === 'string' || typeof v === 'number')) return v;
    }
    for (const v of Object.values(obj)) {
      const r = procurarChave(v, re, (prof || 0) + 1);
      if (r !== undefined) return r;
    }
    return undefined;
  }

  function chaveOp(op) {
    if (op.operationName) return op.operationName;
    let h = 0;
    for (const c of op.query || '') h = (h * 31 + c.charCodeAt(0)) | 0;
    return 'op_' + (h >>> 0).toString(36);
  }

  let filaGravacao = Promise.resolve();
  function guardarOperacao(op, url, cabecalhos) {
    filaGravacao = filaGravacao.then(async () => {
      try {
        const ops = await FP.lerChave(FP.CHAVE_OPS, {});
        const chave = chaveOp(op);
        const tipo = /^\s*mutation\b/.test(op.query) ? 'mutation' : 'query';
        const cab = {};
        Object.entries(cabecalhos || {}).forEach(([k, v]) => {
          if (!CABECALHOS_IGNORADOS.test(k)) cab[k] = v;
        });
        ops[chave] = {
          chave, tipo, operationName: op.operationName || '', query: op.query,
          variables: op.variables || {}, url, cabecalhos: cab,
          capturadoEm: new Date().toISOString(), vezes: ((ops[chave] && ops[chave].vezes) || 0) + 1
        };
        const nomes = Object.keys(ops);
        if (nomes.length > 60) {
          nomes.sort((a, b) => String(ops[a].capturadoEm).localeCompare(String(ops[b].capturadoEm)));
          nomes.slice(0, nomes.length - 60).forEach((n) => delete ops[n]);
        }
        await chrome.storage.local.set({ [FP.CHAVE_OPS]: ops });
      } catch (e) {
        vivo = false;
      }
    });
  }

  const ultimaGravacao = {};
  document.addEventListener('fp-ponte-captura', (ev) => {
    let d;
    try { d = JSON.parse(ev.detail); } catch (e) { return; }
    let corpo;
    try { corpo = JSON.parse(d.corpo); } catch (e) { return; }
    (Array.isArray(corpo) ? corpo : [corpo]).forEach((op) => {
      if (!op || typeof op.query !== 'string') return;
      const cid = procurarChave(op.variables, /^cidadaoId$/i, 0);
      if (cid != null) {
        const id = identificar();
        ultimoCidadaoId = { id: String(cid), nomeTela: id ? id.nome : '', em: Date.now() };
      }
      const texto = (op.operationName || '') + ' ' + op.query.slice(0, 600);
      if (!/agend/i.test(texto)) return;
      const chave = chaveOp(op);
      const ehMutacao = /^\s*mutation\b/.test(op.query);
      if (!ehMutacao && ultimaGravacao[chave] && Date.now() - ultimaGravacao[chave] < 20000) return;
      ultimaGravacao[chave] = Date.now();
      guardarOperacao(op, d.url, d.cabecalhos);
    });
  });

  /* Executa uma chamada na API do PEC usando o login desta aba */
  function executarNoPec(pedido) {
    return new Promise((resolve) => {
      const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2);
      const tempo = setTimeout(() => {
        document.removeEventListener('fp-ponte-resposta', ouvir);
        resolve({ ok: false, status: 0, erro: 'O PEC demorou demais para responder.' });
      }, 45000);
      function ouvir(ev) {
        let r;
        try { r = JSON.parse(ev.detail); } catch (e) { return; }
        if (r.id !== id) return;
        clearTimeout(tempo);
        document.removeEventListener('fp-ponte-resposta', ouvir);
        resolve(r);
      }
      document.addEventListener('fp-ponte-resposta', ouvir);
      document.dispatchEvent(new CustomEvent('fp-ponte-exec', { detail: JSON.stringify(Object.assign({ id }, pedido)) }));
    });
  }

  /* Código interno do cidadão no PEC (necessário para agendar) */
  function pecIdDaTela(nomeTela) {
    const m = location.pathname.match(/\/cidadao\/(\d+)/i) || location.href.match(/[?&]cidadaoId=(\d+)/i);
    if (m) return m[1];
    if (ultimoCidadaoId && nomeTela && FP.norm(ultimoCidadaoId.nomeTela) === FP.norm(nomeTela) && Date.now() - ultimoCidadaoId.em < 10 * 60000) {
      return ultimoCidadaoId.id;
    }
    return '';
  }

  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || window.top !== window) return false;
      if (msg.tipo === 'pec-status') {
        const id = identificar();
        sendResponse({ ok: true, url: location.href, cidadao: id ? id.nome : '' });
        return false;
      }
      if (msg.tipo === 'pec-gql') {
        executarNoPec({
          url: msg.url || new URL('/api/graphql', location.origin).href,
          operationName: msg.operationName, query: msg.query, variables: msg.variables, cabecalhos: msg.cabecalhos
        }).then(sendResponse);
        return true;
      }
      return false;
    });
  } catch (e) {
    vivo = false;
  }

  /* ---------------- leitura da tela do PEC ---------------- */
  function valorPorRotulo(rotulo) {
    const alvo = rotulo.toLowerCase();
    const todos = document.querySelectorAll('div, span, p, label');
    for (const el of todos) {
      if (el.children.length === 0 && el.textContent.trim().toLowerCase() === alvo) {
        const pai = el.parentElement;
        if (!pai) continue;
        const valor = pai.lastElementChild;
        if (valor && valor !== el) {
          const txt = valor.textContent.trim();
          if (txt && txt !== '-' && txt !== '—') return txt;
        }
      }
    }
    return '';
  }

  function textoPrincipal() {
    const raiz = document.querySelector('main') || document.body;
    return raiz ? (raiz.innerText || '').replace(/ /g, ' ') : '';
  }

  /* Identificação rápida (roda de tempos em tempos): só cabeçalho */
  function identificar() {
    const nomeEl =
      document.querySelector('[data-cy="CidadaoCabecalho.nome"]') ||
      document.querySelector('[data-cy$="Cabecalho.nome"]') ||
      document.querySelector('[data-cy*="idadao"][data-cy$=".nome"]');
    if (!nomeEl) return null;

    const copia = nomeEl.cloneNode(true);
    const sexoEl = copia.querySelector('[data-cy$=".sexo"]');
    const textoSexo = (sexoEl ? sexoEl.textContent : nomeEl.textContent) || '';
    if (sexoEl) sexoEl.remove();
    const nome = copia.textContent.split('|')[0].replace(/\s+/g, ' ').trim();
    if (!nome) return null;

    let sexo = '';
    if (/feminino/i.test(textoSexo)) sexo = 'Feminino';
    else if (/masculino/i.test(textoSexo)) sexo = 'Masculino';

    let nasc = '';
    let caixa = nomeEl;
    for (let i = 0; i < 8 && caixa && caixa.parentElement; i++) {
      caixa = caixa.parentElement;
      const m = (caixa.textContent || '').match(/Nasceu em\s*(\d{2}\/\d{2}\/\d{4})/i);
      if (m) {
        nasc = m[1];
        break;
      }
    }
    return { nome, sexo, nasc, caixa };
  }

  /* Leitura completa (só quando o botão é clicado) */
  function lerCidadaoCompleto() {
    const base = identificar();
    if (!base) return null;
    const txt = textoPrincipal();
    const cab = (base.caixa && base.caixa.textContent) || '';

    let nasc = base.nasc || valorPorRotulo('Data de nascimento');
    if (!nasc) {
      const m = txt.match(/Nasceu em\s*(\d{2}\/\d{2}\/\d{4})/i) || txt.match(/Data de nascimento\s*\n?\s*(\d{2}\/\d{2}\/\d{4})/i);
      if (m) nasc = m[1];
    }
    nasc = (nasc.match(/\d{2}\/\d{2}\/\d{4}/) || [''])[0];

    let cpf = valorPorRotulo('CPF');
    if (!cpf) {
      const m = (cab + '\n' + txt).match(/\bCPF[:\s]*\n?\s*(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})\b/);
      if (m) cpf = m[1];
    }

    let cns = valorPorRotulo('CNS');
    if (!cns) {
      const m = (cab + '\n' + txt).match(/\bCNS[:\s]*\n?\s*(\d{3}\s?\d{4}\s?\d{4}\s?\d{4})\b/);
      if (m) cns = m[1];
    }

    let telefone =
      valorPorRotulo('Telefone celular') ||
      valorPorRotulo('Telefone de contato') ||
      valorPorRotulo('Telefone') ||
      valorPorRotulo('Telefone residencial');
    if (!telefone) {
      const m = (cab + '\n' + txt).match(/Telefone[^\d\n]{0,25}\n?\s*(\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4})/i);
      if (m) telefone = m[1];
    }

    let mae = valorPorRotulo('Nome da mãe');
    if (!mae) {
      const m = cab.match(/Nome da m[ãa]e[:\s]+([^\n\r|]{3,60})/i);
      if (m) mae = m[1].replace(/\s+(?:CPF|CNS|Unidade|Telefone|Nasceu).*$/i, '').trim();
    }

    let sexo = base.sexo || valorPorRotulo('Sexo');
    return { nome: base.nome, nasc, sexo, cpf, cns, telefone, mae, pecId: pecIdDaTela(base.nome) };
  }

  /* ---------------- interface (isolada em Shadow DOM) ---------------- */
  const host = document.createElement('div');
  host.id = 'fp-host';
  host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;';
  const sombra = host.attachShadow({ mode: 'open' });
  sombra.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: "Segoe UI", system-ui, Arial, sans-serif; }
      .botao { display: none; align-items: center; gap: 8px; border: 0; cursor: pointer;
        background: #0f766e; color: #fff; font-size: 13px; font-weight: 600;
        padding: 10px 14px; border-radius: 999px; box-shadow: 0 4px 14px rgba(0,0,0,.25); }
      .botao.visivel { display: inline-flex; }
      .botao:hover { background: #0b5f59; }
      .botao.na-fila { background: #fff; color: #0f766e; border: 2px solid #0f766e; }
      .psi { font-size: 16px; line-height: 1; }
      .fundo { display: none; position: fixed; inset: 0; background: rgba(15,23,42,.45);
        align-items: center; justify-content: center; }
      .fundo.aberto { display: flex; }
      .caixa { width: min(560px, 94vw); max-height: 92vh; overflow: auto; background: #fff; color: #1d2939;
        border-radius: 14px; box-shadow: 0 20px 50px rgba(0,0,0,.35); }
      .topo { background: #0f766e; color: #fff; padding: 14px 18px; border-radius: 14px 14px 0 0;
        display: flex; justify-content: space-between; align-items: center; }
      .topo h2 { margin: 0; font-size: 16px; }
      .fechar { background: transparent; border: 0; color: #fff; font-size: 22px; cursor: pointer; line-height: 1; }
      .corpo { padding: 16px 18px; display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
      .campo { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #475467; }
      .campo.largo { grid-column: 1 / -1; }
      input, textarea { font-size: 14px; padding: 8px 10px; border: 1px solid #cfd4dc; border-radius: 8px; color: #1d2939; width: 100%; }
      textarea { min-height: 64px; resize: vertical; }
      input:focus, textarea:focus { outline: 2px solid #0f766e; outline-offset: 1px; }
      .prioridades { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
      .p { border: 2px solid #cfd4dc; background: #fff; border-radius: 10px; padding: 8px 2px; cursor: pointer; text-align: center; }
      .p b { display: block; font-size: 18px; }
      .p span { font-size: 11px; }
      .aviso { grid-column: 1 / -1; background: #fdeedc; color: #7a2e0e; border-radius: 8px; padding: 8px 10px; font-size: 13px; display: none; }
      .aviso.visivel { display: block; }
      .rodape { padding: 12px 18px 16px; display: flex; gap: 8px; justify-content: flex-end; }
      .acao { border: 0; border-radius: 8px; padding: 9px 16px; font-size: 14px; font-weight: 600; cursor: pointer; }
      .acao.sec { background: #eef1f4; color: #344054; }
      .acao.pri { background: #0f766e; color: #fff; }
      .acao[disabled] { opacity: .5; cursor: default; }
      .toast { display: none; position: fixed; right: 20px; bottom: 76px; background: #1d2939; color: #fff;
        padding: 10px 14px; border-radius: 10px; font-size: 13px; box-shadow: 0 6px 18px rgba(0,0,0,.3); }
      .toast.visivel { display: block; }
      .toast a { color: #8be0d6; cursor: pointer; text-decoration: underline; margin-left: 8px; }
    </style>
    <button class="botao" type="button"><span class="psi">Ψ</span><span class="rotulo">Fila Psicologia</span></button>
    <div class="toast"></div>
    <div class="fundo">
      <div class="caixa" role="dialog" aria-label="Encaminhar para a fila da Psicologia">
        <div class="topo"><h2>Colocar na fila da Psicologia</h2><button class="fechar" type="button" aria-label="Fechar">&times;</button></div>
        <div class="corpo">
          <div class="aviso"></div>
          <label class="campo largo">Nome<input name="nome"></label>
          <label class="campo">Data de nascimento<input name="nasc" placeholder="dd/mm/aaaa"></label>
          <label class="campo">Telefone<input name="telefone"></label>
          <label class="campo">CPF<input name="cpf"></label>
          <label class="campo">CNS<input name="cns"></label>
          <div class="campo largo">Prioridade (5 = mais urgente)<div class="prioridades"></div></div>
          <label class="campo">Encaminhado por<input name="origem" placeholder="Ex.: Dra. Ana, Equipe 2, escola"></label>
          <label class="campo">Data do encaminhamento<input name="dataEncaminhamento" type="date"></label>
          <label class="campo largo">Motivo / queixa<textarea name="motivo"></textarea></label>
        </div>
        <div class="rodape">
          <button class="acao sec" type="button" data-acao="cancelar">Cancelar</button>
          <button class="acao pri" type="button" data-acao="salvar">Colocar na fila</button>
        </div>
      </div>
    </div>`;
  document.documentElement.appendChild(host);

  const $ = (s) => sombra.querySelector(s);
  const botao = $('.botao');
  const rotulo = $('.rotulo');
  const fundo = $('.fundo');
  const aviso = $('.aviso');
  const toast = $('.toast');
  const caixaPrioridades = $('.prioridades');
  const campo = (n) => sombra.querySelector('[name="' + n + '"]');
  let prioridadeEscolhida = 3;
  let extras = { sexo: '', mae: '', pecId: '' };

  [1, 2, 3, 4, 5].forEach((n) => {
    const p = FP.PRIORIDADES[n];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'p';
    b.dataset.n = String(n);
    const num = document.createElement('b');
    num.textContent = String(n);
    const nome = document.createElement('span');
    nome.textContent = p.nome;
    b.append(num, nome);
    b.addEventListener('click', () => marcarPrioridade(n));
    caixaPrioridades.appendChild(b);
  });

  function marcarPrioridade(n) {
    prioridadeEscolhida = n;
    caixaPrioridades.querySelectorAll('.p').forEach((b) => {
      const sel = Number(b.dataset.n) === n;
      const p = FP.PRIORIDADES[Number(b.dataset.n)];
      b.style.borderColor = sel ? p.cor : '#cfd4dc';
      b.style.background = sel ? p.fundo : '#fff';
      b.style.color = sel ? p.cor : '#344054';
    });
  }

  function mostrarToast(texto, comLink) {
    toast.textContent = texto;
    if (comLink) {
      const a = document.createElement('a');
      a.textContent = 'Abrir a fila';
      a.addEventListener('click', abrirPainel);
      toast.appendChild(a);
    }
    toast.classList.add('visivel');
    setTimeout(() => toast.classList.remove('visivel'), 6000);
  }

  async function abrirPainel() {
    try {
      await chrome.runtime.sendMessage({ tipo: 'abrir-painel' });
    } catch (e) {
      mostrarToast('Recarregue a página do PEC (F5) para usar a extensão.');
    }
  }

  function abrirFormulario() {
    const d = lerCidadaoCompleto();
    if (!d) {
      mostrarToast('Não encontrei um cidadão aberto nesta tela.');
      return;
    }
    const jaAberto = FP.acharAberto(filaCache, d.nome, d.nasc);
    if (jaAberto) {
      aviso.textContent =
        'Este paciente já está ' +
        (jaAberto.status === 'aguardando' ? 'na fila' : 'em acompanhamento') +
        ' (prioridade ' + jaAberto.prioridade + '). Salvar aqui vai criar um novo encaminhamento.';
      aviso.classList.add('visivel');
    } else {
      aviso.classList.remove('visivel');
    }
    campo('nome').value = d.nome;
    campo('nasc').value = d.nasc;
    campo('telefone').value = d.telefone;
    campo('cpf').value = d.cpf;
    campo('cns').value = d.cns;
    campo('origem').value = '';
    campo('motivo').value = '';
    campo('dataEncaminhamento').value = FP.hojeISO();
    extras = { sexo: d.sexo, mae: d.mae, pecId: d.pecId };
    marcarPrioridade(3);
    fundo.classList.add('aberto');
    campo('motivo').focus();
  }

  function fecharFormulario() {
    fundo.classList.remove('aberto');
  }

  async function salvar() {
    const nome = campo('nome').value.trim();
    if (!nome) {
      campo('nome').focus();
      return;
    }
    const btn = sombra.querySelector('[data-acao="salvar"]');
    btn.disabled = true;
    try {
      await FP.adicionar({
        nome,
        nasc: campo('nasc').value,
        telefone: campo('telefone').value,
        cpf: campo('cpf').value,
        cns: campo('cns').value,
        sexo: extras.sexo,
        mae: extras.mae,
        pecId: extras.pecId,
        prioridade: prioridadeEscolhida,
        origem: campo('origem').value,
        motivo: campo('motivo').value,
        dataEncaminhamento: campo('dataEncaminhamento').value || FP.hojeISO()
      });
      fecharFormulario();
      mostrarToast('Paciente colocado na fila (prioridade ' + prioridadeEscolhida + ').', true);
    } catch (e) {
      mostrarToast('Não foi possível salvar. Recarregue a página do PEC (F5) e tente de novo.');
    } finally {
      btn.disabled = false;
    }
  }

  botao.addEventListener('click', abrirFormulario);
  $('.fechar').addEventListener('click', fecharFormulario);
  sombra.querySelector('[data-acao="cancelar"]').addEventListener('click', fecharFormulario);
  sombra.querySelector('[data-acao="salvar"]').addEventListener('click', salvar);
  fundo.addEventListener('click', (e) => {
    if (e.target === fundo) fecharFormulario();
  });
  // Impede que os atalhos de teclado do PEC disparem enquanto se digita no formulário
  ['keydown', 'keyup', 'keypress'].forEach((tipo) => {
    fundo.addEventListener(tipo, (e) => {
      e.stopPropagation();
      if (tipo === 'keydown' && e.key === 'Escape') fecharFormulario();
    });
  });

  /* ---------------- acompanha a navegação do PEC (SPA) ---------------- */
  function atualizarBotao() {
    const id = identificar();
    cidadaoAtual = id;
    if (!id) {
      botao.classList.remove('visivel');
      return;
    }
    const aberto = FP.acharAberto(filaCache, id.nome, id.nasc);
    if (aberto && !aberto.pecId) {
      const pecId = pecIdDaTela(id.nome);
      if (pecId) {
        aberto.pecId = pecId; // evita gravar duas vezes enquanto salva
        FP.atualizar(aberto.id, { pecId }).catch(() => {});
      }
    }
    botao.classList.add('visivel');
    botao.classList.toggle('na-fila', !!aberto);
    rotulo.textContent = aberto
      ? (aberto.status === 'aguardando' ? 'Na fila da Psicologia · P' : 'Em acompanhamento · P') + aberto.prioridade
      : 'Colocar na fila da Psicologia';
  }

  async function recarregarFila() {
    try {
      filaCache = await FP.listar();
    } catch (e) {
      vivo = false; // extensão foi recarregada; esta página precisa de F5
    }
    atualizarBotao();
  }

  try {
    chrome.storage.onChanged.addListener((mudancas, area) => {
      if (area === 'local' && mudancas[FP.CHAVE]) {
        filaCache = mudancas[FP.CHAVE].newValue || [];
        atualizarBotao();
      }
    });
  } catch (e) {
    vivo = false;
  }

  recarregarFila();
  const relogio = setInterval(() => {
    if (!vivo) {
      clearInterval(relogio);
      host.remove();
      return;
    }
    if (!fundo.classList.contains('aberto')) atualizarBotao();
  }, 1200);
})();
