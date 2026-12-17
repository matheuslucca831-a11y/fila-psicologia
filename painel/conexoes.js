/* Janelas "Nuvem" e "Conexão com o PEC" e o indicador da nuvem no topo. */
var CONEXOES = (function () {
  const $ = (s) => document.querySelector(s);
  const P = () => window.PAINEL;

  async function pedir(tipo, extra) {
    const r = await chrome.runtime.sendMessage(Object.assign({ tipo }, extra || {}));
    if (!r) throw new Error('A extensão não respondeu. Feche e abra esta tela de novo.');
    if (!r.ok) throw new Error(r.erro);
    return r.resultado;
  }

  /* ---------------- indicador no topo ---------------- */
  async function desenharChip() {
    const cfg = await FP.lerChave(FP.CHAVE_NUVEM, {});
    const bola = $('#bola-nuvem');
    const txt = $('#texto-nuvem');
    if (!cfg.ativa) {
      bola.className = 'bola cinza';
      txt.textContent = 'Ligar nuvem';
    } else if (cfg.erro) {
      bola.className = 'bola vermelha';
      txt.textContent = /entrar de novo/i.test(cfg.erro) ? 'Nuvem: entrar de novo' : 'Nuvem com erro';
    } else {
      bola.className = 'bola azul';
      txt.textContent = cfg.ultimaSync ? 'Nuvem · ' + FP.horaBR(Date.parse(cfg.ultimaSync)) : 'Nuvem ligada';
    }
  }

  /* ---------------- janela da nuvem ---------------- */
  let etapaNuvem = 'entrar'; // entrar | senha | ligada | sem-config
  let existeNaNuvem = false;

  function msgNuvem(texto, tipo) {
    const m = $('#nuvem-msg');
    m.textContent = texto || '';
    m.className = 'resultado ' + (tipo || '');
    m.hidden = !texto;
  }

  async function mostrarEtapa(etapa) {
    etapaNuvem = etapa;
    const cfg = await FP.lerChave(FP.CHAVE_NUVEM, {});
    $('#nuvem-desligada').hidden = !(etapa === 'entrar' || etapa === 'sem-config');
    $('#nuvem-suporte').hidden = etapa !== 'sem-config';
    $('#nuvem-senha').hidden = etapa !== 'senha';
    $('#nuvem-ligada').hidden = etapa !== 'ligada';
    $('#nuvem-desconectar').hidden = etapa !== 'ligada';
    const ok = $('#nuvem-ok');
    ok.hidden = etapa === 'sem-config';
    ok.disabled = false;
    if (etapa === 'entrar') ok.textContent = 'Entrar com a conta Google';
    if (etapa === 'senha') {
      ok.textContent = 'Salvar senha e sincronizar';
      $('#nuvem-conta').textContent = existeNaNuvem
        ? 'Conta ' + cfg.email + ': já existe uma fila salva nesta conta. Digite a mesma senha usada no outro computador.'
        : 'Conta ' + cfg.email + ': crie uma senha para trancar a fila. Anote em local seguro.';
      $('#nuvem-confirma').hidden = existeNaNuvem;
      $('#form-nuvem').elements.senha.focus();
    }
    if (etapa === 'ligada') {
      const entrarDeNovo = /entrar de novo/i.test(cfg.erro || '');
      ok.textContent = entrarDeNovo ? 'Entrar de novo' : 'Sincronizar agora';
      $('#nuvem-estado').textContent = 'Ligada na conta ' + (cfg.email || '?') + '. ' +
        (cfg.ultimaSync ? 'Última sincronização: ' + FP.isoParaBR(cfg.ultimaSync) + ' às ' + FP.horaBR(Date.parse(cfg.ultimaSync)) + '.' : 'Ainda não sincronizou.') +
        ' A fila é enviada sozinha meio minuto depois de cada mudança e a cada 15 minutos.';
      if (cfg.erro) msgNuvem(cfg.erro, 'erro');
    }
    if (etapa === 'sem-config') {
      msgNuvem('A nuvem ainda não foi ativada nesta instalação. Peça ao suporte para ativar (leva 1 minuto); depois disso é só clicar em “Entrar com a conta Google”.', 'erro');
      $('#nuvem-redirect').textContent = chrome.identity.getRedirectURL();
    }
  }

  async function abrirNuvem() {
    const f = $('#form-nuvem');
    f.reset();
    msgNuvem('');
    const cfg = await FP.lerChave(FP.CHAVE_NUVEM, {});
    await mostrarEtapa(!(await FP.idClienteGoogle()) ? 'sem-config' : cfg.ativa ? 'ligada' : 'entrar');
    if (!$('#dlg-nuvem').open) $('#dlg-nuvem').showModal();
  }

  async function acaoNuvem(ev) {
    ev.preventDefault();
    const f = $('#form-nuvem');
    const ok = $('#nuvem-ok');
    ok.disabled = true;
    msgNuvem('Aguarde…');
    try {
      if (etapaNuvem === 'entrar') {
        const r = await pedir('nuvem-entrar');
        existeNaNuvem = r.existe;
        msgNuvem('');
        await mostrarEtapa('senha');
      } else if (etapaNuvem === 'senha') {
        const senha = f.elements.senha.value;
        if (senha.length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
        if (!existeNaNuvem && senha !== f.elements.senha2.value) throw new Error('As duas senhas não são iguais.');
        msgNuvem('Trancando e enviando a fila…');
        const r = await pedir('nuvem-senha', { senha });
        f.reset();
        await mostrarEtapa('ligada');
        msgNuvem('Pronto. ' + (r && r.baixou ? 'A fila da nuvem foi juntada com a deste computador.' : 'A fila foi guardada na nuvem.'), 'ok');
      } else if (etapaNuvem === 'ligada') {
        const cfg = await FP.lerChave(FP.CHAVE_NUVEM, {});
        if (/entrar de novo/i.test(cfg.erro || '')) await pedir('nuvem-entrar');
        await pedir('nuvem-sincronizar');
        await mostrarEtapa('ligada');
        msgNuvem('Sincronizado.', 'ok');
      }
    } catch (e) {
      msgNuvem(e.message, 'erro');
    } finally {
      ok.disabled = false;
      desenharChip();
    }
  }

  /* ---------------- janela do PEC ---------------- */
  function msgPec(texto, tipo) {
    const m = $('#pec-msg');
    m.textContent = texto || '';
    m.className = 'resultado ' + (tipo || '');
    m.hidden = !texto;
  }

  function descreverOp(o) {
    return (o.operationName || o.chave) + ' · visto em ' + FP.isoParaBR(o.capturadoEm) + ' ' + FP.horaBR(Date.parse(o.capturadoEm));
  }

  async function desenharPec() {
    const h = P().h;
    const { ops, agenda, agendar } = await PEC.escolhidas();
    const escolha = await FP.lerChave(FP.CHAVE_ESCOLHA, {});
    let abaTxt;
    try {
      const aba = await PEC.abaDoPec();
      abaTxt = ['ok', 'PEC aberto e conectado (' + new URL(aba.url).pathname + ')'];
    } catch (e) {
      abaTxt = ['falta', e.message];
    }
    const linha = ([estado, texto]) => h('div', { class: 'pec-linha ' + estado }, h('span', { class: 'marca' }, estado === 'ok' ? '✔' : '!'), texto);
    $('#pec-estado').replaceChildren(
      linha(abaTxt),
      linha(agenda ? ['ok', 'Leitura da agenda aprendida: ' + descreverOp(agenda)] : ['falta', 'Leitura da agenda: abra a sua Agenda no PEC uma vez.']),
      linha(agendar ? ['ok', 'Agendamento aprendido: ' + descreverOp(agendar)] : ['falta', 'Agendamento: faça um agendamento pelo PEC uma vez.'])
    );
    const preencher = (sel, tipo, atual, sugestao) => {
      sel.replaceChildren(h('option', { value: '' }, 'Automático' + (sugestao ? ' (' + (sugestao.operationName || sugestao.chave) + ')' : ' (nenhuma ainda)')));
      ops.filter((o) => o.tipo === tipo).forEach((o) => {
        const opt = h('option', { value: o.chave }, descreverOp(o));
        if (o.chave === atual) opt.selected = true;
        sel.appendChild(opt);
      });
    };
    preencher($('#pec-op-agenda'), 'query', escolha.agenda, escolha.agenda ? null : agenda);
    preencher($('#pec-op-agendar'), 'mutation', escolha.agendar, escolha.agendar ? null : agendar);
  }

  async function abrirPec() {
    msgPec('');
    $('#pec-estado').textContent = 'Verificando…';
    $('#dlg-pec').showModal();
    await desenharPec();
  }

  async function gravarEscolha(campo, valor) {
    const escolha = await FP.lerChave(FP.CHAVE_ESCOLHA, {});
    if (valor) escolha[campo] = valor; else delete escolha[campo];
    await chrome.storage.local.set({ [FP.CHAVE_ESCOLHA]: escolha });
    await desenharPec();
  }

  async function testar() {
    msgPec('Lendo a agenda de hoje no PEC…');
    try {
      const itens = await PEC.lerDia(FP.hojeISO());
      msgPec(itens.length
        ? P().plural(itens.length, 'agendamento lido', 'agendamentos lidos') + ' hoje. Primeiros: ' + itens.slice(0, 3).map((a) => FP.horaBR(a.inicio) + ' ' + a.nome).join(' · ')
        : 'A leitura funcionou, mas não há agendamentos hoje (ou a chamada escolhida não traz os agendamentos). Confira na aba Agenda outro dia.', 'ok');
    } catch (e) {
      msgPec(e.message, 'erro');
    }
  }

  async function exportarDiagnostico() {
    msgPec('Gerando o diagnóstico…');
    try {
      const d = await PEC.diagnostico();
      P().baixar('diagnostico-pec-fila-psicologia-' + FP.hojeISO() + '.json', JSON.stringify(d, null, 2), 'application/json');
      msgPec('Arquivo salvo em Downloads. Ele traz o formato das chamadas do PEC, com nomes, documentos e telefones trocados por marcadores; pode ser enviado a quem dá suporte à extensão.', 'ok');
    } catch (e) {
      msgPec(e.message, 'erro');
    }
  }

  async function esquecer() {
    const ok = await P().confirmar('Esquecer o que aprendeu do PEC', 'A extensão vai precisar ver de novo a agenda e um agendamento feitos pelo PEC. A fila não é afetada.', 'Esquecer');
    if (!ok) return;
    await chrome.storage.local.remove([FP.CHAVE_OPS, FP.CHAVE_ESCOLHA]);
    if (!$('#dlg-pec').open) $('#dlg-pec').showModal();
    await desenharPec();
    msgPec('Pronto. Abra a agenda e faça um agendamento no PEC para ensinar de novo.', 'ok');
  }

  function montar() {
    $('#btn-nuvem').addEventListener('click', abrirNuvem);
    $('#form-nuvem').addEventListener('submit', acaoNuvem);
    $('#nuvem-fechar').addEventListener('click', () => $('#dlg-nuvem').close());
    $('#nuvem-desconectar').addEventListener('click', async () => {
      $('#dlg-nuvem').close();
      const ok = await P().confirmar('Desconectar da nuvem', 'A fila continua neste computador e a cópia continua na conta Google, mas este computador para de sincronizar.', 'Desconectar');
      if (!ok) return;
      await pedir('nuvem-desconectar');
      P().avisar('Nuvem desconectada neste computador.');
      desenharChip();
    });
    $('#nuvem-copiar').addEventListener('click', async () => {
      await navigator.clipboard.writeText(chrome.identity.getRedirectURL());
      P().avisar('Endereço copiado.');
    });
    $('#nuvem-ativar').addEventListener('click', async () => {
      const id = $('#nuvem-idcliente').value.trim();
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) {
        msgNuvem('Esse não parece um ID do cliente do Google. Ele termina em .apps.googleusercontent.com.', 'erro');
        return;
      }
      await chrome.storage.local.set({ fp_google_client_id: id });
      msgNuvem('');
      await mostrarEtapa('entrar');
      desenharChip();
    });
    $('#btn-pec').addEventListener('click', abrirPec);
    $('#pec-op-agenda').addEventListener('change', (e) => gravarEscolha('agenda', e.target.value));
    $('#pec-op-agendar').addEventListener('change', (e) => gravarEscolha('agendar', e.target.value));
    $('#pec-testar').addEventListener('click', testar);
    $('#pec-diagnostico').addEventListener('click', exportarDiagnostico);
    $('#pec-esquecer').addEventListener('click', () => { $('#dlg-pec').close(); esquecer(); });
    chrome.storage.onChanged.addListener((m, area) => {
      if (area === 'local' && m[FP.CHAVE_NUVEM]) desenharChip();
      if (area === 'local' && m[FP.CHAVE_OPS] && $('#dlg-pec').open) desenharPec();
    });
    desenharChip();
    setInterval(desenharChip, 60000);
  }

  montar();
  return { abrirNuvem };
})();
