param(
  [switch]$NoBuild,
  [switch]$Reinstall
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

if (-not (Test-Path (Join-Path $root '.env'))) {
  Copy-Item (Join-Path $root '.env.example') (Join-Path $root '.env')
  Write-Host '[init] 已生成 .env（默认 AI_ENABLED=0，纯规则可玩；填入模型后再改 1）'
}
New-Item -ItemType Directory -Force -Path (Join-Path $root 'data') | Out-Null

if ($Reinstall -or -not (Test-Path (Join-Path $root 'server\node_modules'))) {
  Write-Host '[init] 安装服务端依赖...'
  Push-Location (Join-Path $root 'server'); npm install --no-audit --no-fund; Pop-Location
}
if (-not $NoBuild) {
  if ($Reinstall -or -not (Test-Path (Join-Path $root 'web\node_modules'))) {
    Write-Host '[init] 安装前端依赖...'
    Push-Location (Join-Path $root 'web'); npm install --no-audit --no-fund; Pop-Location
  }
  Write-Host '[init] 构建单页 HTML 到 web/dist...'
  Push-Location (Join-Path $root 'web'); npm run build; Pop-Location
}

$port = if ($env:PORT) { $env:PORT } else { '3100' }
Write-Host ''
Write-Host '=============================================='
Write-Host '  仙途自衍 已启动'
Write-Host "  浏览器打开：http://localhost:$port"
Write-Host '  AI 默认关闭：只用规则引擎与固定 21 条奇遇池'
Write-Host '  配置多模型：编辑项目根目录 .env，然后重启本脚本'
Write-Host '=============================================='
Write-Host ''

Push-Location (Join-Path $root 'server')
npm run dev
