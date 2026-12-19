# build.ps1 <standard installer> <version> <out.exe>: the window, with that installer inside.
param($inner, $version, $out)
. "$PSScriptRoot\checks.ps1"
$env:FDM_VERSION = $version
Push-Location "$PSScriptRoot\.."
cargo test --release; if ($LASTEXITCODE) { throw 'tests' }
cargo build --release; if ($LASTEXITCODE) { throw 'build' }
Pop-Location
# What it takes up once installed, for the progress bar.
Run $inner "/S /D=$Usual"
$bytes = (Get-ChildItem $Usual -Recurse -File | Measure-Object Length -Sum).Sum
Remove-Fdm $Usual
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
Run "$PSScriptRoot\..\target\release\fdm-setup.exe" @('--pack', "`"$inner`"", $version, $bytes, "`"$out`"")
Get-Item $out | Format-Table Name, Length
