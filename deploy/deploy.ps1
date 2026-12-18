param(
  [string]$Server = "admin@203.0.113.10",
  [string]$KeyPath = (Join-Path $env:USERPROFILE ".ssh\pageberth_deploy_ed25519"),
  [switch]$InstallDeps
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $root ".deploy-stage"
$stageFull = $null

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
Write-Host "Done. Production is live at https://qujt.cn"
