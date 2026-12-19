# try.ps1 <the installer> <its version> <folder with an older release's -setup.exe and .msi> <that version>
param($setup, $v, $olds, $old)
. "$PSScriptRoot\checks.ps1"
$setup = (Resolve-Path $setup).Path
$oldExe = (Get-ChildItem $olds/*-setup.exe).FullName
$oldMsi = (Get-ChildItem $olds/*.msi).FullName
$beside = (Get-ChildItem (Split-Path $setup)).Count
# How an open FDM updates itself: it starts the download with these and quits.
$asUpdate = '/P /R /UPDATE /ARGS'
function Update-Like-FDM($dir, $name) {
  Start-Process "$dir\$Exe"; Start-Sleep 10
  Check 'the old FDM is open' ([bool](Get-Process google-drive-downloader -ErrorAction SilentlyContinue))
  $p = Start-Process $setup -ArgumentList $asUpdate -PassThru
  Get-Process google-drive-downloader | Stop-Process -Force
  Start-Sleep 5; Shot "7-updating-$name"
  foreach ($i in 1..120) { if ($p.HasExited) { break }; Start-Sleep 1 }
  Check 'the installer finished and closed' ($p.HasExited)
  Start-Sleep 8; Shot "8-updated-$name"
  $now = Get-Process google-drive-downloader -ErrorAction SilentlyContinue
  Check "FDM opened again from $Usual" ($now -and $now.Path -eq "$Usual\$Exe")
  Check-Installed $Usual $v
  Get-Process | Where-Object { $_.Path -like "$Usual\*" } | Stop-Process -Force; Start-Sleep 2
}

Write-Host '--- The window, on a PC without FDM'
$p = Start-Process $setup -ArgumentList '--auto' -PassThru
Start-Sleep 3; Shot '1-start'
foreach ($i in 1..90) {
  Start-Sleep 1
  if ($i -eq 4 -or $i -eq 8) { Shot "2-installing-$i" }
  if ((Test-Path $Key) -and (Test-Path $Desk) -and -not (Get-Process fdm -ErrorAction SilentlyContinue)) { break }
}
Start-Sleep 3; Shot '3-ready'
Check 'the window is still there' (-not $p.HasExited)
Check-Installed $Usual $v
Check 'desktop shortcut' (Test-Path $Desk)
Stop-Process $p
Check 'nothing left beside the download' ((Get-ChildItem (Split-Path $setup)).Count -eq $beside)
Remove-Fdm $Usual

Write-Host '--- Into a folder with a space'
$dir = 'C:\My Apps\FDM'
Run $setup "/S /D=$dir"
Check-Installed $dir $v
Remove-Fdm $dir

Write-Host "--- Over $old, while it's open"
# The standard installer remembers the last folder, even after uninstalling: say where.
Run $oldExe "/S /D=$Usual"
Check-Installed $Usual $old
Start-Process "$Usual\$Exe"
Start-Sleep 12; Shot '4-old-fdm-open'
Check 'the old FDM is open' ([bool](Get-Process google-drive-downloader -ErrorAction SilentlyContinue))
$look = "$env:APPDATA\com.zz.google-drive-downloader"
New-Item -ItemType Directory -Force $look | Out-Null
'{"theme":"light","accent":"teal","contrast":false}' | Set-Content "$look\look.json" -Encoding ascii
$p = Start-Process $setup -PassThru; Start-Sleep 5; Shot '5-update'; Stop-Process $p
Run $setup '/S'
Check-Installed $Usual $v
$inside = (Get-Item "$Usual\$Exe").VersionInfo.ProductVersion
Check "the program itself is $v (it says $inside)" ($inside -like "$v*")
Start-Process "$Usual\$Exe"; Start-Sleep 12; Shot '6-new-fdm-open'
Check 'the new FDM opens' ([bool](Get-Process google-drive-downloader -ErrorAction SilentlyContinue))
Get-Process | Where-Object { $_.Path -like "$Usual\*" } | Stop-Process -Force
Start-Sleep 2
Remove-Fdm $Usual

Write-Host '--- Instead of the .msi'
Run msiexec @('/i', "`"$oldMsi`"", '/qn', '/norestart')
$msi = { Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -eq 'FDM' } }
Check 'the .msi is installed' ([bool](& $msi))
Run $setup '/S'
Check 'the .msi is gone' (-not (& $msi))
Check-Installed $Usual $v
Remove-Fdm $Usual

Write-Host "--- FDM $old updating itself"
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
Run $oldExe "/S /D=$Usual"
Remove-Item $Desk
Update-Like-FDM $Usual exe
Check 'a desktop shortcut somebody deleted stays deleted' (-not (Test-Path $Desk))
Check "launch at login wasn't turned on" (-not (Get-ItemProperty $run -Name FDM -ErrorAction SilentlyContinue))
Remove-Fdm $Usual

Write-Host "--- FDM $old from the .msi updating itself"
# It also remembers the last folder: forget it, as on a PC that only ever had the .msi.
$there = "$env:ProgramFiles\FDM"
Remove-Item HKCU:\Software\zz -Recurse -ErrorAction SilentlyContinue
Run msiexec @('/i', "`"$oldMsi`"", '/qn', '/norestart')
Write-Host "Windows lists its folder as '$((& $msi).InstallLocation)'"
Check "the .msi is in $there" (Test-Path "$there\$Exe")
Set-ItemProperty $run FDM "$there\$Exe --minimized"
Update-Like-FDM $there msi
Check 'the .msi is gone' (-not (& $msi) -and -not (Test-Path "$there\$Exe"))
Check 'launch at login follows FDM' ((Get-ItemProperty $run).FDM -eq "$Usual\$Exe --minimized")
Check 'desktop shortcut' (Test-Path $Desk)
Remove-ItemProperty $run FDM
Remove-Fdm $Usual

Write-Host '--- A damaged download'
$bytes = [IO.File]::ReadAllBytes($setup); $bytes[$bytes.Length / 2] = $bytes[$bytes.Length / 2] -bxor 1
[IO.File]::WriteAllBytes("$PWD\broken.exe", $bytes)
$p = Start-Process "$PWD\broken.exe" -ArgumentList '/S' -Wait -PassThru
Check 'is refused' ($p.ExitCode -ne 0 -and -not (Test-Path "$Usual\$Exe"))
Write-Host 'All good.'
