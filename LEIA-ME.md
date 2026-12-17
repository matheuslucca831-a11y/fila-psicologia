# Fila da Psicologia – e-SUS PEC (v2.2.0)

Extensão para Chrome/Edge que organiza os encaminhamentos para a Psicologia, lê e marca a agenda no
e-SUS PEC e guarda uma cópia criptografada no Google Drive do próprio psicólogo.

## Instalar ou atualizar
1. Extraia o .zip numa pasta fixa do computador (não apague a pasta depois).
2. Abra `chrome://extensions` (ou `edge://extensions`) e ligue o **Modo do desenvolvedor**.
3. **Instalação nova:** clique em **Carregar sem compactação** e escolha a pasta `fila-psicologia`.
   **Quem já usa a v1:** a v2 tem um código de identificação fixo (necessário para o login do Google),
   então ela entra como uma extensão nova. Antes de tudo, na v1, clique em **Fazer backup**; depois
   remova a v1, carregue a v2 e use **Mais → Restaurar backup de arquivo**.
4. Recarregue (F5) as abas do PEC que estiverem abertas.

## Atualização automática (GitHub)
A extensão se atualiza sozinha a partir de https://github.com/matheuslucca831-a11y/fila-psicologia.
- Em cada computador, ative **uma vez**: na tela da fila, **Mais → Atualização automática → Baixar o ativador →
  Abrir o ativador** (ou dê dois cliques em `atualizador\ativar-atualizacao.bat` na pasta da extensão).
  A janela preta termina com **"ATUALIZAÇÃO AUTOMÁTICA ATIVA"** e a tela da extensão passa a mostrar "ativa".
- Depois disso, a cada 15 minutos o Windows (Agendador de Tarefas, só do usuário, sem administrador) busca a
  versão nova e copia para a pasta da extensão. A extensão percebe e se recarrega sozinha quando a tela da fila
  está fechada (ou ao abrir o navegador). Com a tela aberta, aparece "Aplicar agora".
- Para desligar: `atualizador\desativar-atualizacao.bat`. Registro de erros: `%TEMP%\fila-psicologia-atualizacao.log`.
- **Para publicar uma versão nova** (quem mantém): aumente `"version"` no `manifest.json` e envie para o ramo `main`.
  Não remova o campo `"key"` do manifest (é o que mantém o mesmo ID em todos os computadores).

## Agenda do PEC
A extensão usa a mesma API interna que as telas do PEC usam, com o login que já está aberto no navegador.
Ao entrar na aba **Agenda do PEC**, se ainda faltar algo, a própria tela mostra os passos (e marca ✔ sozinha):
1. Abrir o e-SUS PEC numa aba do mesmo navegador e entrar com o login.
2. Abrir a **Agenda** do psicólogo no PEC uma vez.
3. (Para marcar por aqui) fazer **um agendamento** pelo PEC uma vez, do jeito de sempre.

Depois disso a aba mostra a agenda no mesmo formato do PEC, sem precisar clicar em nada: calendário do mês
à esquerda (dias com agenda em azul), o dia com os horários de 20 em 20 minutos, os agendados com nome,
telefone e situação, e se o paciente está na fila, em acompanhamento ou fora da fila. Ela se atualiza
sozinha a cada 2 minutos e ao trocar de dia.
- **+ Adicionar agendamento** (num horário livre): escolha o paciente da fila digitando o nome, revise e confirme.
- **Agendar no PEC** (nos cartões da fila): mostra os horários livres da agenda do PEC no dia escolhido.
- Depois de gravar, a extensão relê a agenda para confirmar que o agendamento apareceu.
- Se o PEC for atualizado e algo parar de funcionar: em **Conexão com o PEC**, use **Esquecer o que
  aprendeu**, ensine de novo e, se ainda falhar, envie o arquivo de **Exportar diagnóstico** (ele não
  leva nomes, documentos nem telefones dos pacientes).

## Nuvem (Google Drive do psicólogo)
- A fila vai para uma área escondida do Drive da conta Google do psicólogo, que só esta extensão acessa.
- Antes de sair do computador, a fila é trancada (criptografia AES-256) com uma senha que só o psicólogo
  sabe. Nem o Google nem quem tiver acesso à conta conseguem ler sem a senha. **Esquecer a senha =
  perder a cópia da nuvem** (a do computador continua).
- Em outro computador: mesma conta Google e mesma senha → as filas são juntadas.
- Ela sincroniza sozinha meio minuto depois de cada mudança e a cada 15 minutos, com o navegador aberto.

### Configurar o login do Google (feito uma vez, por quem distribui a extensão)
1. Em https://console.cloud.google.com crie um projeto (ex.: "Fila Psicologia FSPSS").
2. **APIs e serviços → Biblioteca:** ative a **Google Drive API**.
3. **Tela de consentimento OAuth (Google Auth Platform):** tipo **Externo**; nome do app e e-mail de suporte;
   em **Acesso a dados/Escopos** adicione `.../auth/drive.appdata`, `openid` e `email`.
   Enquanto o app estiver em **Teste**, só entram as contas cadastradas em **Usuários de teste**:
   cadastre o Gmail de cada psicólogo, ou publique o app.
4. **Credenciais → Criar credenciais → ID do cliente OAuth → Aplicativo da Web.**
   Em **URIs de redirecionamento autorizados** coloque exatamente:
   `https://ndibcdkloimfkpfoppbdakhlhakdicfj.chromiumapp.org/`
5. Copie o **ID do cliente** (termina em `.apps.googleusercontent.com`) e coloque no campo
   `GOOGLE_CLIENT_ID` do arquivo `config.js` antes de distribuir a pasta. Assim o psicólogo só clica em
   **Ligar nuvem → Entrar com a conta Google**, escolhe a conta e cria a senha.
   Se a pasta já foi distribuída sem o código: na tela da fila, **Ligar nuvem → Ativar a nuvem (feito uma
   vez pelo suporte)**, cole o ID e clique em **Ativar** (vale para aquele computador).
6. Se aparecer "redirect_uri_mismatch", confira em `chrome://extensions` se o ID da extensão é
   `ndibcdkloimfkpfoppbdakhlhakdicfj` (ele vem do campo "key" do manifest.json; não remova esse campo).

## Dados e segurança
- No computador, a fila fica no armazenamento da extensão. Na nuvem, só a versão criptografada.
- São dados de saúde mental (dados sensíveis pela LGPD). Guardar em conta pessoal precisa de autorização
  da FSPSS. Recomendado: login próprio do psicólogo no Windows, verificação em duas etapas na conta Google
  e senha da fila forte e diferente da senha do Gmail.
- **Mais → Fazer backup em arquivo** e **Exportar planilha** geram arquivos sem criptografia: guarde em
  local protegido e apague quando não precisar.
