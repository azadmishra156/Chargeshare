# Run from the original checkout after Expo has generated apps/mobile/android.
[CmdletBinding()]
param(
    [ValidateSet('arm64-v8a', 'x86_64')]
    [string[]] $Architecture = @('arm64-v8a', 'x86_64'),
    [switch] $Offline
)
$ErrorActionPreference = 'Stop'
$android = Resolve-Path (Join-Path $PSScriptRoot '..\..\apps\mobile\android')
$init = Join-Path $PSScriptRoot 'windows-native.gradle'
$oldJava = $env:JAVA_HOME
$oldSdk = $env:ANDROID_HOME
$oldMode = $env:NODE_ENV
$oldJobs = $env:CMAKE_BUILD_PARALLEL_LEVEL
Push-Location -LiteralPath $android.Path
try {
    $jbr = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
    if (Test-Path "$jbr\bin\java.exe") { $env:JAVA_HOME = $jbr }
    if (!$env:ANDROID_HOME) {
        $env:ANDROID_HOME = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
    }
    $env:NODE_ENV = 'development'
    $env:CMAKE_BUILD_PARALLEL_LEVEL = '2'
    $options = @('--no-daemon', '--console=plain', '--max-workers=2', '--init-script', $init)
    if ($Offline) { $options += '--offline' }
    foreach ($abi in $Architecture) {
        # On x86 emulators with ARM translation, SoLoader searches the APK's
        # x86_64 directory. Extract ARM libraries to the selected ABI directory.
        $abiOptions = @("-PreactNativeArchitectures=$abi")
        if ($abi -eq 'arm64-v8a') { $abiOptions += '-Pexpo.useLegacyPackaging=true' }
        & .\gradlew.bat :app:assembleDebug @abiOptions @options
        if ($LASTEXITCODE -ne 0) { throw "Gradle failed for $abi" }
        $apk = Get-Item -LiteralPath 'app\build\outputs\apk\debug\app-debug.apk'
        $out = Join-Path $android.Path "build\verified-apks\app-debug-$abi.apk"
        [void][IO.Directory]::CreateDirectory((Split-Path $out))
        Copy-Item -LiteralPath $apk.FullName -Destination $out
        Write-Output $out
    }
} finally {
    Pop-Location
    $env:JAVA_HOME = $oldJava
    $env:ANDROID_HOME = $oldSdk
    $env:NODE_ENV = $oldMode
    $env:CMAKE_BUILD_PARALLEL_LEVEL = $oldJobs
}
