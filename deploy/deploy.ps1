<#
  Pageberth（存念）原生发布脚本：通过 SSH 把 GitHub Release 运行包或本地源码构建部署到 Linux 主机。

  连接信息属于部署者私有配置，仓库不提供默认值：
    -Server       SSH 目标，例如 deploy@203.0.113.10     （或环境变量 PAGEBERTH_DEPLOY_SERVER）
    -KeyPath      SSH 私钥路径，例如 $env:USERPROFILE\.ssh\pageberth_deploy_ed25519
                                                      （或环境变量 PAGEBERTH_DEPLOY_KEY）
    -ReleaseRepo  GitHub 发布仓库，默认 qujinting/pageberth；使用自己的 fork 发布时改为 owner/repo
                                                      （或环境变量 PAGEBERTH_RELEASE_REPO）

  示例：
    $env:PAGEBERTH_DEPLOY_SERVER = "deploy@203.0.113.10"
    $env:PAGEBERTH_DEPLOY_KEY = "$env:USERPROFILE\.ssh\pageberth_deploy_ed25519"
    powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Version 0.6.1

  远端默认使用 /opt/superdoc、superdoc.service 与 /opt/superdoc-backup，详见 docs/生产部署与运维.md。
#>
param(
  [string]$Server = $env:PAGEBERTH_DEPLOY_SERVER,
  [string]$KeyPath = $env:PAGEBERTH_DEPLOY_KEY,
  [string]$ReleaseRepo = "",
  [string]$Version = "",
  [switch]$FromSource,
  [switch]$InstallDeps,
  [switch]$ViaLocal,
  [string]$DownloadProxy = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

$Server = if ($null -eq $Server) { "" } else { $Server.Trim() }
$KeyPath = if ($null -eq $KeyPath) { "" } else { $KeyPath.Trim() }
if ([string]::IsNullOrWhiteSpace($ReleaseRepo)) {
  if (-not [string]::IsNullOrWhiteSpace($env:PAGEBERTH_RELEASE_REPO)) { $ReleaseRepo = $env:PAGEBERTH_RELEASE_REPO.Trim() } else { $ReleaseRepo = "qujinting/pageberth" }
} else {
  $ReleaseRepo = $ReleaseRepo.Trim()
}

if ([string]::IsNullOrWhiteSpace($Server)) {
  throw "Missing -Server (or PAGEBERTH_DEPLOY_SERVER). Example: -Server deploy@203.0.113.10"
}
if ($Server -match '[\s'']' -or $Server.StartsWith("-")) {
  throw "Invalid -Server value '$Server'. Use an SSH destination such as deploy@203.0.113.10."
}
if ([string]::IsNullOrWhiteSpace($KeyPath)) {
  throw "Missing -KeyPath (or PAGEBERTH_DEPLOY_KEY). Pass the SSH private key used for the target host."
}
if (-not (Test-Path -LiteralPath $KeyPath -PathType Leaf)) {
  throw "SSH private key not found at '$KeyPath'. Pass -KeyPath or set PAGEBERTH_DEPLOY_KEY."
}
if ($ReleaseRepo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
  throw "Invalid -ReleaseRepo '$ReleaseRepo'. Use owner/repo, for example qujinting/pageberth."
}

if (-not $FromSource) {
  if ($InstallDeps) { throw "-InstallDeps is only valid with -FromSource; release bundles already include runtime dependencies." }

  if ([string]::IsNullOrWhiteSpace($Version)) {
    $pkgPath = Join-Path $root "package.json"
    $pkgText = [IO.File]::ReadAllText($pkgPath, [Text.Encoding]::UTF8)
    $pkgMatch = [regex]::Match($pkgText, '"version"\s*:\s*"([^"]+)"')
    if (-not $pkgMatch.Success) { throw "Cannot read version from $pkgPath" }
    $Version = $pkgMatch.Groups[1].Value
  }
  $Version = $Version.Trim()
  if ($Version -match '^[vV]') { $Version = $Version.Substring(1) }
  if ($Version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?$') {
    throw "Invalid version '$Version'. Use SemVer like 0.1.0 or 0.2.0-rc.1."
  }

  $useUploadedBundle = "0"
  $uploadDir = ""
  $uploadComplete = $false
  if ($ViaLocal) {
    $useUploadedBundle = "1"
    $asset = "pageberth-$Version-linux-x64.tar.gz"
    $baseUrl = "https://github.com/$ReleaseRepo/releases/download/v$Version"
    $localBundleDir = Join-Path ([IO.Path]::GetTempPath()) "pageberth-release-$PID"
    New-Item -ItemType Directory -Path $localBundleDir -Force | Out-Null
    try {
      $curlExe = (Get-Command curl.exe -ErrorAction Stop).Source
      $curlArgs = @("--fail", "--location", "--silent", "--show-error", "--retry", "3", "--retry-delay", "2", "--connect-timeout", "15", "--max-time", "420")
      if ($DownloadProxy) { $curlArgs += @("--proxy", $DownloadProxy) }
      Write-Host "[release] Downloading $asset locally ..."
      & $curlExe @curlArgs --output (Join-Path $localBundleDir $asset) "$baseUrl/$asset"
      if ($LASTEXITCODE -ne 0) { throw "Local release bundle download failed (exit $LASTEXITCODE)." }
      & $curlExe @curlArgs --output (Join-Path $localBundleDir "$asset.sha256") "$baseUrl/$asset.sha256"
      if ($LASTEXITCODE -ne 0) { throw "Local checksum download failed (exit $LASTEXITCODE)." }
      $shaText = [IO.File]::ReadAllText((Join-Path $localBundleDir "$asset.sha256"), [Text.Encoding]::UTF8).Trim()
      $expectedHash = ($shaText -split '\s+')[0].ToLowerInvariant()
      $actualHash = (Get-FileHash -LiteralPath (Join-Path $localBundleDir $asset) -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($actualHash -ne $expectedHash) { throw "Local bundle SHA-256 mismatch." }
      Write-Host "[release] Local SHA-256 verified: $actualHash"
      $uploadDir = (& ssh -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 $Server "mktemp -d /var/tmp/pageberth-release.XXXXXX")
      if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($uploadDir)) { throw "Could not create remote upload directory." }
      $uploadDir = ($uploadDir | Select-Object -First 1).Trim()
      Write-Host "[release] Uploading verified bundle to ${Server}:$uploadDir ..."
      & scp -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 -q (Join-Path $localBundleDir $asset) (Join-Path $localBundleDir "$asset.sha256") "${Server}:${uploadDir}/"
      if ($LASTEXITCODE -ne 0) { throw "Failed to upload release bundle." }
      $uploadComplete = $true
    } finally {
      if ($uploadDir -and -not $uploadComplete) {
        & ssh -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 $Server "rm -rf '$uploadDir'" | Out-Null
      }
      if (Test-Path -LiteralPath $localBundleDir) { Remove-Item -LiteralPath $localBundleDir -Recurse -Force }
    }
  }

  Write-Host "[release] Deploying Pageberth $Version to $Server from GitHub Release ..."
  $remote = @'
set -euo pipefail
VERSION="__VERSION__"
REPO="__RELEASE_REPO__"
ASSET="pageberth-${VERSION}-linux-x64.tar.gz"
BASE_URL="https://github.com/${REPO}/releases/download/v${VERSION}"
STAMP="$(date +%Y%m%d-%H%M%S)-$$"
BACKUP="/opt/superdoc-backup/release-${STAMP}.tgz"
REUSE_UPLOADED_BUNDLE="__REUSE_UPLOAD__"
if [ "$REUSE_UPLOADED_BUNDLE" = "1" ]; then
  WORK="__UPLOAD_DIR__"
else
  WORK="$(mktemp -d /var/tmp/pageberth-release.XXXXXX)"
fi

cleanup() {
  rm -rf "$WORK"
}
trap cleanup EXIT

if [ "$REUSE_UPLOADED_BUNDLE" = "1" ]; then
  echo "[1/6] Using SHA-256 verified bundle uploaded to $WORK ..."
else
  echo "[1/6] Downloading ${ASSET} on the server from GitHub Release ..."
  curl --fail --location --silent --show-error --retry 3 --retry-delay 2 --connect-timeout 15 --max-time 600 --proto '=https' --tlsv1.2 --output "$WORK/$ASSET" "$BASE_URL/$ASSET"
  curl --fail --location --silent --show-error --retry 3 --retry-delay 2 --connect-timeout 15 --max-time 120 --proto '=https' --tlsv1.2 --output "$WORK/$ASSET.sha256" "$BASE_URL/$ASSET.sha256"
fi

echo "[2/6] Verifying SHA-256 ..."
(cd "$WORK" && sha256sum -c "$ASSET.sha256")

echo "[3/6] Extracting and checking runtime bundle ..."
mkdir -p "$WORK/unpacked"
tar -xzf "$WORK/$ASSET" -C "$WORK/unpacked"
RUNTIME="$WORK/unpacked/pageberth-${VERSION}-linux-x64"
for required in package.json dist server-dist server-dist/index.js server-dist/backup.js node_modules; do
  if [ ! -e "$RUNTIME/$required" ]; then
    echo "Release bundle is missing required path: $required" >&2
    exit 1
  fi
done

echo "[4/6] Backing up current runtime to $BACKUP ..."
sudo mkdir -p /opt/superdoc-backup
sudo tar -czf "$BACKUP" -C /opt/superdoc dist server-dist node_modules package.json
echo "previous release saved: $BACKUP"

rollback_runtime() {
  echo "health check or activation failed; restoring previous runtime from $BACKUP" >&2
  sudo journalctl -u superdoc -n 40 --no-pager >&2 || true
  sudo systemctl stop superdoc || true
  sudo rm -rf /opt/superdoc/dist /opt/superdoc/server-dist /opt/superdoc/node_modules
  sudo tar -xzf "$BACKUP" -C /opt/superdoc
  sudo chown -R root:root /opt/superdoc/dist /opt/superdoc/server-dist /opt/superdoc/node_modules
  sudo chown root:root /opt/superdoc/package.json
  sudo chmod -R go-w /opt/superdoc/dist /opt/superdoc/server-dist /opt/superdoc/node_modules
  sudo chmod go-w /opt/superdoc/package.json
  sudo systemctl start superdoc
}

echo "[5/6] Stopping superdoc and activating Pageberth ${VERSION} ..."
if ! sudo systemctl stop superdoc; then
  echo "Could not stop superdoc; current runtime was left untouched." >&2
  exit 1
fi
if ! {
  sudo rm -rf /opt/superdoc/dist /opt/superdoc/server-dist /opt/superdoc/node_modules &&
  sudo cp -a "$RUNTIME/dist" "$RUNTIME/server-dist" "$RUNTIME/node_modules" "$RUNTIME/package.json" /opt/superdoc/ &&
  sudo chown -R root:root /opt/superdoc/dist /opt/superdoc/server-dist /opt/superdoc/node_modules &&
  sudo chown root:root /opt/superdoc/package.json &&
  sudo chmod -R go-w /opt/superdoc/dist /opt/superdoc/server-dist /opt/superdoc/node_modules &&
  sudo chmod go-w /opt/superdoc/package.json &&
  sudo systemctl start superdoc
}; then
  rollback_runtime
  exit 1
fi

echo "[6/6] Waiting for /api/health to report version ${VERSION} ..."
ok=0
health=""
for _ in $(seq 1 40); do
  sleep 0.5
  if health="$(curl -fsS --max-time 3 http://127.0.0.1:3100/api/health)" &&
    grep -Fq '"ok":true' <<<"$health" &&
    grep -Fq "\"version\":\"${VERSION}\"" <<<"$health"; then
    ok=1
    break
  fi
done
if [ "$ok" != "1" ]; then
  rollback_runtime
  exit 1
fi

echo "release deployed OK"
printf '%s\n' "$health"
'@
  $remote = $remote.Replace("__VERSION__", $Version).Replace("__RELEASE_REPO__", $ReleaseRepo).Replace("__REUSE_UPLOAD__", $useUploadedBundle).Replace("__UPLOAD_DIR__", $uploadDir).Replace("`r`n", "`n")
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($remote))
  & ssh -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 $Server "echo $b64 | base64 -d | bash"
  if ($LASTEXITCODE -ne 0) {
    if ($ViaLocal -and $uploadDir) {
      & ssh -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 $Server "rm -rf '$uploadDir'" | Out-Null
    }
    throw "Remote release deployment failed (exit $LASTEXITCODE). If activation failed, the previous runtime was restored from the server-side backup."
  }
  Write-Host "Done. Pageberth $Version is deployed to $Server and the remote /api/health check passed. Verify your own site URL (PUBLIC_ORIGIN)/api/health."
  exit 0
}

