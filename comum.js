/* Funções compartilhadas (tela da fila, botão no PEC e serviço de fundo).
 * A fila fica em chrome.storage.local; a cópia na nuvem é feita pelo serviço de fundo. */
var FP = (function () {
  const CHAVE = 'fp_fila';
  const CHAVE_EXCLUIDOS = 'fp_excluidos';
  const CHAVE_META = 'fp_meta';
  const CHAVE_NUVEM = 'fp_nuvem';
  const CHAVE_OPS = 'fp_pec_ops';
  const CHAVE_ESCOLHA = 'fp_pec_escolha';
  const CHAVE_AGENDA = 'fp_agenda_cache';

  // Cores escolhidas para não depender de distinguir verde e laranja
  const PRIORIDADES = {
    5: { nome: 'Urgente', cor: '#b42318', fundo: '#fde8e6' },
    4: { nome: 'Alta', cor: '#b54708', fundo: '#fdeedc' },
    3: { nome: 'Moderada', cor: '#7a5c00', fundo: '#fbf1c4' },
    2: { nome: 'Leve', cor: '#175cd3', fundo: '#e0ecfd' },
    1: { nome: 'Baixa', cor: '#475467', fundo: '#e9edf2' }
  };

  const DESFECHOS = [
    'Alta',
    'Desistência',
    'Não compareceu',
    'Encaminhado a outro serviço',
    'Mudou de território',
    'Outros'
  ];

  function norm(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function brParaData(br) {
    const m = String(br || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
  }

  /* Mesmo paciente: nome igual e nascimento igual com tolerância de 1 dia
   * (o PEC às vezes mostra a data com 1 dia a mais ou a menos). */
  function mesmoPaciente(nomeA, nascA, nomeB, nascB) {
    if (!nomeA || norm(nomeA) !== norm(nomeB)) return false;
    const a = brParaData(nascA);
    const b = brParaData(nascB);
    if (!a || !b) return true;
    return Math.abs(a - b) <= 86400000 * 1.5;
  }

  function hojeISO(d) {
    d = d || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function isoParaBR(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
  }

  function diasDesde(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const ini = new Date(+m[1], +m[2] - 1, +m[3]);
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    return Math.max(0, Math.round((hoje - ini) / 86400000));
  }

  function idade(nascBR) {
    const m = String(nascBR || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const hoje = new Date();
    let anos = hoje.getFullYear() - +m[3];
    const fez = hoje.getMonth() + 1 > +m[2] || (hoje.getMonth() + 1 === +m[2] && hoje.getDate() >= +m[1]);
    if (!fez) anos--;
    return anos >= 0 && anos < 130 ? anos : null;
  }

  function horaBR(ms) {
    const d = new Date(ms);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function novoId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  async function listar() {
    const r = await chrome.storage.local.get(CHAVE);
    return Array.isArray(r[CHAVE]) ? r[CHAVE] : [];
  }

  async function salvarTudo(lista) {
    await chrome.storage.local.set({ [CHAVE]: lista });
  }

  async function listarExcluidos() {
    const r = await chrome.storage.local.get(CHAVE_EXCLUIDOS);
    return r[CHAVE_EXCLUIDOS] && typeof r[CHAVE_EXCLUIDOS] === 'object' ? r[CHAVE_EXCLUIDOS] : {};
  }

  function registro(acao) {
    return { em: new Date().toISOString(), acao };
  }

  async function adicionar(dados) {
    const lista = await listar();
    const agora = new Date().toISOString();
    const pri = Math.min(5, Math.max(1, Number(dados.prioridade) || 3));
    const item = {
      id: novoId(),
      nome: (dados.nome || '').trim(),
      nasc: (dados.nasc || '').trim(),
      sexo: dados.sexo || '',
      cpf: (dados.cpf || '').trim(),
      cns: (dados.cns || '').trim(),
      telefone: (dados.telefone || '').trim(),
      mae: (dados.mae || '').trim(),
      pecId: dados.pecId ? String(dados.pecId) : '',
      prioridade: pri,
      motivo: (dados.motivo || '').trim(),
      origem: (dados.origem || '').trim(),
      obs: (dados.obs || '').trim(),
      dataEncaminhamento: dados.dataEncaminhamento || hojeISO(),
      status: 'aguardando',
      criadoEm: agora,
      atualizadoEm: agora,
      inicioEm: '',
      encerradoEm: '',
      desfecho: '',
      historico: [registro('Entrou na fila com prioridade ' + pri)]
    };
    lista.push(item);
    await salvarTudo(lista);
    return item;
  }

  async function atualizar(id, mudancas, acao) {
    const lista = await listar();
    const i = lista.findIndex((x) => x.id === id);
    if (i < 0) return null;
    lista[i] = Object.assign({}, lista[i], mudancas, { atualizadoEm: new Date().toISOString() });
    if (acao) lista[i].historico = (lista[i].historico || []).concat(registro(acao));
    await salvarTudo(lista);
    return lista[i];
  }

  async function remover(id) {
    const lista = await listar();
    const exc = await listarExcluidos();
    exc[id] = new Date().toISOString();
    await chrome.storage.local.set({
      [CHAVE]: lista.filter((x) => x.id !== id),
      [CHAVE_EXCLUIDOS]: exc
    });
  }

  /* Encaminhamento ainda aberto (fila ou acompanhamento) do mesmo paciente */
  function acharAberto(lista, nome, nasc) {
    return lista.find((x) => x.status !== 'encerrado' && mesmoPaciente(x.nome, x.nasc, nome, nasc)) || null;
  }

  async function lerChave(chave, padrao) {
    const r = await chrome.storage.local.get(chave);
    return r[chave] == null ? padrao : r[chave];
  }

  /* Código do login Google: vem do config.js (distribuição) ou foi colado pelo suporte na própria tela */
  async function idClienteGoogle() {
    const fixo = typeof FP_CONFIG !== 'undefined' ? FP_CONFIG.GOOGLE_CLIENT_ID : '';
    return fixo || (await lerChave('fp_google_client_id', ''));
  }

  async function lerMeta() {
    return lerChave(CHAVE_META, {});
  }

  async function gravarMeta(mudancas) {
    const atual = await lerMeta();
    await chrome.storage.local.set({ [CHAVE_META]: Object.assign({}, atual, mudancas) });
  }

  return {
    CHAVE, CHAVE_EXCLUIDOS, CHAVE_META, CHAVE_NUVEM, CHAVE_OPS, CHAVE_ESCOLHA, CHAVE_AGENDA,
    PRIORIDADES, DESFECHOS,
    norm, brParaData, mesmoPaciente, hojeISO, isoParaBR, diasDesde, idade, horaBR, novoId,
    listar, salvarTudo, listarExcluidos, adicionar, atualizar, remover, acharAberto,
    lerChave, lerMeta, gravarMeta, idClienteGoogle
  };
})();
