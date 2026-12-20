# Builds the Android app (signed release APK) from the current code.
# Needs the signing key in %USERPROFILE%\SigningCodes\ChessRepertoireSigning (see android\app\build.gradle).
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File C:\ChessRepertoire\scripts\build-apk.ps1
# Result: C:\ChessRepertoire\apk\ChessRepertoire.apk  (send this file to the phone)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# Java bundled with Android Studio; the Android SDK path comes from android\local.properties.
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'

# Sync sign-in needs the Firebase project's Android settings file; without
# it the app would close at start-up. See docs\firebase-setup.md.
if (-not (Test-Path (Join-Path $root 'android\app\google-services.json'))) {
    throw 'android\app\google-services.json is missing (Firebase setup, docs\firebase-setup.md step 5).'
}

Push-Location $root
try {
    Write-Host '1/3 Building the web app...'
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Web build failed' }

    Write-Host '2/3 Copying it into the Android project...'
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw 'Capacitor sync failed' }

    Write-Host '3/3 Building the APK...'
    Push-Location android
    try {
        .\gradlew.bat assembleRelease --console=plain
        if ($LASTEXITCODE -ne 0) { throw 'Android build failed' }
    } finally {
        Pop-Location
    }

    New-Item -ItemType Directory -Force apk | Out-Null
    Copy-Item android\app\build\outputs\apk\release\app-release.apk apk\ChessRepertoire.apk -Force
    $size = [math]::Round((Get-Item apk\ChessRepertoire.apk).Length / 1MB, 1)
    Write-Host "Done: $root\apk\ChessRepertoire.apk ($size MB)"
} finally {
    Pop-Location
}
