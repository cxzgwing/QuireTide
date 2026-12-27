[CmdletBinding()]
param(
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$Sdk = $env:ANDROID_HOME,
    [string]$BuildTools = $env:ANDROID_BUILD_TOOLS,
    [string]$Platform = $env:ANDROID_PLATFORM
)
$ErrorActionPreference = 'Stop'
$buildArgs = @()
if ($JavaHome) { $buildArgs += @('--jdk', $JavaHome) }
if ($Sdk) { $buildArgs += @('--sdk', $Sdk) }
if ($BuildTools) { $buildArgs += @('--tools', $BuildTools) }
if ($Platform) { $buildArgs += @('--platform', $Platform) }
& node (Join-Path $PSScriptRoot 'scripts/build-android.mjs') @buildArgs
if ($LASTEXITCODE -ne 0) { throw "Android build failed ($LASTEXITCODE)" }
