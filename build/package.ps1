# Makes dist/LaTeXMex-<version>.zip, for the Chrome Web Store and the GitHub release.
$root = Split-Path $PSScriptRoot
$version = (Get-Content "$root\manifest.json" -Raw | ConvertFrom-Json).version
$zip = "$root\dist\LaTeXMex-$version.zip"
if (Test-Path $zip) { throw "$zip exists already" }
New-Item -ItemType Directory -Force "$root\dist" | Out-Null
$scripts = Get-ChildItem "$root\*.js" -Name
& "$env:SystemRoot\System32\tar.exe" -a -c -f $zip -C $root --exclude example/figures/bars.png manifest.json viewer.html viewer.css $scripts LICENSE THIRD_PARTY_LICENSES icons licenses example tex vendor engine
if ($LASTEXITCODE) { throw 'The package was not made' }
"Made $zip"
