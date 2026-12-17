/* Ponte com a API do próprio e-SUS PEC (roda dentro da página do PEC).
 * 1) Observa as chamadas que as telas do PEC fazem à API (GraphQL) para aprender como a agenda
 *    é lida e como um agendamento é gravado.
 * 2) Executa, a pedido da extensão, uma chamada com o login que já está aberto nesta aba.
 * Não envia nada para fora do PEC. */
(function () {
  if (window.__fpPonte) return;
  window.__fpPonte = true;

  const EV_CAPTURA = 'fp-ponte-captura';
  const EV_EXEC = 'fp-ponte-exec';
  const EV_RESP = 'fp-ponte-resposta';
  const fetchOriginal = window.fetch.bind(window);
  const ehApi = (u) => /graphql/i.test(String(u || ''));

  function cabecalhosObj(h) {
    const o = {};
    if (!h) return o;
    try {
      if (typeof Headers !== 'undefined' && h instanceof Headers) h.forEach((v, k) => (o[k] = v));
      else if (Array.isArray(h)) h.forEach(([k, v]) => (o[k] = v));
      else Object.assign(o, h);
    } catch (e) { /* ignora */ }
    return o;
  }

  function avisar(url, corpo, cabecalhos) {
    try {
      document.dispatchEvent(new CustomEvent(EV_CAPTURA, {
        detail: JSON.stringify({ url: new URL(String(url), location.href).href, corpo, cabecalhos })
      }));
    } catch (e) { /* ignora */ }
  }

  window.fetch = function (entrada, init) {
    try {
      const url = typeof entrada === 'string' ? entrada : entrada && entrada.url;
      if (ehApi(url) && init && typeof init.body === 'string') avisar(url, init.body, cabecalhosObj(init.headers));
    } catch (e) { /* ignora */ }
    return fetchOriginal(entrada, init);
  };

  const abrir = XMLHttpRequest.prototype.open;
  const definir = XMLHttpRequest.prototype.setRequestHeader;
  const mandar = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (_m, url) {
    this.__fpUrl = url;
    this.__fpCab = {};
    return abrir.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    try { if (this.__fpCab) this.__fpCab[k] = v; } catch (e) { /* ignora */ }
    return definir.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (corpo) {
    try { if (ehApi(this.__fpUrl) && typeof corpo === 'string') avisar(this.__fpUrl, corpo, this.__fpCab); } catch (e) { /* ignora */ }
    return mandar.apply(this, arguments);
  };

  function cookie(re) {
    const par = document.cookie.split(/;\s*/).find((c) => re.test(c.split('=')[0]));
    return par ? decodeURIComponent(par.slice(par.indexOf('=') + 1)) : '';
  }

  document.addEventListener(EV_EXEC, async (ev) => {
    let p;
    try { p = JSON.parse(ev.detail); } catch (e) { return; }
    const responder = (r) => document.dispatchEvent(new CustomEvent(EV_RESP, { detail: JSON.stringify(Object.assign({ id: p.id }, r)) }));
    try {
      const cab = { 'content-type': 'application/json' };
      Object.entries(p.cabecalhos || {}).forEach(([k, v]) => {
        if (/xsrf|csrf/i.test(k)) v = cookie(/xsrf|csrf/i) || v; // token de proteção atual
        cab[k] = v;
      });
      const resp = await fetchOriginal(p.url, {
        method: 'POST',
        credentials: 'include',
        headers: cab,
        body: JSON.stringify({ operationName: p.operationName || null, query: p.query, variables: p.variables || {} })
      });
      const texto = await resp.text();
      let json = null;
      try { json = JSON.parse(texto); } catch (e) { /* não é JSON */ }
      responder({ ok: resp.ok, status: resp.status, json, texto: json ? null : texto.slice(0, 400) });
    } catch (e) {
      responder({ ok: false, status: 0, erro: String(e) });
    }
  });
})();
