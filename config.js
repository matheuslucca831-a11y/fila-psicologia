/* Configuração da nuvem (Google Drive).
 * GOOGLE_CLIENT_ID: código do "ID do cliente OAuth" criado no Google Cloud (veja o LEIA-ME).
 * Enquanto estiver vazio, a extensão funciona normalmente, só sem a nuvem. */
var FP_CONFIG = {
  GOOGLE_CLIENT_ID: '',
  AUTH_URL: 'https://accounts.google.com/o/oauth2/v2/auth',
  USERINFO_URL: 'https://www.googleapis.com/oauth2/v3/userinfo',
  DRIVE_API: 'https://www.googleapis.com/drive/v3',
  DRIVE_UPLOAD: 'https://www.googleapis.com/upload/drive/v3',
  ARQUIVO_NUVEM: 'fila-psicologia.cripto.json'
};
