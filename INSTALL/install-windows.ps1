# Run using the local PowerShell execution policy. No policy changes are made.
$ErrorActionPreference = 'Stop'
$InstallerArgs = @($args)
$Folder = $PSScriptRoot
$Root = Split-Path -Parent $Folder
$Pins = ConvertFrom-StringData (Get-Content -LiteralPath (Join-Path $Folder 'node-release.txt') -Raw)
$Version = $Pins['version']
$NativeArchitecture = $env:PROCESSOR_ARCHITEW6432
if (-not $NativeArchitecture) { $NativeArchitecture = $env:PROCESSOR_ARCHITECTURE }
switch ($NativeArchitecture) {
    'AMD64' { $Arch = 'x64' }
    'ARM64' { $Arch = 'arm64' }
    default { throw "Unsupported processor architecture: $NativeArchitecture" }
}
$Hash = $Pins["win-$Arch"]
if ($Version -notmatch '^24\.[0-9]+\.[0-9]+$' -or $Hash -notmatch '^[0-9a-f]{64}$') { throw 'Invalid pinned Node runtime manifest.' }
$Node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
$Npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
if ($Node -and $Npm) {
    & $Node.Source -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)'
    if ($LASTEXITCODE -eq 0) {
        & $Npm.Source --version | Out-Null
        if ($LASTEXITCODE -eq 0) {
            & $Node.Source (Join-Path $Folder 'install.mjs') @InstallerArgs
            exit $LASTEXITCODE
        }
    }
}
if ($InstallerArgs -contains '--help' -or $InstallerArgs -contains '-h') {
    Write-Output 'Usage: Install-Windows.cmd [--dry-run] [--no-launch] [--rebuild] [--reinstall] [--fresh-profile]'
    exit 0
}
if ($InstallerArgs -contains '--dry-run') {
    Write-Output "Dry run: would download Node v$Version (win-$Arch), verify SHA-256 $Hash and run the source installer. No files changed."
    exit 0
}
$Name = "node-v$Version-win-$Arch"
$Cache = Join-Path $Root '.cache\gods-eye-install'
$Runtime = Join-Path $Cache $Name
function Test-Runtime {
    $Program = Join-Path $Runtime 'node.exe'
    $NpmCmd = Join-Path $Runtime 'npm.cmd'
    $Marker = Join-Path $Runtime '.verified-sha256'
    if (!(Test-Path -LiteralPath $Program -PathType Leaf) -or !(Test-Path -LiteralPath $NpmCmd -PathType Leaf) -or !(Test-Path -LiteralPath $Marker -PathType Leaf)) { return $false }
    if ((Get-Content -LiteralPath $Marker -Raw).Trim() -ne $Hash) { return $false }
    $Current = & $Program --version
    return ($LASTEXITCODE -eq 0 -and $Current -eq "v$Version")
}
if (!(Test-Runtime)) {
    if (Test-Path -LiteralPath $Runtime) { throw "Cached Node runtime is incomplete or invalid: $Runtime. Remove only that runtime directory and retry." }
    $Curl = Get-Command curl.exe -CommandType Application -ErrorAction SilentlyContinue
    if (!$Curl) { throw 'curl.exe is required to download Node.js. Use a supported Windows installation or install Node 24 and npm from nodejs.org.' }
    New-Item -ItemType Directory -Force -Path $Cache | Out-Null
    $Stage = Join-Path $Cache ('unpack-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $Stage | Out-Null
    try {
        $Archive = Join-Path $Stage "$Name.zip"
        Write-Output "Downloading the verified Node.js v$Version runtime..."
        & $Curl.Source --fail --location --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 120 --max-filesize 83886080 --output $Archive "https://nodejs.org/dist/v$Version/$Name.zip"
        if ($LASTEXITCODE -ne 0) { throw 'Node archive download failed.' }
        if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Hash) { throw 'Node archive SHA-256 mismatch. No downloaded code was run.' }
        Expand-Archive -LiteralPath $Archive -DestinationPath $Stage
        $Unpacked = Join-Path $Stage $Name
        if (!(Test-Path -LiteralPath (Join-Path $Unpacked 'node.exe') -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $Unpacked 'npm.cmd') -PathType Leaf)) { throw 'Node archive has missing tools.' }
        Set-Content -LiteralPath (Join-Path $Unpacked '.verified-sha256') -Value $Hash -Encoding ASCII
        if (!(Test-Path -LiteralPath $Runtime)) {
            try { [System.IO.Directory]::Move($Unpacked, $Runtime) }
            catch { if (!(Test-Runtime)) { throw } }
        }
        if (!(Test-Runtime)) { throw 'The verified Node runtime could not be activated.' }
    } finally {
        Remove-Item -LiteralPath $Stage -Recurse -Force
    }
}
$env:PATH = "$Runtime;$env:PATH"
& (Join-Path $Runtime 'node.exe') (Join-Path $Folder 'install.mjs') @InstallerArgs
exit $LASTEXITCODE
