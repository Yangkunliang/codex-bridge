[CmdletBinding()]
param([string]$OutputDirectory,[string]$ExtractDirectory)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (!$OutputDirectory) { $OutputDirectory = Join-Path $projectRoot ('.cache/releases/' + $package.version) }
$releaseRoot = [IO.Path]::GetFullPath($OutputDirectory)
$marketplaceRoot = Join-Path $releaseRoot 'marketplace'
if ($ExtractDirectory) {
    $ExtractDirectory = [IO.Path]::GetFullPath($ExtractDirectory)
    if (Test-Path -LiteralPath $ExtractDirectory) { throw '解压验收目录已存在，未改动；请使用新的目录。' }
}
# Claim a new directory before invoking the builder. Refusing after copying
# would leave an existing ZIP beside a changed marketplace, or include stale
# files in a rebuilt archive. New-Item without Force prevents accidental reuse.
if (Test-Path -LiteralPath $releaseRoot) { throw '发行输出目录已存在，未改动；请使用新的输出目录。' }
New-Item -Path $releaseRoot -ItemType Directory | Out-Null
& node (Join-Path $PSScriptRoot 'package-panel.mjs') --reuse-dependencies --output $marketplaceRoot
if ($LASTEXITCODE -ne 0) { throw '发行包构建失败。' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-panel.ps1') -Destination (Join-Path $marketplaceRoot 'install-panel.ps1')
Copy-Item -LiteralPath (Join-Path $projectRoot 'docs/distribution.md') -Destination (Join-Path $marketplaceRoot 'README.md')
Copy-Item -LiteralPath (Join-Path $projectRoot 'deploy') -Destination (Join-Path $marketplaceRoot 'deploy') -Recurse -Force
$manifest = Get-Content -LiteralPath (Join-Path $marketplaceRoot 'plugins/codex-bridge/.mcp.json') -Raw -Encoding UTF8
if ($manifest.Contains('CODEX_BRIDGE_CONFIG_PATH":') -or !$manifest.Contains('"cwd": "."')) { throw '拒绝分发本机验收配置。' }
$archive = Join-Path $releaseRoot ('codex-bridge-' + $package.version + '-windows.zip')
if (Test-Path -LiteralPath $archive) { throw '发行 ZIP 已存在，未覆盖；请使用新的输出目录。' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($marketplaceRoot, $archive, [IO.Compression.CompressionLevel]::Optimal, $false)
$stream = [IO.File]::OpenRead($archive)
$algorithm = [Security.Cryptography.SHA256]::Create()
try { $digest = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
finally { $algorithm.Dispose(); $stream.Dispose() }
[IO.File]::WriteAllText($archive + '.sha256', $digest + '  ' + [IO.Path]::GetFileName($archive) + "`n", [Text.UTF8Encoding]::new($false))
if ($ExtractDirectory) {
    if (Test-Path -LiteralPath $ExtractDirectory) { throw '解压验收目录已被占用，未解压。' }
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $ExtractDirectory)
}
Write-Output ('已生成发行包：' + $archive)
Write-Output ('SHA-256：' + $digest)
