# Atualiza a extensao "Fila da Psicologia" a partir do GitHub (repositorio publico).
# Roda escondido pelo Agendador de Tarefas a cada 15 min (via conhost --headless, sem abrir janela).
# Nao precisa de Git nem de senha de administrador.
# Uso manual: powershell -ExecutionPolicy Bypass -File atualizar.ps1 [-Instalar] [-Destino <pasta da extensao>]
param([switch]$Instalar, [string]$Destino)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo    = 'matheuslucca831-a11y/fila-psicologia'
$ramo    = 'main'
$tarefa  = 'Fila da Psicologia - atualizar'
if (-not $Destino) { $Destino = Split-Path -Parent $PSScriptRoot }   # a pasta da extensao (o atualizador fica dentro dela)
$Destino = (Resolve-Path $Destino).Path
$script  = Join-Path $Destino 'atualizador\atualizar.ps1'
$estado  = Join-Path $Destino 'atualizador\estado.json'
$log     = Join-Path $env:TEMP 'fila-psicologia-atualizacao.log'
function Log($t) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $t" | Out-File -Append -Encoding utf8 $log }

# Marca para a extensao saber que a atualizacao automatica esta ativa neste computador
function Gravar-Estado($versaoRemota, $erro) {
  try {
    $o = [ordered]@{
      verificadoEm = (Get-Date).ToUniversalTime().ToString('o')
      versaoRemota = $versaoRemota
      tarefa       = [bool](Get-ScheduledTask -TaskName $tarefa -ErrorAction SilentlyContinue)
      erro         = $erro
    }
    ($o | ConvertTo-Json -Compress) | Out-File -Encoding utf8 $estado
  } catch { Log "erro ao gravar estado: $($_.Exception.Message)" }
}

# Tarefa agendada (so do usuario atual; nao precisa de administrador)
try {
  $t = Get-ScheduledTask -TaskName $tarefa -ErrorAction SilentlyContinue
  $precisa = $Instalar -or ($t -and (($t.Actions[0].Execute -notmatch 'conhost') -or ($t.Actions[0].Arguments -notlike "*$script*")))
  if ($precisa) {
    $arg  = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $script + '"'
    $acao = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arg
    $gat  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)
    $gat2 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $conf = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
    try {
      Register-ScheduledTask -TaskName $tarefa -Action $acao -Trigger @($gat, $gat2) -Settings $conf -Force | Out-Null
    } catch {
      # alguns computadores nao deixam o gatilho "ao entrar": fica so o de 15 em 15 minutos
      Register-ScheduledTask -TaskName $tarefa -Action $acao -Trigger $gat -Settings $conf -Force | Out-Null
    }
    Log "tarefa agendada registrada para $Destino"
  }
} catch { Log "erro ao registrar a tarefa: $($_.Exception.Message)" }

$remoto = $null
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $local  = (Get-Content (Join-Path $Destino 'manifest.json') -Raw | ConvertFrom-Json).version
  $remoto = (Invoke-RestMethod "https://raw.githubusercontent.com/$repo/$ramo/manifest.json?t=$(Get-Random)" -UseBasicParsing).version
  if (-not $remoto -or [version]$remoto -le [version]$local) { Gravar-Estado $remoto $null; exit 0 }
  Log "versao nova: $local -> $remoto"
  $tmp = Join-Path $env:TEMP ('fila-psicologia-' + [guid]::NewGuid())
  New-Item -ItemType Directory $tmp | Out-Null
  $zip = Join-Path $tmp 'ext.zip'
  Invoke-WebRequest "https://codeload.github.com/$repo/zip/refs/heads/$ramo" -OutFile $zip -UseBasicParsing
  Expand-Archive $zip -DestinationPath $tmp -Force
  $origem = Get-ChildItem $tmp -Directory | Select-Object -First 1
  if (-not (Test-Path (Join-Path $origem.FullName 'manifest.json'))) { throw 'zip sem manifest.json' }
  # copia tudo por cima (manifest.json por ultimo: a extensao so percebe a versao nova quando tudo ja chegou)
  robocopy $origem.FullName $Destino /E /XF manifest.json estado.json /NFL /NDL /NJH /NJS /NP | Out-Null
  Copy-Item (Join-Path $origem.FullName 'manifest.json') (Join-Path $Destino 'manifest.json') -Force
  Remove-Item $tmp -Recurse -Force
  Log "atualizado para $remoto"
  Gravar-Estado $remoto $null
} catch {
  Log "erro: $($_.Exception.Message)"
  Gravar-Estado $remoto $_.Exception.Message
}
