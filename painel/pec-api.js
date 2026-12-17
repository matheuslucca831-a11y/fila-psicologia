/* Conversa com a API do e-SUS PEC a partir da tela da fila.
 * O PEC não tem API oficial para agenda: usamos as mesmas chamadas que as telas do PEC fazem,
 * aprendidas pela ponte (pec/ponte.js) enquanto o psicólogo usa o PEC normalmente. */
var PEC = (function () {
  const PADROES_PEC = ['https://esuss.saosebastiao.sp.gov.br/*', 'http://esuss.saosebastiao.sp.gov.br/*'];
  const DIA = 86400000;

  function erro(msg, codigo) {
    const e = new Error(msg);
    e.codigo = codigo || '';
    return e;
  }

  /* ---------------- aba do PEC ---------------- */
  async function abaDoPec() {
    const abas = await chrome.tabs.query({ url: PADROES_PEC });
    if (!abas.length) throw erro('Abra o e-SUS PEC em uma aba deste navegador e entre com o seu login.', 'sem-aba');
    abas.sort((a, b) => (b.active - a.active) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)));
    for (const aba of abas) {
      try {
        const r = await chrome.tabs.sendMessage(aba.id, { tipo: 'pec-status' });
        if (r && r.ok) return aba;
      } catch (e) { /* aba sem a extensão carregada */ }
    }
    throw erro('A aba do PEC está aberta, mas precisa ser recarregada (F5) para a extensão funcionar nela.', 'recarregar');
  }

  async function chamar(op, variables) {
    const aba = await abaDoPec();
    const r = await chrome.tabs.sendMessage(aba.id, {
      tipo: 'pec-gql', url: op.url, operationName: op.operationName || null,
      query: op.query, variables, cabecalhos: op.cabecalhos || {}
    });
    if (!r) throw erro('A aba do PEC não respondeu. Recarregue o PEC (F5).');
    if (r.status === 401 || r.status === 403) throw erro('O login do PEC expirou. Entre de novo no PEC.', 'login');
    if (!r.ok && !r.json) throw erro('O PEC respondeu com erro ' + r.status + (r.erro ? ' (' + r.erro + ')' : '') + '.');
    const j = r.json || {};
    if (j.errors && j.errors.length) {
      const msg = j.errors.map((e) => e.message).filter(Boolean).join(' · ');
      throw erro('O PEC recusou: ' + (msg || 'erro sem descrição'), 'recusado');
    }
    return j.data || {};
  }

  /* ---------------- operações aprendidas ---------------- */
  async function listarOps() {
    const ops = await FP.lerChave(FP.CHAVE_OPS, {});
    return Object.values(ops).sort((a, b) => String(b.capturadoEm).localeCompare(String(a.capturadoEm)));
  }

  function temData(v) {
    return /\d{4}-\d{2}-\d{2}|\b1[5-9]\d{11}\b|\d{2}\/\d{2}\/\d{4}/.test(JSON.stringify(v || {}));
  }

  function pontosAgenda(op) {
    if (op.tipo !== 'query') return -1;
    const nome = op.operationName || '';
    const txt = nome + ' ' + op.query.slice(0, 400);
    let p = 0;
    if (/agenda/i.test(nome)) p += 4;
    if (/agendamentos|agendad/i.test(txt)) p += 3;
    if (/lotacao/i.test(JSON.stringify(op.variables))) p += 2;
    if (temData(op.variables)) p += 3; else p -= 5;
    if (/cidadaoId/i.test(JSON.stringify(op.variables))) p -= 4; // agenda de um paciente só
    if (/horario|disponib|config|feriado|fechamento/i.test(nome)) p -= 3;
    return p;
  }

  function pontosAgendar(op) {
    if (op.tipo !== 'mutation') return -1;
    const nome = (op.operationName || '') + ' ' + op.query.slice(0, 200);
    let p = 0;
    if (/agend/i.test(nome)) p += 3;
    if (/salvar|save|criar|create|incluir|cadastr|inserir|novo/i.test(nome)) p += 3;
    if (/cancel|exclu|remov|delet|falt|situacao|status|reserva|bloque|editar|alterar|remarc/i.test(nome)) p -= 6;
    if (!/cidadao/i.test(JSON.stringify(op.variables))) p -= 4;
    if (temData(op.variables)) p += 2;
    return p;
  }

  async function escolhidas() {
    const ops = await listarOps();
    const escolha = await FP.lerChave(FP.CHAVE_ESCOLHA, {});
    const pegar = (chave, pontos) => {
      if (chave) {
        const o = ops.find((x) => x.chave === chave);
        if (o) return o;
      }
      const cand = ops.map((o) => [pontos(o), o]).filter(([p]) => p > 0).sort((a, b) => b[0] - a[0]);
      return cand.length ? cand[0][1] : null;
    };
    return { ops, agenda: pegar(escolha.agenda, pontosAgenda), agendar: pegar(escolha.agendar, pontosAgendar) };
  }

  /* ---------------- datas dentro das variáveis ---------------- */
  const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
  const RE_DATAHORA = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
  const RE_BR = /^(\d{2})\/(\d{2})\/(\d{4})$/;
  const RE_HORA = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
  const ehEpoch = (v) => typeof v === 'number' && v > 1.2e12 && v < 4.2e12;
  const ehEpochTexto = (v) => typeof v === 'string' && /^\d{13}$/.test(v) && ehEpoch(Number(v));
  const p2 = (n) => String(n).padStart(2, '0');

  function percorrer(obj, fn, caminho) {
    caminho = caminho || [];
    if (Array.isArray(obj)) return obj.map((v, i) => percorrer(v, fn, caminho.concat(i)));
    if (obj && typeof obj === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(obj)) out[k] = percorrer(v, fn, caminho.concat(k));
      return out;
    }
    return fn(obj, caminho);
  }

  function dataLocal(iso) {
    const m = String(iso).match(RE_DATA);
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  function isoLocal(d) {
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  function formatarComoOriginal(original, ms) {
    const d = new Date(ms);
    const m = original.match(RE_DATAHORA);
    if (m[7] === 'Z') return d.toISOString().replace(/\.\d{3}Z$/, m[0].includes('.') ? '.000Z' : 'Z');
    let s = isoLocal(d) + original.charAt(10) + p2(d.getHours()) + ':' + p2(d.getMinutes());
    if (m[6] !== undefined) s += ':' + p2(d.getSeconds());
    if (m[7]) {
      const off = -d.getTimezoneOffset();
      const sinal = off >= 0 ? '+' : '-';
      s += sinal + p2(Math.floor(Math.abs(off) / 60)) + (m[7].includes(':') ? ':' : '') + p2(Math.abs(off) % 60);
    }
    return s;
  }

  /* Primeira data que aparece nas variáveis (referência para deslocar) */
  function dataReferencia(vars) {
    let menor = null;
    percorrer(vars, (v) => {
      let d = null;
      if (typeof v === 'string' && RE_DATA.test(v)) d = dataLocal(v);
      else if (typeof v === 'string' && RE_DATAHORA.test(v)) d = new Date(Date.parse(v));
      else if (typeof v === 'string' && RE_BR.test(v)) { const m = v.match(RE_BR); d = new Date(+m[3], +m[2] - 1, +m[1]); }
      else if (ehEpoch(v) || ehEpochTexto(v)) d = new Date(Number(v));
      if (d && !isNaN(d)) {
        d.setHours(0, 0, 0, 0);
        if (!menor || d < menor) menor = d;
      }
      return v;
    });
    return menor;
  }

  /* Desloca todas as datas das variáveis em N dias (mantém intervalos como "de-até") */
  function deslocarDias(vars, dias) {
    const ms = dias * DIA;
    return percorrer(vars, (v) => {
      if (typeof v === 'string' && RE_DATA.test(v)) { const d = dataLocal(v); d.setDate(d.getDate() + dias); return isoLocal(d); }
      if (typeof v === 'string' && RE_DATAHORA.test(v)) return formatarComoOriginal(v, Date.parse(v) + ms);
      if (typeof v === 'string' && RE_BR.test(v)) {
        const m = v.match(RE_BR); const d = new Date(+m[3], +m[2] - 1, +m[1]); d.setDate(d.getDate() + dias);
        return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear();
      }
      if (ehEpoch(v)) return v + ms;
      if (ehEpochTexto(v)) return String(Number(v) + ms);
      return v;
    });
  }

  function ampliarPaginacao(vars) {
    return percorrer(vars, (v, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      if (typeof v === 'number' && /^(size|pageSize|limit|tamanho|first|quantidade)$/i.test(k) && v < 300) return 300;
      if (typeof v === 'number' && /^(page|pagina|offset)$/i.test(k)) return 0;
      return v;
    });
  }

  /* ---------------- leitura dos agendamentos na resposta ---------------- */
  const RE_NAO_CIDADAO = /profissional|lotacao|equipe|unidade|usuario|ubs|cbo|criador|responsavel|municipio|local/i;

  function paraMs(v) {
    if (ehEpoch(v) || ehEpochTexto(v)) return Number(v);
    if (typeof v === 'string' && RE_DATAHORA.test(v)) return Date.parse(v);
    return null;
  }

  function nascBR(v) {
    if (v == null) return '';
    if (typeof v === 'string' && RE_BR.test(v)) return v;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return FP.isoParaBR(v);
    const ms = paraMs(v);
    if (ms) { const d = new Date(ms); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear(); }
    return '';
  }

  function textoSituacao(v) {
    if (!v) return '';
    if (typeof v === 'object') v = v.descricao || v.nome || v.situacao || v.status || '';
    v = String(v);
    if (/^[A-Z0-9_]+$/.test(v)) v = v.toLowerCase().replace(/_/g, ' ');
    return v.charAt(0).toUpperCase() + v.slice(1);
  }

  function telefoneDe(c) {
    const fontes = [c, c.contato || {}];
    for (const f of fontes) {
      const t = f.telefoneCelular || f.telefoneContato || f.telefone || f.celular || f.telefoneResidencial;
      if (t) return String(t);
    }
    return '';
  }

  function acharCidadao(o) {
    let melhor = null;
    for (const [k, v] of Object.entries(o)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      if (typeof v.nome !== 'string' && typeof v.nomeSocial !== 'string') continue;
      if (RE_NAO_CIDADAO.test(k)) continue;
      const pontos = (/cidadao|paciente|pessoa/i.test(k) ? 2 : 0) + (Object.keys(v).some((x) => /nasc|cpf|cns/i.test(x)) ? 2 : 0);
      if (!melhor || pontos > melhor.pontos) melhor = { k, v, pontos };
    }
    return melhor ? melhor.v : null;
  }

  function inicioDoObjeto(o) {
    let ms = null;
    let data = '';
    let hora = '';
    for (const [k, v] of Object.entries(o)) {
      if (!/horario|hora|inicio|data|quando|dia/i.test(k) || /nasc|criac|cadastro|atualiz|fim|final|termino/i.test(k)) continue;
      const x = paraMs(v);
      if (x && ms == null) ms = x;
      if (typeof v === 'string' && RE_DATA.test(v)) data = v;
      if (typeof v === 'string' && RE_HORA.test(v)) hora = v;
    }
    if (ms == null && data) {
      const d = dataLocal(data);
      if (hora) { const m = hora.match(RE_HORA); d.setHours(+m[1], +m[2], 0, 0); }
      ms = d.getTime();
    }
    return ms;
  }

  function extrairAgendamentos(dados) {
    const achados = new Map();
    (function andar(no) {
      if (Array.isArray(no)) { no.forEach(andar); return; }
      if (!no || typeof no !== 'object') return;
      const cid = acharCidadao(no);
      const inicio = cid ? inicioDoObjeto(no) : null;
      if (cid && inicio) {
        const situacao = Object.entries(no).find(([k]) => /situacao|status/i.test(k));
        const item = {
          id: no.id != null ? String(no.id) : '',
          inicio,
          nome: (cid.nomeSocial || cid.nome || '').trim(),
          nasc: nascBR(cid.dataNascimento || cid.nascimento || cid.dtNascimento),
          cpf: cid.cpf || '',
          cns: cid.cns || '',
          telefone: telefoneDe(cid),
          cidadaoId: cid.id != null ? String(cid.id) : '',
          situacao: situacao ? textoSituacao(situacao[1]) : ''
        };
        achados.set(item.id || item.cidadaoId + '|' + inicio, item);
        return; // não desce dentro do agendamento
      }
      Object.values(no).forEach(andar);
    })(dados);
    return Array.from(achados.values()).sort((a, b) => a.inicio - b.inicio);
  }

  /* ---------------- ler a agenda de um dia ---------------- */
  async function lerDia(dataISO) {
    const { agenda } = await escolhidas();
    if (!agenda) throw erro('Abra a sua Agenda no PEC uma vez, com a extensão ligada, para ela aprender como a agenda é lida.', 'sem-modelo');
    const ref = dataReferencia(agenda.variables);
    if (!ref) throw erro('O modelo de agenda aprendido não tem data. Escolha outro em "Conexão com o PEC".', 'modelo-ruim');
    const alvo = dataLocal(dataISO);
    const dias = Math.round((alvo - ref) / DIA);
    const vars = ampliarPaginacao(deslocarDias(agenda.variables, dias));
    const dados = await chamar(agenda, vars);
    const todos = extrairAgendamentos(dados);
    const doDia = todos.filter((a) => isoLocal(new Date(a.inicio)) === dataISO);
    const cache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    cache[dataISO] = { lidoEm: new Date().toISOString(), itens: doDia };
    const limite = isoLocal(new Date(Date.now() - 60 * DIA));
    Object.keys(cache).forEach((k) => { if (k < limite) delete cache[k]; });
    await chrome.storage.local.set({ [FP.CHAVE_AGENDA]: cache });
    return doDia;
  }

  /* ---------------- montar um agendamento a partir do modelo ---------------- */
  const RE_DADO_PESSOAL = /^(telefone|telefoneCelular|telefoneContato|telefoneResidencial|celular|email|cpf|cns|nomeCidadao|nomeSocial)$/i;

  function montarAgendamento(op, alvo) {
    // alvo: { pecId, inicioMs, obs, telefone, email }
    const vars = op.variables || {};
    let refMs = null;
    let refData = null;
    let refHora = null;
    percorrer(vars, (v, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      if (/nasc/i.test(k)) return v;
      const ms = paraMs(v);
      if (ms && (refMs == null || ms < refMs)) refMs = ms;
      if (typeof v === 'string' && RE_DATA.test(v) && !refData) refData = v;
      if (typeof v === 'string' && RE_HORA.test(v) && (!refHora || v < refHora)) refHora = v;
      return v;
    });
    if (refMs == null && refData) {
      const d = dataLocal(refData);
      if (refHora) { const m = refHora.match(RE_HORA); d.setHours(+m[1], +m[2], 0, 0); }
      refMs = d.getTime();
    }
    if (refMs == null) throw erro('Não achei a data/horário no modelo de agendamento aprendido.', 'modelo-ruim');
    const delta = alvo.inicioMs - refMs;
    const inicioDia = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const deltaDias = Math.round((inicioDia(alvo.inicioMs) - inicioDia(refMs)) / DIA);
    const mudancas = [];
    let achouCidadao = false;
    let caminhoCidadao = null;

    const novas = percorrer(vars, (v, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      const pai = String(caminho[caminho.length - 2] || '');
      const rotulo = caminho.join('.');
      let novo = v;
      const ehCampoCidadao = /^cidadaoId$/i.test(k) || (/^id$/i.test(k) && /^cidadao$/i.test(pai)) ||
        (/^cidadao$/i.test(k) && (typeof v === 'string' || typeof v === 'number'));
      if (ehCampoCidadao && v != null) {
        novo = typeof v === 'number' ? Number(alvo.pecId) : String(alvo.pecId);
        achouCidadao = true;
        caminhoCidadao = caminho;
      } else if (/nasc/i.test(k)) {
        novo = v;
      } else if (paraMs(v)) {
        const ms = paraMs(v) + delta;
        novo = ehEpoch(v) ? ms : ehEpochTexto(v) ? String(ms) : formatarComoOriginal(v, ms);
      } else if (typeof v === 'string' && RE_DATA.test(v)) {
        const d = dataLocal(v);
        d.setDate(d.getDate() + deltaDias);
        novo = isoLocal(d);
      } else if (typeof v === 'string' && RE_HORA.test(v)) {
        const m = v.match(RE_HORA);
        const d = new Date(2000, 0, 1, +m[1], +m[2], +(m[3] || 0));
        d.setTime(d.getTime() + (delta % DIA + DIA) % DIA);
        novo = p2(d.getHours()) + ':' + p2(d.getMinutes()) + (m[3] !== undefined ? ':' + p2(d.getSeconds()) : '');
      } else if (/observa/i.test(k) && (typeof v === 'string' || v == null)) {
        novo = alvo.obs || (v == null ? v : '');
      } else if (RE_DADO_PESSOAL.test(k) && (typeof v === 'string' || v == null)) {
        novo = /email/i.test(k) ? alvo.email || '' : /telefone|celular/i.test(k) ? alvo.telefone || '' : '';
        if (v == null && !novo) novo = v;
      }
      if (JSON.stringify(novo) !== JSON.stringify(v)) mudancas.push({ campo: rotulo, antes: v, depois: novo });
      return novo;
    });
    if (!achouCidadao) throw erro('O modelo de agendamento aprendido não tem o campo do cidadão. Escolha outro em "Conexão com o PEC".', 'modelo-ruim');
    // Observação: se o modelo não tinha o campo, coloca junto do campo do cidadão
    let obsAdicionada = false;
    if (alvo.obs && !/"observa/i.test(JSON.stringify(vars))) {
      let alvoObj = novas;
      caminhoCidadao.slice(0, -1).forEach((c) => (alvoObj = alvoObj[c]));
      alvoObj.observacao = alvo.obs;
      obsAdicionada = true;
      mudancas.push({ campo: caminhoCidadao.slice(0, -1).concat('observacao').join('.'), antes: undefined, depois: alvo.obs });
    }
    return { variables: novas, mudancas, duracaoMin: duracaoDoModelo(vars), obsAdicionada, caminhoObs: obsAdicionada ? caminhoCidadao.slice(0, -1) : null };
  }

  function duracaoDoModelo(vars) {
    const lista = [];
    percorrer(vars, (v, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      const ms = /nasc/i.test(k) ? null : paraMs(v);
      if (ms) lista.push(ms);
      return v;
    });
    if (lista.length < 2) return null;
    const min = Math.round((Math.max(...lista) - Math.min(...lista)) / 60000);
    return min > 0 && min <= 240 ? min : null;
  }

  /* ---------------- lotação (a agenda do profissional) ---------------- */
  function acharValor(obj, re) {
    let achado;
    percorrer(obj, (v, caminho) => {
      if (achado === undefined && re.test(String(caminho[caminho.length - 1] || '')) && (typeof v === 'string' || typeof v === 'number')) achado = v;
      return v;
    });
    return achado;
  }

  /* Coloca a lotação da agenda lida em outra chamada (para tudo falar da mesma agenda) */
  function comLotacao(vars, lotacaoId, chaveId) {
    if (lotacaoId == null) return vars;
    return percorrer(vars, (v, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      if (/^lotacaoId$/i.test(k) || /^lotacao$/i.test(k) || (chaveId && k === chaveId && caminho.length === 1)) {
        return typeof v === 'number' ? Number(lotacaoId) : String(lotacaoId);
      }
      return v;
    });
  }

  async function lotacaoAtual() {
    const { agenda } = await escolhidas();
    return agenda ? acharValor(agenda.variables, /^lotacaoId$/i) : undefined;
  }

  async function opPorNome(re) {
    const ops = await listarOps();
    return ops.find((o) => o.tipo === 'query' && re.test(o.query)) || null;
  }

  /* Nome, CBO e equipe do profissional da agenda */
  async function profissional() {
    const op = await opPorNome(/lotacao\s*\(\s*id:/);
    const lot = await lotacaoAtual();
    if (!op || lot == null) return null;
    const dados = await chamar(op, comLotacao(op.variables, lot, 'id'));
    const l = dados.lotacao || {};
    return {
      nome: l.profissional ? l.profissional.nomeSocial || l.profissional.nome : '',
      cbo: l.cbo ? l.cbo.nome : '',
      equipe: l.equipe ? l.equipe.nome : ''
    };
  }

  /* Dias do mês com agenda disponível (pela mesma chamada do calendário do PEC) */
  async function diasDoMes(ano, mes) {
    const op = await opPorNome(/mesAgenda\s*\(/);
    const lot = await lotacaoAtual();
    if (!op) return null;
    const vars = percorrer(comLotacao(op.variables, lot), (v, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      if (k === 'ano') return ano;
      if (k === 'mes') return mes;
      return v;
    });
    const dados = await chamar(op, vars);
    const dias = (dados.mesAgenda && dados.mesAgenda.dias) || [];
    const mapa = {};
    dias.forEach((d) => {
      const ms = paraMs(d.data);
      const iso = ms ? isoLocal(new Date(ms)) : String(d.data || '').slice(0, 10);
      if (iso) mapa[iso] = String(d.status || '');
    });
    const valores = Object.values(mapa);
    const temDispon = valores.some((v) => /dispon/i.test(v));
    const disponiveis = {};
    Object.entries(mapa).forEach(([iso, st]) => {
      disponiveis[iso] = temDispon ? /dispon/i.test(st) && !/indispon/i.test(st) : !!st && !/fech|indisp|sem|bloq|inativ/i.test(st);
    });
    return disponiveis;
  }

  /* Situação da ligação com o PEC, sem lançar erro */
  async function situacao() {
    const r = { aba: false, abaMsg: '', agenda: null, agendar: null, horarios: null };
    const esc = await escolhidas();
    r.agenda = esc.agenda;
    r.agendar = esc.agendar;
    r.horarios = esc.ops.find((o) => o.tipo === 'query' && /horariosAgenda\s*\(/.test(o.query)) || null;
    try {
      await abaDoPec();
      r.aba = true;
    } catch (e) {
      r.abaMsg = e.message;
      r.abaCodigo = e.codigo;
    }
    return r;
  }

  /* Horários da agenda do profissional num dia (livres e ocupados), pela mesma chamada da tela do PEC */
  async function horariosDoDia(dataISO) {
    const { ops } = await escolhidas();
    const op = ops.find((o) => o.tipo === 'query' && /horariosAgenda\s*\(/.test(o.query));
    if (!op) return null;
    const base = comLotacao(op.variables, await lotacaoAtual());
    const ref = dataReferencia(base);
    const vars = ref ? deslocarDias(base, Math.round((dataLocal(dataISO) - ref) / DIA)) : base;
    const dados = await chamar(op, vars);
    const lista = [];
    (function andar(no) {
      if (Array.isArray(no)) { no.forEach(andar); return; }
      if (!no || typeof no !== 'object') return;
      if ('horario' in no && ('isOcupado' in no || 'duracao' in no)) {
        let ms = paraMs(no.horario);
        if (ms == null && typeof no.horario === 'string' && RE_HORA.test(no.horario)) {
          const m = no.horario.match(RE_HORA);
          const d = dataLocal(dataISO);
          d.setHours(+m[1], +m[2], 0, 0);
          ms = d.getTime();
        }
        if (ms != null) lista.push({ inicio: ms, ocupado: !!no.isOcupado || !!no.isReservadoAgendaOnline, duracao: no.duracao || null });
        return;
      }
      Object.values(no).forEach(andar);
    })(dados);
    return lista.sort((a, b) => a.inicio - b.inicio);
  }

  /* Lê em segundo plano os próximos dias úteis que estiverem desatualizados */
  async function atualizarProximos(dias, maxMinutos, aoProgredir) {
    const cache = await FP.lerChave(FP.CHAVE_AGENDA, {});
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    let lidos = 0;
    for (let i = 0; i < dias; i++, d.setDate(d.getDate() + 1)) {
      if (d.getDay() === 0 || d.getDay() === 6) continue;
      const iso = isoLocal(d);
      const c = cache[iso];
      if (c && Date.now() - Date.parse(c.lidoEm) < maxMinutos * 60000) continue;
      if (aoProgredir) aoProgredir(iso);
      await lerDia(iso);
      lidos++;
    }
    return lidos;
  }

  async function agendar(alvo) {
    const { agendar: op } = await escolhidas();
    if (!op) throw erro('Faça um agendamento pelo PEC uma vez, com a extensão ligada, para ela aprender como o PEC grava.', 'sem-modelo');
    const m = montarAgendamento(op, alvo);
    const dados = await chamar(op, comLotacao(m.variables, await lotacaoAtual()));
    return { dados, variaveis: m.variables };
  }

  /* ---------------- diagnóstico (sem dados pessoais) ---------------- */
  function mascarar(v) {
    return percorrer(v, (x, caminho) => {
      const k = String(caminho[caminho.length - 1] || '');
      if (typeof x === 'string') {
        if (RE_DATA.test(x) || RE_DATAHORA.test(x) || RE_HORA.test(x) || ehEpochTexto(x)) return x;
        if (/^[A-Z][A-Z0-9_]{1,40}$/.test(x)) return x; // valores fixos (situação, tipo)
        if (/^\d+$/.test(x) && /id$/i.test(k)) return '<id>';
        return '<texto ' + x.length + '>';
      }
      if (typeof x === 'number' && /cpf|cns|telefone/i.test(k)) return '<número>';
      return x;
    });
  }

  async function diagnostico() {
    const { ops, agenda, agendar: opAgendar } = await escolhidas();
    const saida = {
      app: 'fila-psicologia', versao: chrome.runtime.getManifest().version, geradoEm: new Date().toISOString(),
      escolhidas: { agenda: agenda && agenda.chave, agendar: opAgendar && opAgendar.chave },
      operacoes: ops.map((o) => ({
        chave: o.chave, tipo: o.tipo, operationName: o.operationName, url: o.url, vezes: o.vezes,
        capturadoEm: o.capturadoEm, cabecalhos: Object.keys(o.cabecalhos || {}),
        query: o.query, variables: mascarar(o.variables),
        pontosAgenda: pontosAgenda(o), pontosAgendar: pontosAgendar(o)
      }))
    };
    try {
      const intro = await chamarConsulta(`query FpIntrospeccao { __type(name: "CriarAgendamentoConsultaInput") { name inputFields { name type { kind name ofType { kind name } } } } }`);
      saida.introspeccao = intro;
    } catch (e) {
      saida.introspeccao = { erro: e.message };
    }
    if (agenda) {
      try {
        const ref = dataReferencia(agenda.variables);
        const vars = ref ? deslocarDias(agenda.variables, Math.round((new Date().setHours(0, 0, 0, 0) - ref) / DIA)) : agenda.variables;
        const dados = await chamar(agenda, ampliarPaginacao(vars));
        saida.respostaAgendaHoje = mascarar(dados);
        saida.agendamentosReconhecidos = extrairAgendamentos(dados).length;
      } catch (e) {
        saida.respostaAgendaHoje = { erro: e.message };
      }
    }
    return saida;
  }

  async function chamarConsulta(query) {
    const ops = await listarOps();
    const base = ops[0] || {};
    return chamar({ url: base.url, cabecalhos: base.cabecalhos, query, operationName: null }, {});
  }

  return {
    abaDoPec, chamar, listarOps, escolhidas, pontosAgenda, pontosAgendar,
    lerDia, agendar, montarAgendamento, situacao, profissional, diasDoMes, lotacaoAtual, comLotacao, horariosDoDia, atualizarProximos, extrairAgendamentos, deslocarDias, dataReferencia,
    diagnostico, mascarar, isoLocal
  };
})();