Write-Host "[source] Building and deploying from the local source tree ..."
$stage = Join-Path $root ".deploy-stage"

Write-Host "[1/4] Building client and server bundles..."
Push-Location $root
try {
  & pnpm run build:all
  if ($LASTEXITCODE -ne 0) { throw "Build failed (exit $LASTEXITCODE)" }
} finally {
  Pop-Location
}

Write-Host "[2/4] Staging release archive..."
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force (Join-Path $stage "dist"), (Join-Path $stage "server-dist") | Out-Null
Copy-Item -Recurse (Join-Path $root "dist\*") (Join-Path $stage "dist")
Copy-Item (Join-Path $root "server-dist\index.js"), (Join-Path $root "server-dist\backup.js") (Join-Path $stage "server-dist")
Copy-Item (Join-Path $root "deploy\package.json") (Join-Path $stage "package.json")
$tgz = Join-Path $stage "superdoc-release.tgz"
& tar.exe -czf $tgz -C $stage dist server-dist package.json
if ($LASTEXITCODE -ne 0) { throw "tar failed (exit $LASTEXITCODE)" }

Write-Host "[3/4] Uploading release to $Server ..."
& scp -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 $tgz "${Server}:/tmp/superdoc-release.tgz"
if ($LASTEXITCODE -ne 0) { throw "scp failed (exit $LASTEXITCODE)" }

