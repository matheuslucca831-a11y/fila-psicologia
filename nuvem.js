/* Cópia da fila no Google Drive do próprio psicólogo.
 * - Fica na pasta oculta do app no Drive (appDataFolder): não aparece na lista de arquivos dele
 *   e só esta extensão consegue ler.
 * - O conteúdo vai criptografado (AES-GCM) com uma senha que só o psicólogo sabe.
 * - Roda no serviço de fundo; a tela da fila só pede as ações. */
var FP_NUVEM = (function () {
  const C = FP_CONFIG;
  const SCOPES = 'https://www.googleapis.com/auth/drive.appdata openid email';
  const CHAVE_TOKEN = 'fp_nuvem_token'; // em chrome.storage.session (some ao fechar o navegador)
  const ITERACOES = 310000;
  const DIAS_GUARDAR_EXCLUSAO = 180;

  /* ---------------- utilidades ---------------- */
  const b64 = {
    de(buf) {
      let s = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    para(str) {
      const bin = atob(str);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
  };

  async function lerConfig() {
    return FP.lerChave(FP.CHAVE_NUVEM, {});
  }

  async function gravarConfig(mudancas) {
    const atual = await lerConfig();
    const novo = Object.assign({}, atual, mudancas);
    await chrome.storage.local.set({ [FP.CHAVE_NUVEM]: novo });
    return novo;
  }

  /* ---------------- criptografia ---------------- */
  async function derivarChave(senha, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: ITERACOES, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
  }

  async function chaveSalva(cfg) {
    if (!cfg.chave) return null;
    return crypto.subtle.importKey('jwk', cfg.chave, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  async function cifrar(chave, salt, objeto) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const dados = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, new TextEncoder().encode(JSON.stringify(objeto)));
    return { app: 'fila-psicologia', versao: 2, salt: b64.de(salt), iv: b64.de(iv), dados: b64.de(dados), geradoEm: new Date().toISOString() };
  }

  async function decifrar(chave, pacote) {
    const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.para(pacote.iv) }, chave, b64.para(pacote.dados));
    return JSON.parse(new TextDecoder().decode(claro));
  }

  /* ---------------- login Google ---------------- */
  function erroAmigavel(msg) {
    const e = new Error(msg);
    e.amigavel = true;
    return e;
  }

  async function obterToken(interativo, dica) {
    const s = await chrome.storage.session.get(CHAVE_TOKEN);
    const t = s[CHAVE_TOKEN];
    if (t && t.expira > Date.now() + 60000) return t.token;
    const idCliente = await FP.idClienteGoogle();
    if (!idCliente) throw erroAmigavel('A nuvem ainda não foi ativada nesta instalação. Fale com o suporte.');

    const url = new URL(C.AUTH_URL);
    url.searchParams.set('client_id', idCliente);
    url.searchParams.set('response_type', 'token');
    url.searchParams.set('redirect_uri', chrome.identity.getRedirectURL());
    url.searchParams.set('scope', SCOPES);
    url.searchParams.set('include_granted_scopes', 'true');
    if (dica) url.searchParams.set('login_hint', dica);
    if (!interativo) url.searchParams.set('prompt', 'none');
    else if (!dica) url.searchParams.set('prompt', 'select_account');

    let retorno;
    try {
      const opcoes = { url: url.href, interactive: !!interativo };
      if (!interativo) opcoes.timeoutMsForNonInteractive = 15000;
      retorno = await chrome.identity.launchWebAuthFlow(opcoes);
    } catch (e) {
      if (!interativo) throw erroAmigavel('É preciso entrar de novo na conta Google.');
      throw erroAmigavel('O login no Google foi cancelado ou não terminou.');
    }
    const frag = new URLSearchParams(new URL(retorno).hash.slice(1));
    if (frag.get('error')) throw erroAmigavel(interativo ? 'O Google recusou o login: ' + frag.get('error') : 'É preciso entrar de novo na conta Google.');
    const token = frag.get('access_token');
    if (!token) throw erroAmigavel('O Google não devolveu a autorização.');
    if (!/drive\.appdata/.test(frag.get('scope') || 'drive.appdata')) {
      throw erroAmigavel('Para usar a nuvem é preciso marcar a permissão do Google Drive na tela do Google.');
    }
    const expira = Date.now() + (Number(frag.get('expires_in')) || 3600) * 1000;
    await chrome.storage.session.set({ [CHAVE_TOKEN]: { token, expira } });
    return token;
  }

  async function chamar(token, url, opcoes) {
    const resp = await fetch(url, Object.assign({}, opcoes, {
      headers: Object.assign({ Authorization: 'Bearer ' + token }, (opcoes && opcoes.headers) || {})
    }));
    if (resp.status === 401) {
      await chrome.storage.session.remove(CHAVE_TOKEN);
      throw erroAmigavel('É preciso entrar de novo na conta Google.');
    }
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw erroAmigavel('O Google Drive respondeu com erro ' + resp.status + (txt ? ': ' + txt.slice(0, 160) : ''));
    }
    return resp;
  }

  /* ---------------- arquivo no Drive ---------------- */
  async function acharArquivo(token) {
    const q = encodeURIComponent("name = '" + C.ARQUIVO_NUVEM + "' and trashed = false");
    const r = await chamar(token, C.DRIVE_API + '/files?spaces=appDataFolder&q=' + q + '&fields=files(id,modifiedTime)&orderBy=modifiedTime desc');
    const j = await r.json();
    return j.files && j.files[0] ? j.files[0] : null;
  }

  async function baixar(token, id) {
    const r = await chamar(token, C.DRIVE_API + '/files/' + id + '?alt=media');
    return r.json();
  }

  async function enviar(token, id, pacote) {
    const corpo = JSON.stringify(pacote);
    if (id) {
      await chamar(token, C.DRIVE_UPLOAD + '/files/' + id + '?uploadType=media', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: corpo
      });
      return id;
    }
    const limite = 'fp' + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name: C.ARQUIVO_NUVEM, parents: ['appDataFolder'], mimeType: 'application/json' });
    const multi = '--' + limite + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
      '\r\n--' + limite + '\r\nContent-Type: application/json\r\n\r\n' + corpo + '\r\n--' + limite + '--';
    const r = await chamar(token, C.DRIVE_UPLOAD + '/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + limite }, body: multi
    });
    return (await r.json()).id;
  }

  /* ---------------- mesclagem entre computadores ---------------- */
  function mesclar(localFila, localExc, remFila, remExc) {
    const exc = Object.assign({}, remExc || {});
    Object.entries(localExc || {}).forEach(([id, em]) => {
      if (!exc[id] || exc[id] < em) exc[id] = em;
    });
    const limite = new Date(Date.now() - DIAS_GUARDAR_EXCLUSAO * 86400000).toISOString();
    Object.keys(exc).forEach((id) => {
      if (exc[id] < limite) delete exc[id];
    });
    const mapa = new Map();
    const quando = (x) => x.atualizadoEm || x.criadoEm || '';
    [].concat(remFila || [], localFila || []).forEach((x) => {
      if (!x || !x.id || exc[x.id]) return;
      const atual = mapa.get(x.id);
      if (!atual || quando(x) > quando(atual)) mapa.set(x.id, x);
    });
    return { fila: Array.from(mapa.values()), excluidos: exc };
  }

  const assinatura = (fila, exc) =>
    JSON.stringify([fila.map((x) => x.id + '|' + (x.atualizadoEm || '')).sort(), Object.keys(exc).sort()]);

  /* ---------------- ações ---------------- */

  /* Passo 1: entrar no Google e ver se já existe cópia (para saber se pede confirmação de senha) */
  async function entrar() {
    const token = await obterToken(true);
    const r = await chamar(token, C.USERINFO_URL);
    const info = await r.json();
    const arquivo = await acharArquivo(token);
    await gravarConfig({ email: info.email || '', fileId: arquivo ? arquivo.id : '', erro: '' });
    return { email: info.email || '', existe: !!arquivo };
  }

  /* Passo 2: senha. Se já existe cópia, a senha precisa abrir a cópia. */
  async function definirSenha(senha) {
    if (!senha || senha.length < 6) throw erroAmigavel('A senha precisa ter pelo menos 6 caracteres.');
    const cfg = await lerConfig();
    const token = await obterToken(false, cfg.email);
    const arquivo = await acharArquivo(token);
    let salt;
    let chave;
    if (arquivo) {
      const pacote = await baixar(token, arquivo.id);
      salt = b64.para(pacote.salt);
      chave = await derivarChave(senha, salt);
      try {
        await decifrar(chave, pacote);
      } catch (e) {
        throw erroAmigavel('Senha diferente da usada na nuvem desta conta. Use a mesma senha do outro computador.');
      }
    } else {
      salt = crypto.getRandomValues(new Uint8Array(16));
      chave = await derivarChave(senha, salt);
    }
    await gravarConfig({
      ativa: true,
      chave: await crypto.subtle.exportKey('jwk', chave),
      salt: b64.de(salt),
      fileId: arquivo ? arquivo.id : '',
      erro: ''
    });
    return sincronizar(true);
  }

  async function sincronizar(manual) {
    const cfg = await lerConfig();
    if (!cfg.ativa) return { ok: false, desligada: true };

    const trava = await chrome.storage.session.get('fp_sync_trava');
    if (trava.fp_sync_trava && Date.now() - trava.fp_sync_trava < 60000) return { ok: false, ocupado: true };
    await chrome.storage.session.set({ fp_sync_trava: Date.now() });

    try {
      const token = await obterToken(false, cfg.email);
      const chave = await chaveSalva(cfg);
      const salt = b64.para(cfg.salt);

      let fileId = cfg.fileId;
      let remoto = { fila: [], excluidos: {} };
      if (!fileId) {
        const arq = await acharArquivo(token);
        fileId = arq ? arq.id : '';
      }
      if (fileId) {
        let pacote;
        try {
          pacote = await baixar(token, fileId);
        } catch (e) {
          const arq = await acharArquivo(token); // arquivo pode ter sido apagado
          fileId = arq ? arq.id : '';
          pacote = arq ? await baixar(token, fileId) : null;
        }
        if (pacote) {
          if (pacote.salt !== cfg.salt) throw erroAmigavel('A cópia na nuvem foi recriada com outra senha. Desconecte e entre de novo com a senha nova.');
          try {
            remoto = await decifrar(chave, pacote);
          } catch (e) {
            throw erroAmigavel('Não foi possível abrir a cópia da nuvem com a senha salva. Desconecte e entre de novo.');
          }
        }
      }

      const localFila = await FP.listar();
      const localExc = await FP.listarExcluidos();
      const m = mesclar(localFila, localExc, remoto.fila, remoto.excluidos);

      const mudouLocal = assinatura(m.fila, m.excluidos) !== assinatura(localFila, localExc);
      const mudouRemoto = !fileId || assinatura(m.fila, m.excluidos) !== assinatura(remoto.fila || [], remoto.excluidos || {});

      if (mudouLocal) await chrome.storage.local.set({ [FP.CHAVE]: m.fila, [FP.CHAVE_EXCLUIDOS]: m.excluidos });
      if (mudouRemoto) fileId = await enviar(token, fileId, await cifrar(chave, salt, m));

      await gravarConfig({ fileId, ultimaSync: new Date().toISOString(), erro: '' });
      return { ok: true, baixou: mudouLocal, enviou: mudouRemoto };
    } catch (e) {
      const msg = e.amigavel ? e.message : 'Falha ao sincronizar: ' + (e.message || e);
      await gravarConfig({ erro: msg, erroEm: new Date().toISOString() });
      if (manual) throw erroAmigavel(msg);
      return { ok: false, erro: msg };
    } finally {
      await chrome.storage.session.remove('fp_sync_trava');
    }
  }

  async function desconectar() {
    await chrome.storage.session.remove(CHAVE_TOKEN);
    await chrome.storage.local.set({ [FP.CHAVE_NUVEM]: {} });
  }

  return { entrar, definirSenha, sincronizar, desconectar, mesclar, _teste: { derivarChave, cifrar, decifrar, b64 } };
})();
