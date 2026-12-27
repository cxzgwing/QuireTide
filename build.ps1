param([switch]$TestNative,[switch]$MeasureMemory)
if($MeasureMemory){$TestNative=$true}
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
function Get-QuireTideDigest([string]$Name) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead((Join-Path $PSScriptRoot $Name))
    try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $algorithm.Dispose() }
}
node scripts/bundle.mjs
if ($LASTEXITCODE) { throw 'Bundle failed' }
$version='1.0.3800.47'
$hash='56C9F26BDD07916A2D1949FB58A5C7E434DFA1173577DCA879206050C4E718DB'
$archive=".build\webview2-$version.zip"
$sdk=".build\sdk-$version"
if (!(Test-Path $archive)) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $client=New-Object System.Net.WebClient
    try {
        $client.DownloadFile("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg",(Join-Path $PSScriptRoot $archive))
    } finally { $client.Dispose() }
}
if ((Get-QuireTideDigest $archive) -ne $hash) {throw 'WebView2 SDK hash mismatch'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead((Join-Path $PSScriptRoot $archive))
try {
    foreach ($name in 'lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll',
        'runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt','NOTICE.txt') {
        $dest=Join-Path (Join-Path $PSScriptRoot $sdk) $name
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($name),$dest,$true)
    }
} finally { $zip.Dispose() }
$notices = @('.build\js-licenses.txt',"$sdk\LICENSE.txt","$sdk\NOTICE.txt") | ForEach-Object { [IO.File]::ReadAllText((Resolve-Path $_).Path) }
$notices[1]="Microsoft.Web.WebView2 $version"+[Environment]::NewLine+$notices[1]
[IO.File]::WriteAllText((Join-Path $PSScriptRoot '.build\licenses.txt'),($notices -join ([Environment]::NewLine*2)))
$lib="$sdk\lib\net462\Microsoft.Web.WebView2"
$refs=@('System.Windows.Forms.dll','System.Drawing.dll','System.Web.Extensions.dll','System.Core.dll',"$lib.Core.dll","$lib.WinForms.dll")
$resources=@("$lib.Core.dll,Core.dll","$lib.WinForms.dll,WinForms.dll",
    "$sdk\runtimes\win-x64\native\WebView2Loader.dll,WebView2Loader.dll")
foreach($file in 'index.html','quiretide.svg','app.js','app.css','math-worker.js','flow-worker.js','read-worker.js','licenses.txt'){$resources+=".build\$file,$file"}
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$appVersion=(Get-Content -LiteralPath package.json -Encoding UTF8 -Raw | ConvertFrom-Json).version
if($appVersion -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid package version'}
$outputExe="output\页澜-$appVersion.exe"
New-Item -Path output -ItemType Directory -Force | Out-Null
$flags=@('/nologo','/optimize+','/platform:x64','/target:winexe','/codepage:65001','/win32icon:assets\quiretide.ico','/win32manifest:desktop\app.manifest')
$flags+=$refs | ForEach-Object {"/reference:$_"}
$flags+=$resources | ForEach-Object {"/resource:$_"}
if($TestNative){
    $flags+='/define:TEST_NATIVE','/out:.build\NativeTest.exe'
    if($MeasureMemory){$flags+='/define:MEASURE_MEMORY','tests\MemoryTest.cs'}
    else{$flags+='tests\NativeTest.cs'}
}else{$flags+="/out:$outputExe"}
& $compiler @flags desktop\Program.cs desktop\Files.cs desktop\Window.cs
if($LASTEXITCODE) { throw "Build failed" }
if($TestNative){
    $p=Start-Process -FilePath .build\NativeTest.exe -WindowStyle Hidden -PassThru
    if(!$p.WaitForExit(45000)){ $p.Kill(); throw 'Native test timed out' }
    Get-Content .build\test-result.txt -Encoding UTF8
    if($p.ExitCode){ throw "Native test failed" }
}else{ Write-Output ("$outputExe SHA256 " + (Get-QuireTideDigest $outputExe)) }
