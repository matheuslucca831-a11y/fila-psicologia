@echo off
schtasks /Delete /F /TN "Fila da Psicologia - atualizar"
del "%~dp0estado.json" 2>nul
echo Atualizacao automatica desligada neste computador.
pause
