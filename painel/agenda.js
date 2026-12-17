/* Aba "Agenda do PEC" (no mesmo formato da agenda do PEC) e janela "Agendar no PEC". */
var AGENDA = (function () {
  const $ = (s) => document.querySelector(s);
  const P = () => window.PAINEL;
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const SITUACOES = {
    AGENDADO: 'Agendado',
    CIDADAO_PRESENTE_NA_UNIDADE: 'Cidadão presente na unidade',
    ATENDIMENTO_REALIZADO: 'Atendimento realizado',
    NAO_COMPARECEU: 'Não compareceu',
    NAO_AGUARDOU: 'Não aguardou',
    CANCELADO: 'Cancelado'
  };
  const CORES_LEGENDA = [['#0069d0', 'Agendado'], ['#6b3fbf', 'Cidadão presente'], ['#0f5f59', 'Atendimento realizado'], ['#b42318', 'Não compareceu']];
  const ATUALIZAR_A_CADA = 2 * 60000;

  let dataSel = FP.hojeISO();
  let mesVisto = null; // 'AAAA-MM'
  let visivel = false;
  let lendo = false;
  let relogio = null;
  let horariosDia = {}; // dataISO -> lista de horários do PEC
  let mesesDisp = {}; // 'AAAA-MM' -> { iso: true }
  let prof = null;
  let fundoEm = 0;

  /* ---------------- utilidades ---------------- */
  function dataDe(iso) {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  const dataMais = (iso, dias) => { const d = dataDe(iso); d.setDate(d.getDate() + dias); return FP.hojeISO(d); };

  function tituloDia(iso) {
    const t = dataDe(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function vinculo(item, fila) {
    return fila.find((x) => x.status !== 'encerrado' &&
      ((x.pecId && item.cidadaoId && x.pecId === item.cidadaoId) || FP.mesmoPaciente(x.nome, x.nasc, item.nome, item.nasc))) || null;
  }

  async function vincularCodigos(itens) {
    const fila = P().fila();
    for (const it of itens) {
      if (!it.cidadaoId) continue;
      const x = fila.find((f) => !f.pecId && f.status !== 'encerrado' && FP.mesmoPaciente(f.nome, f.nasc, it.nome, it.nasc));
      if (x) {
        x.pecId = it.cidadaoId;
        await FP.atualizar(x.id, { pecId: it.cidadaoId });
      }
    }
  }

  function aviso(texto) {
    const a = $('#ag-aviso');
    a.textContent = texto || '';
    a.hidden = !texto;
  }

  /* ---------------- orientação quando ainda não está pronta ---------------- */
  function mostrarGuia(sit) {
    const h = P().h;
    const passos = [
      {
        feito: sit.aba,
        titulo: 'Abra o e-SUS PEC em outra aba deste navegador e entre com o seu login',
        detalhe: sit.abaCodigo === 'recarregar'
          ? 'O PEC já está aberto, mas a aba precisa ser recarregada: vá até ela e aperte F5.'
          : 'Use o mesmo navegador onde esta tela está aberta.'
      },
      {
        feito: !!sit.agenda,
        titulo: 'No PEC, entre em Agenda e abra a sua agenda',
        detalhe: 'Basta abrir uma vez. A extensão aprende sozinha como a agenda é lida.'
      },
      {
        feito: !!sit.agendar,
        opcional: true,
        titulo: 'Para marcar por aqui: faça um agendamento pelo PEC uma vez',
        detalhe: 'Qualquer paciente, do jeito de sempre. Sem isso a agenda aparece, mas só dá para marcar pelo PEC.'
      }
    ];
    const atual = passos.findIndex((p) => !p.feito);
    $('#ag-guia').replaceChildren(
      h('h2', null, 'Ligar a agenda do PEC'),
      h('p', null, 'Siga os passos abaixo. Esta tela atualiza sozinha quando cada passo for feito.'),
      h('ol', { class: 'passos' }, ...passos.map((p, i) => h('li', { class: p.feito ? 'feito' : i === atual ? 'atual' : '' },
        h('span', { class: 'n' }, p.feito ? '✔' : String(i + 1)),
        h('div', null, h('b', null, p.titulo + (p.opcional ? ' (opcional)' : '')), h('span', null, p.detalhe))
      ))),
      h('div', { class: 'esperando' }, h('span', { class: 'giro' }), 'Aguardando o PEC…')
    );
    $('#ag-guia').hidden = false;
    $('#ag-conteudo').hidden = true;
  }

  /* ---------------- calendário do mês (lado esquerdo) ---------------- */
  async function desenharMes() {
    const h = P().h;
    const [ano, mes] = mesVisto.split('-').map(Number);
    $('#ag-mes-titulo').textContent = MESES[mes - 1] + ' - ' + ano;
    const cache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    const disp = mesesDisp[mesVisto] || {};
    const primeiro = new Date(ano, mes - 1, 1);
    const inicio = new Date(primeiro);
    inicio.setDate(1 - primeiro.getDay());
    const hoje = FP.hojeISO();
    const linhas = [h('tr', null, ...['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d) => h('th', null, d)))];
    const d = new Date(inicio);
    for (let s = 0; s < 6; s++) {
      const tds = [];
      for (let i = 0; i < 7; i++, d.setDate(d.getDate() + 1)) {
        const iso = FP.hojeISO(d);
        const classes = [
          d.getMonth() !== mes - 1 ? 'fora' : '',
          disp[iso] ? 'disponivel' : '',
          iso === hoje ? 'hoje' : '',
          iso === dataSel ? 'sel' : '',
          cache[iso] && cache[iso].itens.length ? 'com-agend' : ''
        ].filter(Boolean).join(' ');
        tds.push(h('td', { class: classes }, h('span', { role: 'button', title: disp[iso] ? 'Data disponível' : '', onclick: () => irPara(iso) }, String(d.getDate()).padStart(2, '0'))));
      }
      linhas.push(h('tr', null, ...tds));
      if (d.getMonth() !== mes - 1 && s >= 4) break;
    }
    $('#ag-mini').replaceChildren(...linhas);
  }

  async function carregarMes() {
    if (mesesDisp[mesVisto]) return;
    try {
      const [ano, mes] = mesVisto.split('-').map(Number);
      const r = await PEC.diasDoMes(ano, mes);
      if (r) mesesDisp[mesVisto] = r;
    } catch (e) { /* o calendário funciona sem isso */ }
  }

  /* ---------------- grade do dia (como no PEC) ---------------- */
  function passoMinutos(horarios) {
    const dur = horarios && horarios.find((x) => x.duracao);
    if (dur && dur.duracao >= 5 && dur.duracao <= 120) return dur.duracao;
    const t = (horarios || []).map((x) => x.inicio).sort((a, b) => a - b);
    for (let i = 1; i < t.length; i++) {
      const dif = (t[i] - t[i - 1]) / 60000;
      if (dif >= 5 && dif <= 60) return dif;
    }
    return 20; // padrão da agenda do PEC
  }

  async function desenharDia() {
    const h = P().h;
    $('#ag-titulo').textContent = tituloDia(dataSel);
    const cache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    const dia = cache[dataSel];
    const itens = dia ? dia.itens : [];
    const horarios = horariosDia[dataSel] || null;
    const st = $('#ag-status');
    st.textContent = lendo ? 'Atualizando…' : dia ? 'Atualizado às ' + FP.horaBR(Date.parse(dia.lidoEm)) : '';

    const passo = passoMinutos(horarios);
    const base = dataDe(dataSel).getTime();
    const minDoDia = (ms) => Math.round((ms - base) / 60000);
    let ini = 7 * 60;
    let fim = 17 * 60;
    (horarios || []).concat(itens).forEach((x) => {
      const m = minDoDia(x.inicio);
      if (m < ini) ini = Math.floor(m / passo) * passo;
      if (m + passo > fim) fim = m + passo;
    });
    const livres = new Map((horarios || []).map((x) => [minDoDia(x.inicio), x]));
    const porMinuto = new Map();
    itens.forEach((it) => {
      const m = minDoDia(it.inicio);
      const chave = m - ((m - ini) % passo + passo) % passo;
      if (!porMinuto.has(chave)) porMinuto.set(chave, []);
      porMinuto.get(chave).push(it);
    });

    const fila = P().fila();
    const agora = Date.now();
    const linhas = [h('div', { class: 'cab' }, h('div'), h('div', null, dataDe(dataSel).getDate() + ' ' + dataDe(dataSel).toLocaleDateString('pt-BR', { weekday: 'long' }).split('-')[0]))];
    let fechadoAntes = false;
    for (let m = ini; m < fim; m += passo) {
      const ms = base + m * 60000;
      const evs = porMinuto.get(m) || [];
      const slot = livres.get(m);
      let classe = '';
      const conteudo = [];
      if (evs.length) {
        evs.forEach((it) => conteudo.push(cartaoEvento(it, fila)));
        classe = 'ocupado';
        fechadoAntes = false;
      } else if (ms < agora - 60000) {
        classe = 'passado';
        fechadoAntes = false;
      } else if (horarios && !slot) {
        classe = 'fechado';
        if (!fechadoAntes) conteudo.push('Agenda fechada');
        fechadoAntes = true;
      } else if (slot && slot.ocupado) {
        classe = 'passado';
        conteudo.push(h('span', { class: 'nota' }, 'Horário ocupado'));
        fechadoAntes = false;
      } else {
        classe = 'livre';
        conteudo.push(h('button', { class: 'add', type: 'button', onclick: () => abrirAgendar(null, { data: dataSel, hora: FP.horaBR(ms) }) }, '+ Adicionar agendamento'));
        fechadoAntes = false;
      }
      linhas.push(h('div', { class: 'linha-h ' + classe }, h('div', { class: 'rotulo-h' }, FP.horaBR(ms)), h('div', { class: 'conteudo-h' }, ...conteudo)));
    }
    if (!dia && !lendo) linhas.push(h('div', { class: 'linha-h' }, h('div', { class: 'rotulo-h' }), h('div', { class: 'conteudo-h nota' }, 'Ainda não foi possível ler este dia do PEC.')));
    $('#ag-grade').replaceChildren(...linhas);
  }

  function cartaoEvento(it, fila) {
    const h = P().h;
    const v = vinculo(it, fila);
    const codigo = Object.keys(SITUACOES).find((k) => FP.norm(SITUACOES[k]) === FP.norm(it.situacao)) || 'AGENDADO';
    let chip;
    const acoes = h('div', { class: 'ev-acoes' });
    if (v && v.status === 'aguardando') {
      const p = FP.PRIORIDADES[v.prioridade];
      chip = h('span', { class: 'chip', style: 'background:' + p.fundo + ';color:' + p.cor }, 'Na fila · P' + v.prioridade);
      acoes.append(h('button', { class: 'btn pri', type: 'button', onclick: async () => { await P().iniciar(v); P().avisar(v.nome + ' passou para Em acompanhamento.'); } }, 'Iniciar acompanhamento'));
    } else if (v) {
      chip = h('span', { class: 'chip azul' }, 'Em acompanhamento');
    } else {
      chip = h('span', { class: 'chip cinza' }, 'Fora da fila');
      acoes.append(h('button', { class: 'btn', type: 'button', onclick: () => P().abrirFormulario({ nome: it.nome, nasc: it.nasc, cpf: it.cpf, cns: it.cns, telefone: it.telefone, pecId: it.cidadaoId, prioridade: 3 }) }, 'Pôr na fila'));
    }
    return h('div', { class: 'evento ev-' + codigo },
      h('div', null,
        h('div', { class: 'ev-nome' }, it.nome || '(sem nome)'),
        h('div', { class: 'ev-linha' },
          h('span', null, FP.horaBR(it.inicio)),
          it.telefone ? h('span', null, '☎ ' + it.telefone) : null,
          h('span', null, SITUACOES[codigo] || it.situacao),
          chip)
      ),
      acoes
    );
  }

  async function desenharLegenda() {
    const h = P().h;
    $('#ag-legenda').replaceChildren(...CORES_LEGENDA.map(([c, t]) => h('div', null, h('i', { style: 'background:' + c }), t)));
    if (prof) {
      $('#ag-prof').replaceChildren(
        h('span', { class: 'rot' }, 'Profissional'), h('b', null, prof.nome || '—'), h('span', { class: 'sep' }, '|'),
        h('span', { class: 'rot' }, 'CBO'), h('b', null, prof.cbo || '—'), h('span', { class: 'sep' }, '|'),
        h('span', { class: 'rot' }, 'Equipe'), h('b', null, prof.equipe || 'Não informada'));
    }
  }

  /* ---------------- leitura automática ---------------- */
  async function lerDiaSelecionado() {
    if (lendo) return;
    lendo = true;
    aviso('');
    desenharDia();
    const dia = dataSel;
    try {
      const [itens, horarios] = await Promise.all([
        PEC.lerDia(dia),
        PEC.horariosDoDia(dia).catch(() => null)
      ]);
      if (horarios) horariosDia[dia] = horarios;
      await vincularCodigos(itens);
    } catch (e) {
      aviso(e.message);
      if (e.codigo === 'sem-aba' || e.codigo === 'recarregar' || e.codigo === 'login') verificar();
    } finally {
      lendo = false;
      if (dia === dataSel) { desenharDia(); desenharMes(); }
    }
    atualizarProximosEmFundo();
  }

  async function atualizarProximosEmFundo() {
    if (Date.now() - fundoEm < 10 * 60000) return;
    fundoEm = Date.now();
    try { await PEC.atualizarProximos(15, 60); } catch (e) { /* silencioso */ }
    if (visivel) desenharMes();
  }

  async function irPara(iso) {
    dataSel = iso;
    const m = iso.slice(0, 7);
    if (m !== mesVisto) {
      mesVisto = m;
      await carregarMes();
    }
    desenharMes();
    desenharDia();
    lerDiaSelecionado();
  }

  /* Confere se está tudo pronto; se não estiver, mostra os passos e confere de novo a cada 3 s */
  async function verificar() {
    if (!visivel) return;
    clearTimeout(relogio);
    const sit = await PEC.situacao();
    if (!visivel) return;
    if (!sit.aba || !sit.agenda) {
      mostrarGuia(sit);
      relogio = setTimeout(verificar, 3000);
      return;
    }
    $('#ag-guia').hidden = true;
    $('#ag-conteudo').hidden = false;
    if (!mesVisto) mesVisto = dataSel.slice(0, 7);
    if (!prof) { try { prof = await PEC.profissional(); } catch (e) { /* opcional */ } }
    desenharLegenda();
    await carregarMes();
    desenharMes();
    await lerDiaSelecionado();
    relogio = setTimeout(verificar, ATUALIZAR_A_CADA);
  }

  function mostrar() {
    visivel = true;
    verificar();
  }

  function esconder() {
    visivel = false;
    clearTimeout(relogio);
  }

  /* Leitura silenciosa ao abrir a tela (preenche a "Próxima sessão" dos cartões) */
  async function atualizarFundo() {
    try {
      const sit = await PEC.situacao();
      if (sit.aba && sit.agenda) await atualizarProximosEmFundo();
    } catch (e) { /* silencioso */ }
  }

  function montar() {
    $('#ag-anterior').addEventListener('click', () => irPara(dataMais(dataSel, -1)));
    $('#ag-proximo').addEventListener('click', () => irPara(dataMais(dataSel, 1)));
    $('#ag-hoje').addEventListener('click', () => irPara(FP.hojeISO()));
    const trocarMes = async (n) => {
      const [a, m] = mesVisto.split('-').map(Number);
      const d = new Date(a, m - 1 + n, 1);
      mesVisto = FP.hojeISO(d).slice(0, 7);
      desenharMes();
      await carregarMes();
      desenharMes();
    };
    $('#ag-mes-ant').addEventListener('click', () => trocarMes(-1));
    $('#ag-mes-prox').addEventListener('click', () => trocarMes(1));
    chrome.storage.onChanged.addListener((m, area) => {
      if (area === 'local' && m[FP.CHAVE_OPS] && visivel && !$('#ag-guia').hidden) verificar();
    });
    montarAgendar();
  }

  /* ---------------- janela "Agendar no PEC" ---------------- */
  let alvoAtual = null;
  let passoDlg = 1;
  let enviando = false;

  async function codigoPec(x) {
    if (x.pecId) return x.pecId;
    const cache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    for (const dia of Object.values(cache)) {
      const it = (dia.itens || []).find((a) => a.cidadaoId && FP.mesmoPaciente(a.nome, a.nasc, x.nome, x.nasc));
      if (it) {
        await FP.atualizar(x.id, { pecId: it.cidadaoId });
        return it.cidadaoId;
      }
    }
    return '';
  }

  function irPasso(n) {
    passoDlg = n;
    $('#agendar-passo1').hidden = n !== 1;
    $('#agendar-passo2').hidden = n !== 2;
    $('#agendar-ok').textContent = n === 1 ? 'Revisar' : n === 2 ? 'Confirmar e agendar no PEC' : 'Fechar';
    $('#agendar-cancelar').hidden = n === 3;
    $('#agendar-cancelar').textContent = n === 2 ? 'Voltar' : 'Cancelar';
  }

  function resultado(texto, tipo) {
    const r = $('#agendar-resultado');
    r.textContent = texto || '';
    r.className = 'resultado ' + (tipo || '');
    r.hidden = !texto;
  }

  /* Horários do dia escolhido, como botões (o horário digitado continua valendo) */
  async function carregarHorarios() {
    const h = P().h;
    const f = $('#form-agendar');
    const caixa = $('#agendar-horarios-caixa');
    const lista = $('#agendar-horarios');
    const dia = f.elements.data.value;
    if (!dia) { caixa.hidden = true; return; }
    let hs = horariosDia[dia];
    if (!hs) {
      try { hs = await PEC.horariosDoDia(dia); } catch (e) { hs = null; }
      if (hs) horariosDia[dia] = hs;
    }
    if (f.elements.data.value !== dia) return;
    if (!hs) { caixa.hidden = true; return; }
    caixa.hidden = false;
    const agora = Date.now();
    const disponiveis = hs.filter((x) => x.inicio > agora);
    if (!disponiveis.length) {
      lista.replaceChildren(h('span', { class: 'vazio-h' }, 'Sem horários na agenda do PEC neste dia (agenda fechada ou dia já passou).'));
      return;
    }
    const marcar = () => lista.querySelectorAll('button').forEach((b) => b.classList.toggle('sel', b.textContent === f.elements.hora.value));
    lista.replaceChildren(...disponiveis.map((x) => h('button', {
      type: 'button', disabled: x.ocupado, title: x.ocupado ? 'Horário ocupado' : 'Escolher este horário',
      onclick: () => { f.elements.hora.value = FP.horaBR(x.inicio); marcar(); }
    }, FP.horaBR(x.inicio))));
    marcar();
  }

  /* Campo de paciente com sugestões (usado quando se agenda a partir de um horário da agenda) */
  function montarBuscaPaciente() {
    const h = P().h;
    const input = $('#agendar-paciente');
    const caixa = $('#agendar-sugestoes');
    let ativo = 0;
    let opcoes = [];
    const desenhar = () => {
      const termo = FP.norm(input.value);
      opcoes = P().fila().filter((x) => x.status !== 'encerrado' && (!termo || FP.norm(x.nome).includes(termo)))
        .sort((a, b) => (a.status === b.status ? b.prioridade - a.prioridade : a.status === 'aguardando' ? -1 : 1)).slice(0, 12);
      ativo = Math.min(ativo, Math.max(0, opcoes.length - 1));
      caixa.replaceChildren(...(opcoes.length ? opcoes.map((x, i) => h('div', { class: i === ativo ? 'ativo' : '', onmousedown: (e) => { e.preventDefault(); escolher(x); } },
        h('span', null, x.nome), h('small', null, (x.status === 'aguardando' ? 'Na fila · P' + x.prioridade : 'Em acompanhamento'))))
        : [h('div', null, h('small', null, 'Nenhum paciente da fila com esse nome. Coloque-o na fila antes (botão Ψ no PEC).'))]));
      caixa.hidden = false;
    };
    const escolher = (x) => {
      input.value = x.nome;
      caixa.hidden = true;
      prepararPaciente(x);
    };
    input.addEventListener('input', () => {
      ativo = 0;
      desenhar();
      if (alvoAtual && alvoAtual.item && FP.norm(alvoAtual.item.nome) !== FP.norm(input.value)) {
        alvoAtual.item = null;
        $('#agendar-nome').textContent = '';
        $('#agendar-ok').disabled = true;
      }
    });
    input.addEventListener('focus', desenhar);
    input.addEventListener('blur', () => setTimeout(() => (caixa.hidden = true), 150));
    input.addEventListener('keydown', (e) => {
      if (caixa.hidden) return;
      if (e.key === 'ArrowDown') { ativo = Math.min(ativo + 1, opcoes.length - 1); desenhar(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { ativo = Math.max(ativo - 1, 0); desenhar(); e.preventDefault(); }
      if (e.key === 'Enter' && opcoes[ativo]) { escolher(opcoes[ativo]); e.preventDefault(); }
      if (e.key === 'Escape') { caixa.hidden = true; e.stopPropagation(); e.preventDefault(); }
    });
  }

  async function prepararPaciente(x) {
    alvoAtual.item = x;
    $('#agendar-nome').textContent = x.nome + (x.nasc ? ' · nasc. ' + x.nasc : '');
    $('#agendar-mover').hidden = x.status !== 'aguardando';
    const nota = $('#agendar-nota');
    const problemas = [];
    if (!alvoAtual.op) problemas.push('A extensão ainda não aprendeu como o PEC grava um agendamento: faça um agendamento pelo PEC uma vez (de qualquer paciente) com a extensão ligada.');
    alvoAtual.pecId = await codigoPec(x);
    if (!alvoAtual.pecId) problemas.push('Falta ligar este paciente ao cadastro dele no PEC: abra o paciente no PEC (folha de rosto ou cadastro) com a extensão ligada.');
    if (alvoAtual.erroModelo) problemas.push(alvoAtual.erroModelo);
    nota.textContent = problemas.length
      ? problemas.join(' ')
      : 'O agendamento vai para a mesma agenda e o mesmo tipo de consulta do último agendamento feito pelo PEC' + (alvoAtual.duracao ? ' (duração de ' + alvoAtual.duracao + ' min).' : '.');
    nota.classList.toggle('erro', problemas.length > 0);
    $('#agendar-ok').disabled = problemas.length > 0;
  }

  async function abrirAgendar(x, preset) {
    const f = $('#form-agendar');
    f.reset();
    resultado('');
    irPasso(1);
    alvoAtual = { item: null };
    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    f.elements.data.value = (preset && preset.data) || FP.hojeISO(amanha);
    f.elements.hora.value = (preset && preset.hora) || '08:00';
    $('#agendar-paciente-caixa').hidden = !!x;
    $('#agendar-paciente').value = '';
    $('#agendar-nome').textContent = '';
    $('#agendar-mover').hidden = true;
    $('#agendar-nota').textContent = x ? 'Verificando a conexão com o PEC…' : 'Escolha o paciente da fila.';
    $('#agendar-nota').classList.remove('erro');
    $('#agendar-ok').disabled = true;
    $('#agendar-horarios-caixa').hidden = true;
    $('#dlg-agendar').showModal();

    try {
      const { agendar } = await PEC.escolhidas();
      alvoAtual.op = agendar;
      if (agendar) alvoAtual.duracao = PEC.montarAgendamento(agendar, { pecId: '0', inicioMs: Date.now() }).duracaoMin;
    } catch (e) {
      alvoAtual.erroModelo = e.message;
    }
    carregarHorarios();
    if (x) await prepararPaciente(x);
    else $('#agendar-paciente').focus();
  }

  async function revisar() {
    const f = $('#form-agendar');
    const h = P().h;
    const x = alvoAtual.item;
    if (!x) { P().avisar('Escolha o paciente da fila.'); return; }
    const [ano, mes, dia] = f.elements.data.value.split('-').map(Number);
    const [hh, mm] = f.elements.hora.value.split(':').map(Number);
    if (!ano || isNaN(hh)) { P().avisar('Preencha data e horário.'); return; }
    const inicio = new Date(ano, mes - 1, dia, hh, mm, 0, 0);
    if (inicio.getTime() < Date.now() - 5 * 60000) { P().avisar('Esse horário já passou.'); return; }
    const alvo = { pecId: alvoAtual.pecId, inicioMs: inicio.getTime(), obs: f.elements.obs.value.trim(), telefone: x.telefone, email: '' };
    let montado;
    try {
      montado = PEC.montarAgendamento(alvoAtual.op, alvo);
      montado.variables = PEC.comLotacao(montado.variables, await PEC.lotacaoAtual());
    } catch (e) {
      resultado(e.message, 'erro');
      return;
    }
    alvoAtual.alvo = alvo;
    alvoAtual.montado = montado;

    const cache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    const doDia = cache[FP.hojeISO(inicio)];
    const choque = doDia && doDia.itens.find((a) => Math.abs(a.inicio - inicio.getTime()) < 60000);
    const hs = horariosDia[FP.hojeISO(inicio)];
    const slot = hs && hs.find((s) => Math.abs(s.inicio - inicio.getTime()) < 60000);
    const dur = montado.duracaoMin || (slot && slot.duracao);
    const fim = dur ? ' até ' + FP.horaBR(inicio.getTime() + dur * 60000) : '';
    const linhas = [
      ['Paciente', x.nome],
      ['Data', inicio.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })],
      ['Horário', FP.horaBR(inicio.getTime()) + fim],
      ['Profissional', prof && prof.nome ? prof.nome : 'a mesma agenda lida do PEC'],
      ['Observação', alvo.obs || '—']
    ];
    $('#agendar-revisao').replaceChildren(...[
      h('table', null, ...linhas.map(([a, b]) => h('tr', null, h('th', null, a), h('td', null, b)))),
      choque ? h('p', { class: 'nota erro' }, 'Atenção: já existe ' + (choque.nome || 'um agendamento') + ' às ' + FP.horaBR(choque.inicio) + ' neste dia.') : null,
      hs && !slot ? h('p', { class: 'nota erro' }, 'Esse horário não está na grade da agenda do PEC; o PEC pode recusar.') : null
    ].filter(Boolean));
    $('#agendar-tecnico').textContent =
      'Operação: ' + (alvoAtual.op.operationName || alvoAtual.op.chave) + '\n\nCampos alterados em relação ao modelo:\n' +
      montado.mudancas.map((m) => '  ' + m.campo + ': ' + JSON.stringify(m.antes) + ' → ' + JSON.stringify(m.depois)).join('\n') +
      '\n\nVariáveis enviadas:\n' + JSON.stringify(montado.variables, null, 2);
    resultado('');
    irPasso(2);
  }

  function semObservacao(vars, caminho) {
    const copia = JSON.parse(JSON.stringify(vars));
    let o = copia;
    caminho.forEach((c) => (o = o[c]));
    delete o.observacao;
    return copia;
  }

  async function confirmar() {
    if (enviando) return;
    enviando = true;
    $('#agendar-ok').disabled = true;
    resultado('Enviando para o PEC…', '');
    const x = alvoAtual.item;
    const m = alvoAtual.montado;
    const inicioMs = alvoAtual.alvo.inicioMs;
    const quando = FP.isoParaBR(FP.hojeISO(new Date(inicioMs))) + ' às ' + FP.horaBR(inicioMs);
    let semObs = false;
    try {
      try {
        await PEC.chamar(alvoAtual.op, m.variables);
      } catch (e) {
        // o modelo não tinha observação e o PEC não aceitou o campo: tenta sem ele
        if (m.obsAdicionada && /observa/i.test(e.message)) {
          await PEC.chamar(alvoAtual.op, semObservacao(m.variables, m.caminhoObs));
          semObs = true;
        } else throw e;
      }
    } catch (e) {
      resultado('Não foi agendado. ' + e.message, 'erro');
      enviando = false;
      $('#agendar-ok').disabled = false;
      return;
    }
    let conferido = false;
    try {
      const itens = await PEC.lerDia(FP.hojeISO(new Date(inicioMs)));
      conferido = itens.some((a) => Math.abs(a.inicio - inicioMs) < 60000 &&
        ((a.cidadaoId && a.cidadaoId === String(alvoAtual.pecId)) || FP.mesmoPaciente(a.nome, a.nasc, x.nome, x.nasc)));
    } catch (e) { /* conferência opcional */ }
    await FP.atualizar(x.id, { pecId: String(alvoAtual.pecId) }, 'Agendado no PEC para ' + quando);
    if (x.status === 'aguardando' && $('#form-agendar').elements.mover.checked) await P().iniciar(x);
    delete horariosDia[FP.hojeISO(new Date(inicioMs))];
    resultado((conferido
      ? 'Agendado no PEC para ' + quando + ' e conferido na agenda.'
      : 'O PEC aceitou o agendamento para ' + quando + ', mas ele não apareceu na leitura da agenda. Confira na agenda do PEC.') +
      (semObs ? ' (A observação não foi aceita pelo PEC e ficou de fora.)' : ''), conferido ? 'ok' : 'erro');
    irPasso(3);
    $('#agendar-ok').disabled = false;
    enviando = false;
    if (visivel) { desenharDia(); lerDiaSelecionado(); }
  }

  function montarAgendar() {
    montarBuscaPaciente();
    $('#form-agendar').elements.data.addEventListener('change', carregarHorarios);
    $('#form-agendar').elements.hora.addEventListener('input', () => {
      const v = $('#form-agendar').elements.hora.value;
      $('#agendar-horarios').querySelectorAll('button').forEach((b) => b.classList.toggle('sel', b.textContent === v));
    });
    $('#form-agendar').addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (passoDlg === 1) revisar();
      else if (passoDlg === 2) confirmar();
      else $('#dlg-agendar').close();
    });
    $('#agendar-cancelar').addEventListener('click', () => {
      if (passoDlg === 2) { irPasso(1); resultado(''); } else $('#dlg-agendar').close();
    });
  }

  montar();

  return {
    mostrar, esconder, abrirAgendar, atualizarFundo,
    redesenhar: () => { if (visivel && !$('#ag-conteudo').hidden) { desenharDia(); desenharMes(); } }
  };
})();