Write-Host "[4/4] Activating release (with automatic rollback on failed health check)..."
$installFlag = if ($InstallDeps) { "1" } else { "0" }
$remote = @'
set -euo pipefail
STAMP=$(date +%Y%m%d-%H%M%S)
BK=/opt/superdoc-backup/release-$STAMP.tgz
sudo mkdir -p /opt/superdoc-backup
sudo tar -czf "$BK" -C /opt/superdoc dist server-dist package.json
echo "previous release saved: $BK"
INSTALL_DEPS=__INSTALL_DEPS__
WORK=$(mktemp -d)
tar -xzf /tmp/superdoc-release.tgz -C "$WORK"
if [ "$INSTALL_DEPS" = "1" ]; then
  sudo cp "$WORK/package.json" /opt/superdoc/package.json
  cd /opt/superdoc
  sudo env npm_config_cache=/tmp/superdoc-npm-cache npm install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com
fi
sudo systemctl stop superdoc
sudo rm -rf /opt/superdoc/dist /opt/superdoc/server-dist
sudo cp -a "$WORK/dist" "$WORK/server-dist" /opt/superdoc/
sudo chown -R root:root /opt/superdoc/dist /opt/superdoc/server-dist
sudo chmod -R go-w /opt/superdoc/dist /opt/superdoc/server-dist
sudo systemctl start superdoc
ok=0
for i in $(seq 1 20); do
  sleep 0.5
  if curl -fsS --max-time 3 http://127.0.0.1:3100/api/health | grep -q '"ok":true'; then ok=1; break; fi
