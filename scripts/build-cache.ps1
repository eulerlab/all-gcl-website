# One-time: reads data\all-gcl\all_GCL_table.parquet and writes the explorer cache (a few minutes).
# Usage: powershell -ExecutionPolicy Bypass -File scripts\build-cache.ps1 [-Force]
param([switch]$Force)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if ($Force) { uv run allgcl build-cache --force } else { uv run allgcl build-cache }
