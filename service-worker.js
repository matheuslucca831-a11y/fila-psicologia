/* Serviço de fundo: abre a tela da fila e cuida da cópia na nuvem. Nenhum estado fica em variáveis. */
importScripts('config.js', 'comum.js', 'nuvem.js');

const URL_PAINEL = chrome.runtime.getURL('painel/painel.html');

async function abrirPainel() {
  try {
    const contextos = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
    const aberto = contextos.find((c) => (c.documentUrl || '').startsWith(URL_PAINEL));
    if (aberto && aberto.tabId >= 0) {
      await chrome.tabs.update(aberto.tabId, { active: true });
      if (aberto.windowId >= 0) await chrome.windows.update(aberto.windowId, { focused: true });
      return;
    }
  } catch (e) {
    console.warn('Fila Psicologia: não foi possível localizar a aba aberta', e);
  }
  await chrome.tabs.create({ url: URL_PAINEL });
}

chrome.action.onClicked.addListener(() => {
  abrirPainel();
});

/* ---------- atualização automática ----------
 * O atualizador do Windows (pasta "atualizador") baixa a versão nova do GitHub para ESTA pasta.
 * A extensão confere a cada 5 minutos se o manifest.json do disco mudou de versão: sem a tela da fila
 * aberta, recarrega sozinha; com ela aberta, avisa e recarrega assim que a tela for fechada. */
const VERSAO_CARREGADA = chrome.runtime.getManifest().version;

function versaoMaior(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

async function verificarAtualizacao() {
  try {
    const r = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + Date.now(), { cache: 'no-store' });
    const nova = (await r.json()).version;
    if (!nova || !versaoMaior(nova, VERSAO_CARREGADA)) return;
    const telas = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
    if (!telas.length) {
      chrome.runtime.reload();
      return;
    }
    await chrome.storage.local.set({ fp_nova_versao: nova });
  } catch (e) {
    /* manifest no meio da cópia: tenta de novo no próximo alarme */
  }
}

chrome.storage.local.get('fp_nova_versao').then((r) => {
  if (r.fp_nova_versao && !versaoMaior(r.fp_nova_versao, VERSAO_CARREGADA)) chrome.storage.local.remove('fp_nova_versao');
}).catch(() => {});

/* Depois de atualizar, liga de novo o botão Ψ nas abas do PEC já abertas (sem precisar de F5) */
chrome.runtime.onInstalled.addListener(async (det) => {
  if (det.reason !== 'update') return;
  try {
    const abas = await chrome.tabs.query({ url: ['https://esuss.saosebastiao.sp.gov.br/*', 'http://esuss.saosebastiao.sp.gov.br/*'] });
    for (const aba of abas) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: aba.id }, world: 'MAIN', files: ['pec/ponte.js'] });
        await chrome.scripting.executeScript({ target: { tabId: aba.id }, files: ['comum.js', 'pec/pec.js'] });
      } catch (e) { /* aba fechada ou sem acesso */ }
    }
  } catch (e) { /* ignora */ }
});

/* ---------- agenda da sincronização ---------- */
async function garantirAlarmes() {
  if (!(await chrome.alarms.get('fp-sync-periodica'))) await chrome.alarms.create('fp-sync-periodica', { periodInMinutes: 15 });
  if (!(await chrome.alarms.get('fp-atualizacao'))) await chrome.alarms.create('fp-atualizacao', { periodInMinutes: 5 });
}
chrome.runtime.onInstalled.addListener(garantirAlarmes);
chrome.runtime.onStartup.addListener(async () => {
  await garantirAlarmes();
  await chrome.alarms.create('fp-sync', { delayInMinutes: 0.5 });
  verificarAtualizacao();
});

garantirAlarmes();

chrome.storage.onChanged.addListener((mudancas, area) => {
  if (area !== 'local') return;
  if (mudancas[FP.CHAVE] || mudancas[FP.CHAVE_EXCLUIDOS]) {
    // espera meio minuto: várias mudanças seguidas viram um envio só
    chrome.alarms.create('fp-sync', { delayInMinutes: 0.5 });
  }
});

chrome.alarms.onAlarm.addListener(async (alarme) => {
  if (alarme.name === 'fp-sync' || alarme.name === 'fp-sync-periodica') {
    await FP_NUVEM.sincronizar(false);
  }
  if (alarme.name === 'fp-atualizacao') await verificarAtualizacao();
});

/* ---------- mensagens da tela da fila e do PEC ---------- */
const ACOES = {
  'abrir-painel': () => abrirPainel(),
  'recarregar-extensao': () => { setTimeout(() => chrome.runtime.reload(), 200); return true; },
  'verificar-atualizacao': () => verificarAtualizacao(),
  'nuvem-entrar': () => FP_NUVEM.entrar(),
  'nuvem-senha': (msg) => FP_NUVEM.definirSenha(msg.senha),
  'nuvem-sincronizar': () => FP_NUVEM.sincronizar(true),
  'nuvem-desconectar': () => FP_NUVEM.desconectar()
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const acao = msg && ACOES[msg.tipo];
  if (!acao) return false;
  (async () => {
    try {
      sendResponse({ ok: true, resultado: await acao(msg) });
    } catch (e) {
      sendResponse({ ok: false, erro: e && e.message ? e.message : String(e) });
    }
  })();
  return true;
});
