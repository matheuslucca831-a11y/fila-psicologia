@echo off
setlocal
REM Liga a atualizacao automatica da extensao "Fila da Psicologia" neste computador.
REM Pode ser aberto da pasta da extensao ou baixado pela propria extensao (botao "Ativar atualizacao automatica").
REM Nao precisa de administrador. Para desligar: desativar-atualizacao.bat
set "FP_BAT=%~dp0"
set "FP_ARQ=%~f0"
echo.
echo  Ativando a atualizacao automatica da Fila da Psicologia...
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$c = [IO.File]::ReadAllText($env:FP_ARQ); $i = $c.LastIndexOf('#==' + 'PS==#'); Invoke-Expression $c.Substring($i)"
echo.
pause
exit /b
#==PS==#
$ErrorActionPreference = 'Continue'
$id = 'ndibcdkloimfkpfoppbdakhlhakdicfj'
$tarefa = 'Fila da Psicologia - atualizar'
function EhNossa($p) {
  try {
    if (-not $p -or -not (Test-Path -LiteralPath (Join-Path $p 'manifest.json'))) { return $false }
    $m = Get-Content -LiteralPath (Join-Path $p 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    return ($m.name -like 'Fila da Psicologia*') -and (Test-Path -LiteralPath (Join-Path $p 'atualizador\atualizar.ps1'))
  } catch { return $false }
}
$candidatos = New-Object System.Collections.Generic.List[string]
# 1) o .bat esta dentro da pasta "atualizador" da extensao
$aqui = $env:FP_BAT.TrimEnd('\')
$candidatos.Add((Split-Path -Parent $aqui))
# 2) a pasta que o Chrome / Edge usa para esta extensao (fica nas preferencias do navegador)
foreach ($b in @("$env:LOCALAPPDATA\Google\Chrome\User Data", "$env:LOCALAPPDATA\Microsoft\Edge\User Data")) {
  if (-not (Test-Path -LiteralPath $b)) { continue }
  foreach ($perfil in Get-ChildItem -LiteralPath $b -Directory -ErrorAction SilentlyContinue) {
    foreach ($nome in 'Secure Preferences', 'Preferences') {
      $f = Join-Path $perfil.FullName $nome
      if (-not (Test-Path -LiteralPath $f)) { continue }
      $txt = [IO.File]::ReadAllText($f)
      if ($txt -notmatch $id) { continue }
      $p = $null
      try { $p = ($txt | ConvertFrom-Json).extensions.settings.$id.path } catch { }
      if (-not $p) {
        $m = [regex]::Match($txt, '(?s)"' + $id + '"\s*:\s*\{.{0,20000}?"path"\s*:\s*"((?:[^"\\]|\\.)*)"')
        if ($m.Success) { $p = $m.Groups[1].Value -replace '\\\\', '\' }
      }
      if ($p) { $candidatos.Add($p) }
    }
  }
}
$pasta = $candidatos | Where-Object { EhNossa $_ } | Select-Object -First 1
# 3) procura nas pastas mais comuns
if (-not $pasta) {
  Write-Host '  Procurando a pasta da extensao...'
  foreach ($raiz in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:USERPROFILE 'Downloads'), [Environment]::GetFolderPath('MyDocuments'))) {
    if (-not $raiz -or -not (Test-Path -LiteralPath $raiz)) { continue }
    $pasta = Get-ChildItem -LiteralPath $raiz -Filter manifest.json -Recurse -Depth 4 -ErrorAction SilentlyContinue |
      ForEach-Object { $_.DirectoryName } | Where-Object { EhNossa $_ } | Select-Object -First 1
    if ($pasta) { break }
  }
}
if (-not $pasta) {
  Write-Host '  Nao encontrei a pasta da extensao Fila da Psicologia neste computador.' -ForegroundColor Red
  Write-Host '  Abra a pasta da extensao, entre em "atualizador" e de dois cliques em ativar-atualizacao.bat.'
  exit 1
}
Write-Host "  Pasta da extensao: $pasta"
Write-Host '  Buscando a versao mais nova no GitHub...'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $pasta 'atualizador\atualizar.ps1') -Instalar -Destino $pasta
$estado = Join-Path $pasta 'atualizador\estado.json'
$ok = (Test-Path -LiteralPath $estado) -and (Get-ScheduledTask -TaskName $tarefa -ErrorAction SilentlyContinue)
Write-Host ''
if ($ok) {
  Write-Host '  ==========================================================' -ForegroundColor Green
  Write-Host '   PRONTO: ATUALIZACAO AUTOMATICA ATIVA neste computador.' -ForegroundColor Green
  Write-Host '  ==========================================================' -ForegroundColor Green
  Write-Host '  A cada 15 minutos o computador busca a versao nova, sem abrir janela.'
  Write-Host '  Pode fechar esta janela.'
} else {
  Write-Host '  Nao foi possivel ativar. Registro do erro em:' -ForegroundColor Red
  Write-Host "  $env:TEMP\fila-psicologia-atualizacao.log"
}
