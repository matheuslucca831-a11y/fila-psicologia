/* Atualização automática: mostra se está ativa e ajuda a ativar (baixa e abre o ativador .bat). */
var ATUALIZACAO = (function () {
  const $ = (s) => document.querySelector(s);
  const P = () => window.PAINEL;
  const NOME_ARQUIVO = 'Ativar atualizacao - Fila da Psicologia.bat';
  let downloadId = null;
  let vigia = null;
  let estadoAnterior = null;

  /* O atualizador do Windows grava atualizador/estado.json cada vez que confere o GitHub */
  async function lerEstado() {
    try {
      const r = await fetch(chrome.runtime.getURL('atualizador/estado.json') + '?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return null;
      const e = await r.json();
      return e && e.verificadoEm ? e : null;
    } catch (e) {
      return null;
    }
  }

  const ativa = (e) => !!e && e.tarefa !== false;

  function quando(iso) {
    const ms = Date.parse(iso);
    if (!ms) return '';
    const min = Math.round((Date.now() - ms) / 60000);
    const hora = FP.isoParaBR(FP.hojeISO(new Date(ms))) + ' às ' + FP.horaBR(ms);
    return min < 2 ? 'agora há pouco (' + hora + ')' : min < 120 ? 'há ' + min + ' minutos (' + hora + ')' : hora;
  }

  async function desenharFaixaEMenu() {
    const e = await lerEstado();
    const pendente = await FP.lerChave('fp_nova_versao', '');
    $('#bola-atualizacao').className = 'bola ' + (ativa(e) ? 'azul' : 'vermelha');
    const faixa = $('#faixa-atualizacao');
    const btn = $('#btn-faixa-atualizacao');
    if (pendente) {
      $('#texto-atualizacao').textContent = 'A versão ' + pendente + ' já foi baixada. Ela entra sozinha quando esta tela for fechada.';
      btn.textContent = 'Aplicar agora';
      btn.dataset.acao = 'aplicar';
      faixa.hidden = false;
    } else if (!ativa(e)) {
      $('#texto-atualizacao').textContent = 'A atualização automática não está ativa neste computador.';
      btn.textContent = 'Ativar';
      btn.dataset.acao = 'ativar';
      faixa.hidden = false;
    } else {
      faixa.hidden = true;
    }
    return e;
  }

  function msg(texto, tipo) {
    const m = $('#atu-msg');
    m.textContent = texto || '';
    m.className = 'resultado ' + (tipo || '');
    m.hidden = !texto;
  }

  function passo(n) {
    ['#atu-p1', '#atu-p2', '#atu-p3'].forEach((s, i) => {
      const li = $(s);
      li.classList.toggle('feito', i + 1 < n);
      li.classList.toggle('atual', i + 1 === n);
      li.querySelector('.n').textContent = i + 1 < n ? '✔' : String(i + 1);
    });
  }

  async function desenharDialogo() {
    const e = await desenharFaixaEMenu();
    const ok = ativa(e);
    $('#atu-ativa').hidden = !ok;
    $('#atu-inativa').hidden = ok;
    $('#atu-acao').hidden = ok;
    if (ok) {
      $('#atu-pasta').hidden = true;
      $('#atu-permitir').hidden = true;
      $('#atu-detalhe').textContent = 'Versão instalada: ' + chrome.runtime.getManifest().version +
        (e.versaoRemota ? ' · versão no GitHub: ' + e.versaoRemota : '') + ' · última verificação: ' + quando(e.verificadoEm) + '.';
      if (e.erro) msg('A última verificação teve um problema: ' + e.erro, 'erro');
      if (estadoAnterior === false) msg('Pronto! A atualização automática está ativa.', 'ok');
    }
    estadoAnterior = ok;
    return ok;
  }

  async function abrir() {
    msg('');
    estadoAnterior = null;
    const ok = await desenharDialogo();
    if (!ok) {
      passo(downloadId == null ? 1 : 2);
      $('#atu-acao').textContent = downloadId == null ? 'Baixar o ativador' : 'Abrir o ativador';
    }
    if (!$('#dlg-atualizacao').open) $('#dlg-atualizacao').showModal();
    clearInterval(vigia);
    vigia = setInterval(async () => {
      if (!$('#dlg-atualizacao').open) { clearInterval(vigia); return; }
      if (await desenharDialogo()) { clearInterval(vigia); P().avisar('Atualização automática ativa.'); }
    }, 3000);
  }

  async function baixar() {
    msg('Baixando o ativador…');
    try {
      const r = await fetch(chrome.runtime.getURL('atualizador/ativar-atualizacao.bat'));
      const url = URL.createObjectURL(await r.blob());
      downloadId = await chrome.downloads.download({ url, filename: NOME_ARQUIVO, conflictAction: 'overwrite', saveAs: false });
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      msg('Não foi possível baixar: ' + (e.message || e) + '. Use a outra forma descrita acima.', 'erro');
    }
  }

  async function aoMudarDownload(d) {
    if (d.id !== downloadId) return;
    const [item] = await chrome.downloads.search({ id: downloadId });
    if (!item) return;
    if (item.state === 'in_progress' && item.danger && item.danger !== 'safe' && item.danger !== 'accepted') {
      msg('O navegador pediu confirmação para manter o arquivo. Clique em “Permitir o arquivo”.', '');
      $('#atu-permitir').hidden = false;
      return;
    }
    if (item.state === 'interrupted') {
      msg('O navegador bloqueou o arquivo (' + (item.error || 'motivo não informado') + '). Use a outra forma descrita acima.', 'erro');
      return;
    }
    if (item.state === 'complete') {
      $('#atu-permitir').hidden = true;
      $('#atu-pasta').hidden = false;
      passo(2);
      $('#atu-acao').textContent = 'Abrir o ativador';
      msg('Ativador baixado. Agora clique em “Abrir o ativador”.', 'ok');
    }
  }

  async function abrirAtivador() {
    try {
      await chrome.downloads.open(downloadId);
      passo(3);
      msg('Abrindo… Se aparecer a tela azul do Windows, clique em “Mais informações” e depois em “Executar assim mesmo”.', '');
    } catch (e) {
      msg('O navegador não deixou abrir o arquivo direto. Clique em “Mostrar na pasta” e dê dois cliques nele.', 'erro');
      $('#atu-pasta').hidden = false;
    }
  }

  function montar() {
    $('#versao-ext').textContent = 'versão ' + chrome.runtime.getManifest().version;
    $('#btn-atualizacao').addEventListener('click', abrir);
    $('#atu-fechar').addEventListener('click', () => $('#dlg-atualizacao').close());
    $('#atu-acao').addEventListener('click', async () => {
      if (downloadId == null) await baixar();
      else {
        const [item] = await chrome.downloads.search({ id: downloadId });
        if (!item || item.state !== 'complete' || !item.exists) { downloadId = null; await baixar(); } else await abrirAtivador();
      }
    });
    $('#atu-permitir').addEventListener('click', async () => {
      try { await chrome.downloads.acceptDanger(downloadId); } catch (e) { msg('Não foi possível permitir: ' + e.message, 'erro'); }
    });
    $('#atu-pasta').addEventListener('click', () => { try { chrome.downloads.show(downloadId); } catch (e) { /* ignora */ } });
    $('#btn-faixa-atualizacao').addEventListener('click', (e) => {
      if (e.currentTarget.dataset.acao === 'aplicar') chrome.runtime.sendMessage({ tipo: 'recarregar-extensao' });
      else abrir();
    });
    chrome.downloads.onChanged.addListener(aoMudarDownload);
    chrome.storage.onChanged.addListener((m, area) => { if (area === 'local' && m.fp_nova_versao) desenharFaixaEMenu(); });
    desenharFaixaEMenu();
    setInterval(desenharFaixaEMenu, 5 * 60000);
  }

  montar();
  return { abrir };
})();
