# One-time setup with uv: creates .venv (Python from .python-version) and installs the locked dependencies.
# Usage (from the repository root):  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host "uv was not found. Install it with one of:" -ForegroundColor Yellow
    Write-Host '  winget install --id=astral-sh.uv -e'
    Write-Host '  powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"'
    Write-Host "then open a new terminal and run this script again."
    exit 1
}
uv sync
uv run allgcl info
