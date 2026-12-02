param(
  [string]$OutPath = ""
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ([string]::IsNullOrWhiteSpace($OutPath)) {
  $OutPath = Join-Path $RepoRoot 'release\NavEasy-Setup.exe'
}

$CacheDir = Join-Path $PSScriptRoot '.cache'
$Wv2Version = '1.0.2903.40'
$Wv2ExtractDir = Join-Path $CacheDir "webview2-$Wv2Version"
$NupkgPath = Join-Path $CacheDir "microsoft.web.webview2.$Wv2Version.nupkg"
$NupkgZipPath = Join-Path $CacheDir "microsoft.web.webview2.$Wv2Version.zip"

New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $OutPath) | Out-Null

# 1. Locate .NET Framework 4.8 C# compiler (built into Windows 10/11 & GitHub Actions windows-latest)
$CscPath = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $CscPath)) {
  throw "C# compiler not found at $CscPath"
}

# 2. Fetch and cache official Microsoft.Web.WebView2 NuGet package
$CoreDll = Join-Path $Wv2ExtractDir 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$WinFormsDll = Join-Path $Wv2ExtractDir 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$LoaderDll = Join-Path $Wv2ExtractDir 'runtimes\win-x64\native\WebView2Loader.dll'

if (-not ((Test-Path $CoreDll) -and (Test-Path $WinFormsDll) -and (Test-Path $LoaderDll))) {
  $NugetUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$Wv2Version/microsoft.web.webview2.$Wv2Version.nupkg"
  Write-Host "Downloading Microsoft.Web.WebView2 $Wv2Version from NuGet..."
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $NugetUrl -OutFile $NupkgPath -UseBasicParsing
  Copy-Item $NupkgPath $NupkgZipPath -Force
  if (Test-Path $Wv2ExtractDir) {
    Remove-Item $Wv2ExtractDir -Recurse -Force
  }
  Expand-Archive -Path $NupkgZipPath -DestinationPath $Wv2ExtractDir -Force
  Remove-Item $NupkgZipPath -Force -ErrorAction SilentlyContinue
}

foreach ($reqFile in @($CoreDll, $WinFormsDll, $LoaderDll)) {
  if (-not (Test-Path $reqFile)) {
    throw "Required WebView2 artifact missing: $reqFile"
  }
}

# 3. Inline offline WOFF2 brand fonts (Montserrat, Inter, JetBrains Mono) into ui.html
$FontSpecs = @(
  @{ Family = 'Montserrat'; Weight = 700; File = 'node_modules\@fontsource\montserrat\files\montserrat-latin-700-normal.woff2' },
  @{ Family = 'Montserrat'; Weight = 800; File = 'node_modules\@fontsource\montserrat\files\montserrat-latin-800-normal.woff2' },
  @{ Family = 'Inter'; Weight = 400; File = 'node_modules\@fontsource\inter\files\inter-latin-400-normal.woff2' },
  @{ Family = 'Inter'; Weight = 500; File = 'node_modules\@fontsource\inter\files\inter-latin-500-normal.woff2' },
  @{ Family = 'Inter'; Weight = 600; File = 'node_modules\@fontsource\inter\files\inter-latin-600-normal.woff2' },
  @{ Family = 'JetBrains Mono'; Weight = 400; File = 'node_modules\@fontsource\jetbrains-mono\files\jetbrains-mono-latin-400-normal.woff2' },
  @{ Family = 'JetBrains Mono'; Weight = 600; File = 'node_modules\@fontsource\jetbrains-mono\files\jetbrains-mono-latin-600-normal.woff2' }
)

$FontCssBuilder = New-Object System.Text.StringBuilder
foreach ($spec in $FontSpecs) {
  $fullFontPath = Join-Path $RepoRoot $spec.File
  if (Test-Path $fullFontPath) {
    $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($fullFontPath))
    [void]$FontCssBuilder.AppendLine("@font-face { font-family: '$($spec.Family)'; font-style: normal; font-weight: $($spec.Weight); font-display: swap; src: url('data:font/woff2;base64,$b64') format('woff2'); }")
  }
}

$UiSourcePath = Join-Path $PSScriptRoot 'ui.html'
$UiBundledPath = Join-Path $CacheDir 'ui.bundled.html'
$UiRaw = [IO.File]::ReadAllText($UiSourcePath, [Text.Encoding]::UTF8)
$UiBundled = $UiRaw.Replace('/*__OFFLINE_FONTS__*/', $FontCssBuilder.ToString())
[IO.File]::WriteAllText($UiBundledPath, $UiBundled, (New-Object Text.UTF8Encoding($false)))

# 4. Sync assembly version dynamically with package.json
$PkgJson = Get-Content (Join-Path $RepoRoot 'package.json') -Raw | ConvertFrom-Json
$PkgVer = [string]$PkgJson.version
$VerParts = $PkgVer.Split('.')
$WinVer = if ($VerParts.Length -eq 3) { "$PkgVer.0" } else { '1.0.0.0' }

$ProgramSrc = Join-Path $PSScriptRoot 'Program.cs'
$ProgramPatched = Join-Path $CacheDir 'Program.patched.cs'
$SrcText = [IO.File]::ReadAllText($ProgramSrc, [Text.Encoding]::UTF8)
$SrcText = $SrcText.Replace('[assembly: AssemblyVersion("1.0.0.0")]', "[assembly: AssemblyVersion(""$WinVer"")]")
$SrcText = $SrcText.Replace('[assembly: AssemblyFileVersion("1.0.0.0")]', "[assembly: AssemblyFileVersion(""$WinVer"")]")
[IO.File]::WriteAllText($ProgramPatched, $SrcText, (New-Object Text.UTF8Encoding($false)))

# 5. Compile single-file native x64 executable with Teltech icon and PerMonitorV2 manifest
$IconPath = Join-Path $RepoRoot 'build\icon.ico'
$ManifestPath = Join-Path $PSScriptRoot 'app.manifest'

$CscArgs = @(
  '/nologo',
  '/optimize+',
  '/target:winexe',
  '/platform:x64',
  "/win32icon:$IconPath",
  "/win32manifest:$ManifestPath",
  "/out:$OutPath",
  '/r:System.dll',
  '/r:System.Core.dll',
  '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll',
  '/r:System.Net.Http.dll',
  '/r:System.Web.Extensions.dll',
  "/r:$CoreDll",
  "/r:$WinFormsDll",
  "/resource:$UiBundledPath,NavEasySetup.ui.html",
  "/resource:$CoreDll,NavEasySetup.Microsoft.Web.WebView2.Core.dll",
  "/resource:$WinFormsDll,NavEasySetup.Microsoft.Web.WebView2.WinForms.dll",
  "/resource:$LoaderDll,NavEasySetup.WebView2Loader.dll",
  $ProgramPatched
)

Write-Host "Compiling NavEasy-Setup.exe (v$PkgVer, single-file WebView2 x64)..."
& $CscPath @CscArgs
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe compilation failed with exit code $LASTEXITCODE"
}

$SizeKb = [Math]::Round((Get-Item $OutPath).Length / 1KB, 1)
Write-Host "Built $OutPath ($SizeKb KB)"
