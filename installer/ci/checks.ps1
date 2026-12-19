$ErrorActionPreference = 'Stop'
$Usual = "$env:LOCALAPPDATA\FDM"
$Exe = 'google-drive-downloader.exe'
$Key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\FDM'
$Start = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\FDM.lnk"
$Desk = [Environment]::GetFolderPath('Desktop') + '\FDM.lnk'

function Run($file, $with) {
  $p = Start-Process $file -ArgumentList $with -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "$file $with ended with $($p.ExitCode)" }
}
function Check($what, $ok) {
  if (-not $ok) { throw "FAILED: $what" }
  Write-Host "ok: $what"
}
function Check-Installed($dir, $version) {
  Check "FDM is in $dir" (Test-Path "$dir\$Exe")
  foreach ($f in 'rclone.exe', 'ffmpeg.exe', 'yt-dlp.exe', 'rqbit.exe', 'uninstall.exe') { Check "with $f" (Test-Path "$dir\$f") }
  $k = Get-ItemProperty $Key
  Check "Windows lists version $version (it says $($k.DisplayVersion))" ($k.DisplayVersion -eq $version)
  Check "Windows uninstalls it from $dir" ($k.UninstallString.Trim('"') -eq "$dir\uninstall.exe")
  Check 'Start menu shortcut' (Test-Path $Start)
}
function Remove-Fdm($dir) {
  # The uninstaller carries on in a copy of itself: wait until it's really done.
  Start-Process "$dir\uninstall.exe" -ArgumentList '/S' -Wait
  foreach ($i in 1..60) { if (-not (Test-Path "$dir\$Exe") -and -not (Test-Path $Key)) { break }; Start-Sleep 1 }
  Check "uninstalled from $dir" (-not (Test-Path "$dir\$Exe") -and -not (Test-Path $Key))
}
function Shot($name) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  New-Item -ItemType Directory -Force shots | Out-Null
  $i.Save("$PWD\shots\$name.png")
}
