. "$PSScriptRoot\checks.ps1"
$setup = (Get-ChildItem out/*.exe).FullName
$v = $env:FDM_VERSION
$old = $env:OLD.TrimStart('v')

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
Check 'nothing left beside the download' ((Get-ChildItem out).Count -eq 1)
Remove-Fdm $Usual

Write-Host '--- Into a folder with a space'
$dir = 'C:\My Apps\FDM'
Run $setup "/S /D=$dir"
Check-Installed $dir $v
Remove-Fdm $dir

Write-Host "--- Over $old, while it's open"
# The standard installer remembers the last folder, even after uninstalling: say where.
Run (Get-ChildItem old/*-setup.exe).FullName "/S /D=$Usual"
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
Run msiexec @('/i', "`"$((Get-ChildItem old/*.msi).FullName)`"", '/qn', '/norestart')
$msi = { Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -eq 'FDM' } }
Check 'the .msi is installed' ([bool](& $msi))
Run $setup '/S'
Check 'the .msi is gone' (-not (& $msi))
Check-Installed $Usual $v
Remove-Fdm $Usual

Write-Host '--- A damaged download'
$bytes = [IO.File]::ReadAllBytes($setup); $bytes[$bytes.Length / 2] = $bytes[$bytes.Length / 2] -bxor 1
[IO.File]::WriteAllBytes("$PWD\broken.exe", $bytes)
$p = Start-Process "$PWD\broken.exe" -ArgumentList '/S' -Wait -PassThru
Check 'is refused' ($p.ExitCode -ne 0 -and -not (Test-Path "$Usual\$Exe"))
Write-Host 'All good.'
