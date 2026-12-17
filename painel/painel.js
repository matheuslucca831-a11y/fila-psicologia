/* Tela da fila: lista, prioridades, acompanhamento, encerramento, backup. */
(function () {
  const $ = (s) => document.querySelector(s);
  const DIAS_ESPERA_LONGA = 30;
  const DIAS_LEMBRETE_BACKUP = 7;

  let fila = [];
  let agendaCache = {};
  let aba = 'aguardando';
  let editandoId = null;
  let pecIdNovo = '';
  let encerrandoId = null;
  let prioridadeForm = 3;

  /* ---------------- utilidades ---------------- */
  function h(tag, attrs, ...filhos) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') el.style.cssText = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const f of filhos.flat()) {
      if (f == null || f === false) continue;
      el.append(f.nodeType ? f : document.createTextNode(String(f)));
    }
    return el;
  }

  let relogioToast = null;
  function avisar(texto) {
    const t = $('#toast');
    t.textContent = texto;
    t.classList.add('visivel');
    clearTimeout(relogioToast);
    relogioToast = setTimeout(() => t.classList.remove('visivel'), 3500);
  }

  function confirmar(titulo, texto, rotuloSim) {
    return new Promise((resolve) => {
      const d = $('#dlg-confirma');
      $('#confirma-titulo').textContent = titulo;
      $('#confirma-texto').textContent = texto;
      $('#confirma-sim').textContent = rotuloSim || 'Confirmar';
      d.returnValue = 'nao';
      d.addEventListener('close', () => resolve(d.returnValue === 'sim'), { once: true });
      d.showModal();
    });
  }

  function plural(n, um, varios) {
    return n + ' ' + (n === 1 ? um : varios);
  }

  function baixar(nome, conteudo, tipo) {
    const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    const a = h('a', { href: url, download: nome });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function dataBaseEspera(x) {
    return x.dataEncaminhamento || (x.criadoEm || '').slice(0, 10);
  }

  /* ---------------- ordenação e filtros ---------------- */
  function ordenar(lista) {
    const ordem = $('#ordem').value;
    const copia = lista.slice();
    if (aba === 'encerrado') {
      copia.sort((a, b) => String(b.encerradoEm).localeCompare(String(a.encerradoEm)));
      return copia;
    }
    const porAntigo = (a, b) => String(dataBaseEspera(a)).localeCompare(String(dataBaseEspera(b)));
    if (ordem === 'nome') copia.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    else if (ordem === 'antigo') copia.sort(porAntigo);
    else copia.sort((a, b) => b.prioridade - a.prioridade || porAntigo(a, b));
    return copia;
  }

  function filtrar(lista) {
    const termo = FP.norm($('#busca').value);
    const digitos = termo.replace(/\D/g, '');
    const pri = $('#filtro-prioridade').value;
    return lista.filter((x) => {
      if (pri && String(x.prioridade) !== pri) return false;
      if (!termo) return true;
      const texto = FP.norm([x.nome, x.motivo, x.origem, x.obs, x.mae].join(' '));
      if (texto.includes(termo)) return true;
      if (digitos.length >= 3) {
        const nums = [x.cpf, x.cns, x.telefone, x.nasc].map((v) => String(v || '').replace(/\D/g, '')).join(' ');
        if (nums.includes(digitos)) return true;
      }
      return false;
    });
  }

  /* ---------------- desenho ---------------- */
  function desenharResumo() {
    const ag = fila.filter((x) => x.status === 'aguardando');
    const ac = fila.filter((x) => x.status === 'acompanhamento');
    const en = fila.filter((x) => x.status === 'encerrado');
    $('#n-aguardando').textContent = ag.length;
    $('#n-acompanhamento').textContent = ac.length;
    $('#n-encerrado').textContent = en.length;

    const urgentes = ag.filter((x) => x.prioridade >= 4).length;
    const esperas = ag.map((x) => FP.diasDesde(dataBaseEspera(x))).filter((n) => n != null);
    const media = esperas.length ? Math.round(esperas.reduce((a, b) => a + b, 0) / esperas.length) : 0;
    const maior = esperas.length ? Math.max(...esperas) : 0;

    const cartao = (n, t, alerta) => h('div', { class: 'cartao' + (alerta ? ' alerta' : '') }, h('div', { class: 'n' }, n), h('div', { class: 't' }, t));
    $('#resumo').replaceChildren(
      cartao(ag.length, 'Aguardando na fila'),
      cartao(urgentes, 'Aguardando com prioridade 4 ou 5', urgentes > 0),
      cartao(ac.length, 'Em acompanhamento'),
      cartao(media + ' d', 'Espera média na fila'),
      cartao(maior + ' d', 'Maior espera na fila', maior >= DIAS_ESPERA_LONGA)
    );
  }

  function seletorPrioridade(x) {
    const sel = h('select', { 'aria-label': 'Prioridade', title: 'Mudar prioridade' });
    [5, 4, 3, 2, 1].forEach((n) => {
      const o = h('option', { value: n }, 'Prioridade ' + n + ' · ' + FP.PRIORIDADES[n].nome);
      if (n === x.prioridade) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', async () => {
      const nova = Number(sel.value);
      await FP.atualizar(x.id, { prioridade: nova }, 'Prioridade alterada de ' + x.prioridade + ' para ' + nova);
      avisar('Prioridade atualizada.');
    });
    return sel;
  }

  /* Próxima sessão do paciente na agenda do PEC (a partir do que já foi lido) */
  function proximaSessao(x) {
    const hoje = FP.hojeISO();
    const agora = Date.now();
    let achada = null;
    let diasLidos = 0;
    Object.keys(agendaCache).sort().forEach((dia) => {
      if (dia < hoje) return;
      diasLidos++;
      if (achada) return;
      const it = (agendaCache[dia].itens || []).find((a) =>
        a.inicio >= agora - 3600000 && ((x.pecId && a.cidadaoId === x.pecId) || FP.mesmoPaciente(a.nome, a.nasc, x.nome, x.nasc)));
      if (it) achada = it;
    });
    return { achada, diasLidos };
  }

  function desenharItem(x, posicao) {
    const p = FP.PRIORIDADES[x.prioridade] || FP.PRIORIDADES[3];
    const anos = FP.idade(x.nasc);
    const dias = FP.diasDesde(dataBaseEspera(x));

    const identificacao = [
      x.nasc ? 'Nasc. ' + x.nasc + (anos != null ? ' (' + plural(anos, 'ano', 'anos') + ')' : '') : null,
      x.telefone ? 'Tel. ' + x.telefone : null,
      x.cpf ? 'CPF ' + x.cpf : null,
      x.cns ? 'CNS ' + x.cns : null
    ].filter(Boolean).join('  ·  ');

    let situacao;
    if (x.status === 'aguardando') {
      situacao = h('span', { class: 'espera' + (dias != null && dias >= DIAS_ESPERA_LONGA ? ' longa' : '') },
        dias == null ? 'Aguardando' : dias === 0 ? 'Entrou hoje' : 'Aguardando há ' + plural(dias, 'dia', 'dias'));
    } else if (x.status === 'acompanhamento') {
      const d = FP.diasDesde(x.inicioEm);
      situacao = h('span', { class: 'espera' }, 'Em acompanhamento desde ' + FP.isoParaBR(x.inicioEm) + (d != null ? ' (' + plural(d, 'dia', 'dias') + ')' : ''));
    } else {
      situacao = h('span', { class: 'espera' }, (x.desfecho || 'Encerrado') + ' em ' + FP.isoParaBR(x.encerradoEm));
    }

    let linhaSessao = null;
    if (x.status !== 'encerrado') {
      const ps = proximaSessao(x);
      if (ps.achada) {
        const d = new Date(ps.achada.inicio);
        linhaSessao = h('div', { class: 'sessao' }, '📅 Próxima sessão no PEC: ', h('b', null, FP.isoParaBR(FP.hojeISO(d)) + ' às ' + FP.horaBR(ps.achada.inicio)),
          ps.achada.situacao ? ' · ' + ps.achada.situacao : '');
      } else if (x.status === 'acompanhamento' && ps.diasLidos >= 5) {
        linhaSessao = h('div', { class: 'sessao falta' }, 'Sem sessão marcada nos dias já lidos da agenda do PEC');
      }
    }

    const meio = h('div', null,
      h('div', { class: 'nome' }, x.nome),
      identificacao ? h('div', { class: 'linha' }, identificacao) : null,
      h('div', { class: 'linha' },
        situacao,
        'Encaminhado em ', h('b', null, FP.isoParaBR(x.dataEncaminhamento) || '—'),
        x.origem ? [' por ', h('b', null, x.origem)] : null
      ),
      linhaSessao,
      x.motivo ? h('div', { class: 'motivo' }, x.motivo) : null,
      x.obs ? h('div', { class: 'obs' }, 'Obs.: ' + x.obs) : null
    );
    const btnAgendar = h('button', { class: 'btn', type: 'button', onclick: () => window.AGENDA && AGENDA.abrirAgendar(x) }, '📅 Agendar no PEC');

    const lado = h('div', { class: 'lado' });
    const btnEditar = h('button', { class: 'btn', type: 'button', onclick: () => abrirFormulario(x) }, 'Editar');
    const btnExcluir = h('button', { class: 'btn texto-perigo', type: 'button', onclick: () => excluir(x) }, 'Excluir');

    if (x.status === 'aguardando') {
      lado.append(
        h('button', { class: 'btn pri', type: 'button', onclick: () => iniciar(x) }, 'Iniciar acompanhamento'),
        btnAgendar,
        seletorPrioridade(x),
        h('div', { class: 'mini' }, btnEditar, h('button', { class: 'btn', type: 'button', onclick: () => abrirEncerrar(x) }, 'Encerrar')),
        btnExcluir
      );
    } else if (x.status === 'acompanhamento') {
      lado.append(
        h('button', { class: 'btn pri', type: 'button', onclick: () => abrirEncerrar(x) }, 'Encerrar / dar alta'),
        btnAgendar,
        h('div', { class: 'mini' }, btnEditar, h('button', { class: 'btn', type: 'button', onclick: () => voltarFila(x) }, 'Voltar à fila'))
      );
    } else {
      lado.append(
        h('button', { class: 'btn', type: 'button', onclick: () => voltarFila(x) }, 'Reabrir (voltar à fila)'),
        h('div', { class: 'mini' }, btnEditar, btnExcluir)
      );
    }

    return h('article', { class: 'item', style: 'border-left-color:' + p.cor },
      h('div', null,
        h('div', { class: 'selo', style: 'background:' + p.fundo + ';color:' + p.cor }, h('b', null, x.prioridade), h('span', null, p.nome)),
        posicao ? h('div', { class: 'posicao' }, posicao + 'º da fila') : null
      ),
      meio,
      lado
    );
  }

  function desenharLista() {
    const daAba = fila.filter((x) => x.status === aba);
    const visiveis = ordenar(filtrar(daAba));
    const lista = $('#lista');
    if (!visiveis.length) {
      const textos = {
        aguardando: 'Ninguém aguardando. Abra um cidadão no e-SUS PEC e clique em “Colocar na fila da Psicologia”, ou use “+ Novo encaminhamento”.',
        acompanhamento: 'Nenhum paciente em acompanhamento. Use “Iniciar acompanhamento” em alguém da fila.',
        encerrado: 'Nenhum encaminhamento encerrado ainda.'
      };
      lista.replaceChildren(h('div', { class: 'vazio' }, daAba.length ? 'Nada encontrado com esse filtro.' : textos[aba]));
      return;
    }
    const mostraPosicao = aba === 'aguardando' && $('#ordem').value === 'prioridade' && !$('#busca').value && !$('#filtro-prioridade').value;
    lista.replaceChildren(...visiveis.map((x, i) => desenharItem(x, mostraPosicao ? i + 1 : 0)));
  }

  async function desenharFaixaBackup() {
    const meta = await FP.lerMeta();
    const nuvem = await FP.lerChave(FP.CHAVE_NUVEM, {});
    const faixa = $('#faixa-backup');
    if (!fila.length || nuvem.ativa) {
      faixa.hidden = true;
      return;
    }
    if (await FP.idClienteGoogle()) {
      $('#texto-backup').textContent = 'A fila está guardada só neste computador. Ligue a cópia criptografada no seu Google Drive para não perder nada se o PC for trocado.';
      $('#btn-faixa').textContent = 'Ligar a nuvem';
      faixa.hidden = false;
      return;
    }
    $('#btn-faixa').textContent = 'Ligar a nuvem';
    const dias = meta.ultimoBackup ? FP.diasDesde(meta.ultimoBackup.slice(0, 10)) : null;
    if (dias != null && dias < DIAS_LEMBRETE_BACKUP) {
      faixa.hidden = true;
      return;
    }
    $('#texto-backup').textContent = dias == null
      ? 'A fila fica guardada só neste computador. Faça um backup para não perder os dados se a extensão for removida ou o PC for trocado.'
      : 'Último backup há ' + plural(dias, 'dia', 'dias') + '. Vale salvar um novo.';
    faixa.hidden = false;
  }

  function desenharTudo() {
    desenharResumo();
    if (aba !== 'agenda') desenharLista();
    desenharFaixaBackup();
  }

  /* ---------------- ações ---------------- */
  async function iniciar(x) {
    await FP.atualizar(x.id, { status: 'acompanhamento', inicioEm: FP.hojeISO() }, 'Acompanhamento iniciado');
    avisar(x.nome + ' passou para Em acompanhamento.');
  }

  async function voltarFila(x) {
    const ok = await confirmar('Voltar à fila', x.nome + ' volta para a lista de espera, mantendo a prioridade ' + x.prioridade + '.', 'Voltar à fila');
    if (!ok) return;
    await FP.atualizar(x.id, { status: 'aguardando', inicioEm: '', encerradoEm: '', desfecho: '' }, 'Voltou para a fila');
    avisar(x.nome + ' voltou para a fila.');
  }

  async function excluir(x) {
    const ok = await confirmar('Excluir encaminhamento', 'Apagar de vez o encaminhamento de ' + x.nome + '? Isso não pode ser desfeito. Para apenas tirar da fila mantendo o histórico, use “Encerrar”.', 'Excluir');
    if (!ok) return;
    await FP.remover(x.id);
    avisar('Encaminhamento excluído.');
  }

  /* formulário */
  function marcarPrioridadeForm(n) {
    prioridadeForm = n;
    document.querySelectorAll('#form-prioridades button').forEach((b) => {
      const num = Number(b.dataset.n);
      const p = FP.PRIORIDADES[num];
      const sel = num === n;
      b.style.borderColor = sel ? p.cor : '#cfd4dc';
      b.style.background = sel ? p.fundo : '#fff';
      b.style.color = sel ? p.cor : '#344054';
    });
  }

  function abrirFormulario(x) {
    const f = $('#form');
    f.reset();
    editandoId = x && x.id ? x.id : null;
    pecIdNovo = x && !x.id ? x.pecId || '' : '';
    $('#form-titulo').textContent = editandoId ? 'Editar encaminhamento' : 'Novo encaminhamento';
    const dados = Object.assign({ dataEncaminhamento: FP.hojeISO(), prioridade: 3 }, x || {});
    ['nome', 'nasc', 'telefone', 'cpf', 'cns', 'mae', 'origem', 'dataEncaminhamento', 'motivo', 'obs'].forEach((n) => {
      f.elements[n].value = dados[n] || '';
    });
    marcarPrioridadeForm(dados.prioridade || 3);
    $('#dlg-form').showModal();
    f.elements.nome.focus();
  }

  function mascararData(input) {
    const d = input.value.replace(/\D/g, '').slice(0, 8);
    input.value = d.length > 4 ? d.slice(0, 2) + '/' + d.slice(2, 4) + '/' + d.slice(4) : d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : d;
  }

  async function salvarFormulario(ev) {
    ev.preventDefault();
    const f = $('#form');
    const v = (n) => f.elements[n].value.trim();
    const dados = {
      nome: v('nome'), nasc: v('nasc'), telefone: v('telefone'), cpf: v('cpf'), cns: v('cns'), mae: v('mae'),
      origem: v('origem'), dataEncaminhamento: v('dataEncaminhamento') || FP.hojeISO(), motivo: v('motivo'), obs: v('obs'),
      prioridade: prioridadeForm
    };
    if (!dados.nome) return;
    if (dados.nasc && !/^\d{2}\/\d{2}\/\d{4}$/.test(dados.nasc)) {
      avisar('Data de nascimento no formato dd/mm/aaaa.');
      f.elements.nasc.focus();
      return;
    }
    if (editandoId) {
      const antes = fila.find((x) => x.id === editandoId);
      const acao = antes && antes.prioridade !== dados.prioridade
        ? 'Dados editados; prioridade de ' + antes.prioridade + ' para ' + dados.prioridade
        : 'Dados editados';
      await FP.atualizar(editandoId, dados, acao);
      avisar('Encaminhamento atualizado.');
    } else {
      const repetido = FP.acharAberto(fila, dados.nome, dados.nasc);
      if (repetido) {
        const ok = await confirmar('Paciente já está na lista', dados.nome + ' já tem um encaminhamento aberto (' + (repetido.status === 'aguardando' ? 'na fila' : 'em acompanhamento') + '). Criar outro mesmo assim?', 'Criar outro');
        if (!ok) return;
      }
      await FP.adicionar(Object.assign(dados, { pecId: pecIdNovo }));
      aba = 'aguardando';
      marcarAba();
      avisar('Encaminhamento colocado na fila.');
    }
    if ($('#dlg-form').open) $('#dlg-form').close();
  }

  /* encerramento */
  function abrirEncerrar(x) {
    encerrandoId = x.id;
    const f = $('#form-encerrar');
    f.reset();
    $('#encerrar-nome').textContent = x.nome;
    f.elements.desfecho.value = x.status === 'acompanhamento' ? 'Alta' : 'Desistência';
    $('#encerrar-outros').hidden = true;
    f.elements.data.value = FP.hojeISO();
    $('#dlg-encerrar').showModal();
  }

  async function salvarEncerrar(ev) {
    ev.preventDefault();
    const f = $('#form-encerrar');
    let desfecho = f.elements.desfecho.value;
    if (desfecho === 'Outros') {
      const qual = f.elements.outros.value.trim();
      if (!qual) {
        avisar('Descreva qual foi o desfecho.');
        f.elements.outros.focus();
        return;
      }
      desfecho = 'Outros: ' + qual;
    }
    const obsNova = f.elements.obs.value.trim();
    const atual = fila.find((x) => x.id === encerrandoId);
    if (!atual) return;
    const obs = obsNova ? (atual.obs ? atual.obs + '\n' : '') + 'Encerramento: ' + obsNova : atual.obs;
    await FP.atualizar(encerrandoId, {
      status: 'encerrado', desfecho, encerradoEm: f.elements.data.value || FP.hojeISO(), obs
    }, 'Encerrado: ' + desfecho);
    $('#dlg-encerrar').close();
    avisar('Encaminhamento encerrado (' + desfecho + ').');
  }

  /* backup, restauração, planilha */
  async function fazerBackup() {
    const pacote = { app: 'fila-psicologia', versao: 1, geradoEm: new Date().toISOString(), fila };
    baixar('backup-fila-psicologia-' + FP.hojeISO() + '.json', JSON.stringify(pacote, null, 2), 'application/json');
    await FP.gravarMeta({ ultimoBackup: new Date().toISOString() });
    desenharFaixaBackup();
    avisar('Backup salvo na pasta de downloads. Guarde o arquivo em local seguro.');
  }

  async function restaurar(arquivo) {
    let pacote;
    try {
      pacote = JSON.parse(await arquivo.text());
    } catch (e) {
      avisar('Arquivo inválido: não é um backup desta extensão.');
      return;
    }
    const itens = pacote && pacote.app === 'fila-psicologia' && Array.isArray(pacote.fila) ? pacote.fila : null;
    if (!itens) {
      avisar('Arquivo inválido: não é um backup desta extensão.');
      return;
    }
    const validos = itens.filter((x) => x && typeof x.id === 'string' && typeof x.nome === 'string' && ['aguardando', 'acompanhamento', 'encerrado'].includes(x.status));
    const ok = await confirmar('Restaurar backup', 'O arquivo tem ' + plural(validos.length, 'encaminhamento', 'encaminhamentos') + '. Eles serão juntados aos atuais; os que já existem serão substituídos pela versão do backup.', 'Restaurar');
    if (!ok) return;
    const mapa = new Map((await FP.listar()).map((x) => [x.id, x]));
    validos.forEach((x) => mapa.set(x.id, Object.assign({}, x, { prioridade: Math.min(5, Math.max(1, Number(x.prioridade) || 3)) })));
    await FP.salvarTudo(Array.from(mapa.values()));
    avisar('Backup restaurado.');
  }

  function exportarCSV() {
    const colunas = [
      ['Situação', (x) => ({ aguardando: 'Aguardando', acompanhamento: 'Em acompanhamento', encerrado: 'Encerrado' })[x.status]],
      ['Prioridade', (x) => x.prioridade],
      ['Nome', (x) => x.nome],
      ['Nascimento', (x) => x.nasc],
      ['Telefone', (x) => x.telefone],
      ['CPF', (x) => x.cpf],
      ['CNS', (x) => x.cns],
      ['Nome da mãe', (x) => x.mae],
      ['Encaminhado em', (x) => FP.isoParaBR(x.dataEncaminhamento)],
      ['Encaminhado por', (x) => x.origem],
      ['Motivo', (x) => x.motivo],
      ['Início do acompanhamento', (x) => FP.isoParaBR(x.inicioEm)],
      ['Encerrado em', (x) => FP.isoParaBR(x.encerradoEm)],
      ['Desfecho', (x) => x.desfecho],
      ['Observações', (x) => x.obs]
    ];
    const cel = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita que o Excel interprete como fórmula
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const linhas = [colunas.map((c) => cel(c[0])).join(';')];
    const ordem = { aguardando: 0, acompanhamento: 1, encerrado: 2 };
    fila.slice().sort((a, b) => ordem[a.status] - ordem[b.status] || b.prioridade - a.prioridade)
      .forEach((x) => linhas.push(colunas.map((c) => cel(c[1](x))).join(';')));
    baixar('fila-psicologia-' + FP.hojeISO() + '.csv', '﻿' + linhas.join('\r\n'), 'text/csv;charset=utf-8');
    avisar('Planilha exportada (abre no Excel).');
  }

  /* ---------------- ligações ---------------- */
  function marcarAba() {
    document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
    $('#ordem').disabled = aba === 'encerrado';
    const naAgenda = aba === 'agenda';
    $('#filtros').hidden = naAgenda;
    $('#lista').hidden = naAgenda;
    $('#agenda').hidden = !naAgenda;
  }

  function montar() {
    const caixa = $('#form-prioridades');
    [1, 2, 3, 4, 5].forEach((n) => {
      caixa.appendChild(h('button', { type: 'button', 'data-n': n, onclick: () => marcarPrioridadeForm(n) }, h('b', null, n), h('span', null, FP.PRIORIDADES[n].nome)));
    });
    FP.DESFECHOS.forEach((d) => $('#encerrar-desfecho').appendChild(h('option', { value: d }, d)));

    document.querySelectorAll('#abas button').forEach((b) => b.addEventListener('click', () => {
      aba = b.dataset.aba;
      marcarAba();
      if (aba === 'agenda') { if (window.AGENDA) AGENDA.mostrar(); } else { if (window.AGENDA) AGENDA.esconder(); desenharLista(); }
    }));
    ['#busca', '#filtro-prioridade', '#ordem'].forEach((s) => $(s).addEventListener('input', desenharLista));

    $('#btn-novo').addEventListener('click', () => abrirFormulario(null));
    $('#btn-imprimir').addEventListener('click', () => window.print());
    $('#btn-csv').addEventListener('click', exportarCSV);
    $('#btn-backup').addEventListener('click', fazerBackup);
    $('#btn-faixa').addEventListener('click', () => {
      if (window.CONEXOES) CONEXOES.abrirNuvem();
      else fazerBackup();
    });
    $('#encerrar-desfecho').addEventListener('change', (e) => {
      $('#encerrar-outros').hidden = e.target.value !== 'Outros';
      if (e.target.value === 'Outros') $('#form-encerrar').elements.outros.focus();
    });
    document.querySelectorAll('.mais .menu button').forEach((b) => b.addEventListener('click', () => {
      b.closest('details').open = false;
    }));
    $('#btn-restaurar').addEventListener('click', () => $('#arquivo-backup').click());
    $('#arquivo-backup').addEventListener('change', async (e) => {
      const arq = e.target.files[0];
      e.target.value = '';
      if (arq) await restaurar(arq);
    });

    $('#form').addEventListener('submit', salvarFormulario);
    $('#form-cancelar').addEventListener('click', () => $('#dlg-form').close());
    $('#form').elements.nasc.addEventListener('input', (e) => mascararData(e.target));
    $('#form-encerrar').addEventListener('submit', salvarEncerrar);
    $('#encerrar-cancelar').addEventListener('click', () => $('#dlg-encerrar').close());

    chrome.storage.onChanged.addListener((mudancas, area) => {
      if (area !== 'local') return;
      if (mudancas[FP.CHAVE_AGENDA]) agendaCache = mudancas[FP.CHAVE_AGENDA].newValue || {};
      if (mudancas[FP.CHAVE]) fila = mudancas[FP.CHAVE].newValue || [];
      if (mudancas[FP.CHAVE] || mudancas[FP.CHAVE_AGENDA] || mudancas[FP.CHAVE_NUVEM]) desenharTudo();
      if (aba === 'agenda' && (mudancas[FP.CHAVE] || mudancas[FP.CHAVE_AGENDA]) && window.AGENDA) AGENDA.redesenhar();
    });
  }

  async function iniciarTela() {
    montar();
    try {
      fila = await FP.listar();
      agendaCache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    } catch (e) {
      avisar('Não foi possível ler a fila guardada.');
    }
    marcarAba();
    desenharTudo();
    setTimeout(() => { if (window.AGENDA) AGENDA.atualizarFundo(); }, 1500);
  }

  window.PAINEL = {
    h, avisar, confirmar, baixar, plural,
    fila: () => fila,
    iniciar: (x) => FP.atualizar(x.id, { status: 'acompanhamento', inicioEm: FP.hojeISO() }, 'Acompanhamento iniciado'),
    abrirFormulario,
    redesenhar: desenharTudo
  };

  iniciarTela();
})();