done
rm -rf "$WORK"
if [ "$ok" != "1" ]; then
  echo "health check failed; rolling back to $BK" >&2
  sudo journalctl -u superdoc -n 30 --no-pager >&2 || true
  sudo systemctl stop superdoc
  sudo rm -rf /opt/superdoc/dist /opt/superdoc/server-dist
  sudo tar -xzf "$BK" -C /opt/superdoc
  sudo chown -R root:root /opt/superdoc/dist /opt/superdoc/server-dist
  sudo chmod -R go-w /opt/superdoc/dist /opt/superdoc/server-dist
  sudo systemctl start superdoc
  exit 1
fi
echo "release deployed OK"
curl -fsS --max-time 5 http://127.0.0.1:3100/api/health; echo
'@
$remote = $remote.Replace("__INSTALL_DEPS__", $installFlag).Replace("`r`n", "`n")
$b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($remote))
& ssh -i $KeyPath -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 $Server "echo $b64 | base64 -d | bash"
if ($LASTEXITCODE -ne 0) { throw "Remote deployment failed (exit $LASTEXITCODE). Previous release was restored automatically if the health check failed." }
Write-Host "Done. Pageberth is deployed to $Server and the remote /api/health check passed. Verify your own site URL (PUBLIC_ORIGIN)/api/health."
