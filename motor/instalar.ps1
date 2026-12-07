# Art Gen · instalación del motor en Windows (solo para tu usuario, sin admin).
#  - Registra el enlace artgen://start para que el botón «Encender motor» de la web lo arranque.
#  - Crea el acceso «Art Gen motor» en el escritorio.
#  - Con -AlIniciar, lo arranca también al iniciar sesión en Windows.
# Deshacer: .\instalar.ps1 -Desinstalar
param([switch]$AlIniciar, [switch]$Desinstalar)

$ErrorActionPreference = 'Stop'
$vbs = Join-Path $PSScriptRoot 'iniciar-motor.vbs'
$key = 'HKCU:\Software\Classes\artgen'
$desk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Art Gen motor.lnk'
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Art Gen motor.lnk'

if ($Desinstalar) {
  Remove-Item $key -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item $desk, $startup -Force -ErrorAction SilentlyContinue
  Write-Host 'Art Gen motor desinstalado (enlace artgen:// y accesos).'
  return
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Falta Node.js 20 o superior: https://nodejs.org' }

New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value 'URL:Art Gen'
Set-ItemProperty -Path $key -Name 'URL Protocol' -Value ''
New-Item -Path "$key\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$key\shell\open\command" -Name '(default)' -Value "wscript.exe `"$vbs`""

$ws = New-Object -ComObject WScript.Shell
foreach ($target in @($desk) + ($(if ($AlIniciar) { @($startup) } else { @() }))) {
  $lnk = $ws.CreateShortcut($target)
  $lnk.TargetPath = 'wscript.exe'
  $lnk.Arguments = "`"$vbs`""
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.Description = 'Motor local de Art Gen (puente con Google Flow)'
  $lnk.Save()
}

Start-Process wscript.exe -ArgumentList "`"$vbs`""
Write-Host 'Listo. El motor está en marcha en http://127.0.0.1:7777'
Write-Host 'Acceso creado en el escritorio: Art Gen motor'
if ($AlIniciar) { Write-Host 'También arrancará al iniciar sesión en Windows.' }
