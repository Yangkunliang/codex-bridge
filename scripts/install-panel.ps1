[CmdletBinding()]
param([string]$OwnerConfigPath,[switch]$ReplaceOwnerConfig,[switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
$bundleRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$payloadRoot = [IO.Path]::Combine($bundleRoot, 'plugins', 'codex-bridge')
$integrity = Get-Content -LiteralPath ([IO.Path]::Combine($bundleRoot, 'bundle-integrity.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
function Get-BridgeFileDigest([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}
foreach ($entry in $integrity.files) {
    $candidate = [IO.Path]::GetFullPath([IO.Path]::Combine($payloadRoot, $entry[0]))
    if (!$candidate.StartsWith($payloadRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw '安装清单路径无效。' }
    if ((Get-BridgeFileDigest $candidate) -ne $entry[1]) { throw '安装包文件不完整，请重新取得安装包。' }
}
if ((Get-ChildItem -LiteralPath $payloadRoot -File -Recurse -Force).Count -ne $integrity.files.Count) { throw '安装包含有未登记文件，请重新取得安装包。' }
if ($VerifyOnly) { Write-Output ('安装包完整性通过，版本 ' + $integrity.version); exit 0 }
$nodeCommand = (Get-Command node -ErrorAction Stop).Source
& $nodeCommand -e "const [a,b]=process.versions.node.split('.').map(Number);if(a<22||(a===22&&b<13))process.exit(1);require('node:sqlite');"
if ($LASTEXITCODE -ne 0) { throw '需要 Node.js 22.13 或以上版本，推荐 Node.js 24。' }
$codexCommand = (Get-Command codex -ErrorAction Stop).Source
if (!$OwnerConfigPath) { $OwnerConfigPath = Read-Host '请选择本人协作配置文件，输入其完整路径（文件内容不会显示）' }
$setupArguments = @([IO.Path]::Combine($payloadRoot, 'scripts', 'setup-owner.mjs'), $OwnerConfigPath)
if ($ReplaceOwnerConfig) { $setupArguments += '--replace' }
& $nodeCommand @setupArguments
if ($LASTEXITCODE -ne 0) { throw '协作配置未导入，插件未安装。' }
& $codexCommand plugin marketplace add $bundleRoot
if ($LASTEXITCODE -ne 0) { throw '本地插件来源注册失败。' }
& $codexCommand plugin add 'codex-bridge@codex-bridge-local-panel' --json
if ($LASTEXITCODE -ne 0) { throw '插件安装失败，已导入的本人配置保留。' }
Write-Output '安装完成。请在合适时机重新打开 Codex，在参与协作的聊天中打开 Codex Bridge。授权操作时使用「请求批准」。'
