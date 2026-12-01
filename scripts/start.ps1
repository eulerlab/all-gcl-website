# Starts the website on http://127.0.0.1:8000 and opens the browser (Ctrl+C stops it).
# Usage: powershell -ExecutionPolicy Bypass -File scripts\start.ps1 [-Port 8000]
param([int]$Port = 8000)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
uv run allgcl serve --port $Port --open
