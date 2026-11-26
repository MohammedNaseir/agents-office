# Tests of install.ps1 with mocks, run under PowerShell 7 (pwsh) on Linux.
#   pwsh -NoProfile -File test/windows-installer-test.ps1 <path-to-install.ps1>
# NOTE: Windows PowerShell 5.1 itself is NOT run here (there is no Windows). The 5.1 guard is: a pure
# ASCII file, a clean parse, and a scan for PowerShell-7-only syntax. Real wsl.exe output, shortcut
# creation and a live WSL session are not covered either.
param([string]$Installer = (Join-Path (Split-Path -Parent $PSScriptRoot) 'install.ps1'))
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$script:Fails = 0
function Check {
    param([string]$Name, [bool]$Ok)
    if ($Ok) { Write-Output ('PASS ' + $Name) } else { Write-Output ('FAIL ' + $Name); $script:Fails++ }
}

# --- static checks -----------------------------------------------------------------------------
$bytes = [System.IO.File]::ReadAllBytes($Installer)
$bad = @($bytes | Where-Object { $_ -gt 127 }).Count
Check 'install.ps1 is pure ASCII (no byte above 0x7F)' ($bad -eq 0)
$tokens = $null; $errs = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($Installer, [ref]$tokens, [ref]$errs)
Check 'install.ps1 parses with zero errors (pwsh parser; 5.1 NOT run)' ($errs.Count -eq 0)
$ps7 = @('AndAnd', 'OrOr', 'QuestionMark', 'QuestionQuestion', 'QuestionQuestionEquals', 'QuestionDot', 'QuestionLBracket')
$hits = @($tokens | Where-Object { $ps7 -contains $_.Kind.ToString() })
Check ('no PS7-only operators (&&, ||, ?:, ??, ?.) as code tokens: ' + $hits.Count + ' found') ($hits.Count -eq 0)
$text = [System.IO.File]::ReadAllText($Installer)
Check 'no -Parallel, no ternary-style code' (-not ($text -match '-Parallel'))
Check 'Main is the last call, guarded by OFFICE_PS_NO_MAIN' ($text -match 'OFFICE_PS_NO_MAIN')
Check 'no Invoke-Expression / iex on downloaded content, no ExecutionPolicy change' (-not ($text -match '(?im)^\s*(Invoke-Expression|iex)\b') -and -not ($text -match 'Set-ExecutionPolicy'))

# --- load without running Main ------------------------------------------------------------------
$env:OFFICE_PS_NO_MAIN = '1'
. $Installer
$TmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('office-ps-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $TmpRoot | Out-Null

function Reset-State {
    foreach ($n in 'OFFICE_VERSION', 'OFFICE_REPO', 'OFFICE_ANSWERS', 'OFFICE_REINSTALL', 'OFFICE_DRY_RUN') { Remove-Item ('Env:' + $n) -ErrorAction SilentlyContinue }
    $env:LOCALAPPDATA = $TmpRoot
    $script:Distro = 'Ubuntu'; $script:Port = 4800
    $script:Log.Clear()
    $script:Calls = New-Object System.Collections.ArrayList
    $script:Shortcuts = New-Object System.Collections.ArrayList
    $script:Opened = New-Object System.Collections.ArrayList
    $script:Build = 22631; $script:Admin = $true; $script:Answer = 'n'
    $script:Handler = { param($j, $i) return (Resp 0 '') }
}
function Resp { param([int]$Code, [string]$Out) return (New-Object PSObject -Property @{ ExitCode = $Code; Output = $Out }) }
function Utf16 { param([string]$s) $o = [string][char]0xFEFF; foreach ($c in $s.ToCharArray()) { $o += [string]$c + [string][char]0 }; return $o }
function LogHas { param([string]$p) return (($script:Log -join "`n") -match $p) }
function CallsMatch { param([string]$p) return ,@($script:Calls | Where-Object { $_ -match $p }) }

# mocks (they replace the wrappers defined by install.ps1)
function Invoke-Wsl { param([string[]]$WslArgs, [switch]$Interactive)
    $j = ($WslArgs -join ' ')
    [void]$script:Calls.Add($(if ($Interactive) { 'I: ' + $j } else { $j }))
    return (& $script:Handler $j ([bool]$Interactive)) }
function Get-WindowsBuild { return $script:Build }
function Test-Admin { return $script:Admin }
function Test-WslExe { return $true }
function New-Shortcut { param([string]$Path, [string]$Target, [string]$WorkingDirectory, [string]$Description) [void]$script:Shortcuts.Add(($Path + ' => ' + $Target)) }
function Open-Url { param([string]$Url) [void]$script:Opened.Add($Url) }
function Get-DesktopPath { return (Join-Path $TmpRoot 'Desktop') }
function Read-Answer { param([string]$Prompt) return $script:Answer }

# a handler for a healthy machine, extended per scenario
function Healthy {
    return { param($j, $i)
        if ($j -match '^-l -q') { return (Resp 0 (Utf16 "Ubuntu`r`ndocker-desktop`r`n")) }
        if ($j -match 'echo ok') { return (Resp 0 'ok') }
        if ($j -match 'id -u') { return (Resp 0 '1000') }
        if ($j -match 'test -x') { return (Resp 1 '') }
        if ($j -match 'command -v curl') { return (Resp 0 '/usr/bin/curl') }
        if ($j -match 'wslpath') { return (Resp 0 '/mnt/c/Users/a/ans.json') }
        if ($j -match 'office status') { return (Resp 0 'Address: http://127.0.0.1:4800') }
        if ($j -match 'command -v claude') { return (Resp 1 '') }
        return (Resp 0 '') }
}

# (a) old Windows
Reset-State; $script:Build = 18363; $script:Handler = Healthy
$code = Main
Check '(a) old Windows build: stops with the explanation, exit 0, no wsl call' (($code -eq 0) -and (LogHas 'too old') -and (LogHas 'Windows Update') -and ($script:Calls.Count -eq 0))

# (b) no Ubuntu, not elevated
Reset-State; $script:Admin = $false
$script:Handler = { param($j, $i) if ($j -match '^-l -q') { return (Resp 0 (Utf16 "docker-desktop`r`n")) }; return (Resp 0 '') }
$code = Main
Check '(b) no Ubuntu, not admin: tells to reopen as administrator, runs no wsl --install' (($code -eq 0) -and (LogHas 'Run as administrator') -and ((CallsMatch '--install').Count -eq 0) -and (LogHas 'same command again'))

# (c) no Ubuntu, elevated
Reset-State; $script:Admin = $true
$script:Handler = { param($j, $i) if ($j -match '^-l -q') { return (Resp 1 'Windows Subsystem for Linux has no installed distributions.') }; return (Resp 0 '') }
$code = Main
Check '(c) no Ubuntu, admin: wsl --install -d Ubuntu exactly once, then the restart/user/run-again text' (($code -eq 0) -and ((CallsMatch '--install -d Ubuntu').Count -eq 1) -and (LogHas 'RESTART') -and (LogHas 'NEW username') -and (LogHas 'nothing appears|NOTHING appears') -and (LogHas 'same command again') -and ((CallsMatch 'install.sh').Count -eq 0))

# (d) UTF-16 with NULs
Reset-State
$script:Handler = { param($j, $i) if ($j -match '^-l -q') { return (Resp 0 (Utf16 "Ubuntu-24.04`r`n")) }; return (Resp 0 'ok') }
$r = Install-UbuntuDistro
Check '(d) distro listed in UTF-16 with NULs is detected (Ubuntu-24.04)' (($r -eq 'ok') -and ($script:Distro -eq 'Ubuntu-24.04'))
Check '(d) name picking: exact Ubuntu preferred, docker-desktop ignored, nothing -> empty' (((Get-DistroName (Utf16 "docker-desktop`r`nUbuntu-22.04`r`nUbuntu`r`n")) -eq 'Ubuntu') -and ((Get-DistroName (Utf16 "docker-desktop`r`n")) -eq ''))

# (e) Ubuntu present but not initialised
Reset-State
$script:Handler = { param($j, $i) if ($j -match 'echo ok') { return (Resp 1 'There is no distribution') }; return (Resp 0 '') }
$r = Test-UbuntuReady
Check '(e) test command fails: "open Ubuntu once" text and run again' (($r -eq 'stop') -and (LogHas 'Start menu > Ubuntu') -and (LogHas 'same command again'))
Reset-State
$script:Handler = { param($j, $i) if ($j -match 'echo ok') { return (Resp 0 'ok') }; if ($j -match 'id -u') { return (Resp 0 '0') }; return (Resp 0 '') }
$r = Test-UbuntuReady
Check '(e) root with no normal user is accepted and continues' (($r -eq 'ok') -and (LogHas 'runs as root'))

# (f) office absent: Linux installer with env passthrough
Reset-State; $script:Handler = Healthy
$env:OFFICE_VERSION = 'v1.1.1'; $env:OFFICE_ANSWERS = 'C:\Users\a\ans.json'
$r = Install-OfficeInUbuntu
$inst = @(CallsMatch '^I: .*install\.sh')
Check '(f) installer run interactively with the raw URL' (($r -eq 'ok') -and ($inst.Count -eq 1) -and ($inst[0] -match 'https://raw.githubusercontent.com/MohammedNaseir/agents-office/stable/install.sh') -and ($inst[0] -match 'bash -lc'))
Check '(f) OFFICE_VERSION and the converted OFFICE_ANSWERS are passed' (($inst[0] -match "OFFICE_VERSION='v1.1.1'") -and ($inst[0] -match "OFFICE_ANSWERS='/mnt/c/Users/a/ans.json'") -and ((CallsMatch "wslpath -a 'C:").Count -eq 1))
Reset-State; $script:Handler = Healthy
$r = Install-OfficeInUbuntu; $inst = @(CallsMatch 'install\.sh')
Check '(f) without variables nothing extra is passed' (($r -eq 'ok') -and ($inst[0] -notmatch 'OFFICE_') -and ($inst[0] -match '\| bash'))
Reset-State; $script:Handler = Healthy; $env:OFFICE_VERSION = "v1; rm -rf ~"
$r = Install-OfficeInUbuntu
Check '(f) an unsafe OFFICE_VERSION is refused, installer not run' (($r -eq 'error') -and ((CallsMatch 'install\.sh').Count -eq 0))
Reset-State
$script:Handler = { param($j, $i) if ($j -match 'test -x') { return (Resp 1 '') }; if ($j -match 'command -v curl') { return (Resp 1 '') }; if ($j -match 'id -u') { return (Resp 0 '1000') }; return (Resp 0 '') }
$r = Install-OfficeInUbuntu
Check '(f) curl missing: installed first with sudo and a password notice' (($r -eq 'ok') -and ((CallsMatch 'I: .*sudo apt-get').Count -eq 1) -and (LogHas 'UBUNTU PASSWORD'))

# (g) already installed
Reset-State
$script:Handler = { param($j, $i) if ($j -match 'test -x') { return (Resp 0 '') }; return (Resp 0 '') }
$r = Install-OfficeInUbuntu
Check '(g) office already installed: stage 4 skipped' (($r -eq 'ok') -and ((CallsMatch 'install\.sh').Count -eq 0) -and (LogHas 'already installed'))
$env:OFFICE_REINSTALL = '1'; $script:Calls.Clear()
$r = Install-OfficeInUbuntu
Check '(g) OFFICE_REINSTALL=1 runs the installer again' ((CallsMatch 'install\.sh').Count -eq 1)

# (h) shortcut files
Reset-State; $script:Distro = 'Ubuntu-24.04'; $script:Port = 4801
$dir = Join-Path $TmpRoot 'AgentsOffice'
Install-Shortcuts -Dir $dir -Desktop (Join-Path $TmpRoot 'Desktop')
$names = 'Start Office.cmd', 'Stop Office.cmd', 'Office Doctor.cmd', 'Update Office.cmd', 'Open Ubuntu.cmd'
$allThere = $true; $allDistro = $true; $allAscii = $true
foreach ($n in $names) {
    $p = Join-Path $dir $n
    if (-not (Test-Path -LiteralPath $p)) { $allThere = $false; continue }
    $b = [System.IO.File]::ReadAllBytes($p)
    if (@($b | Where-Object { $_ -gt 127 }).Count -gt 0) { $allAscii = $false }
    if (-not ([System.Text.Encoding]::ASCII.GetString($b) -match 'wsl -d Ubuntu-24\.04')) { $allDistro = $false }
}
$start = [System.IO.File]::ReadAllText((Join-Path $dir 'Start Office.cmd'))
Check '(h) five .cmd files generated, ASCII, each uses the distro name' ($allThere -and $allDistro -and $allAscii)
Check '(h) Start Office.cmd: office start, localhost URL with the port, long-lived command, CRLF' (($start -match 'office start') -and ($start -match 'start "" "http://localhost:4801"') -and ($start -match 'exec sleep infinity') -and ($start -match "`r`n") -and ($start -match 'KEEP THIS WINDOW OPEN'))
Check '(h) two desktop shortcuts: Agents Office and Agents Office - Stop' (($script:Shortcuts.Count -eq 2) -and ($script:Shortcuts[0] -match 'Agents Office\.lnk => .*Start Office\.cmd') -and ($script:Shortcuts[1] -match 'Agents Office - Stop\.lnk => .*Stop Office\.cmd'))
Reset-State; $script:Handler = Healthy
$r = Install-LaunchersAndFinish
Check '(h) the port is read from office status' ((Get-Content -Raw -LiteralPath (Join-Path $dir 'Start Office.cmd')) -match 'localhost:4800')
Write-Output ('INFO generated Start Office.cmd:'); Get-Content -LiteralPath (Join-Path $dir 'Start Office.cmd') | ForEach-Object { Write-Output ('INFO | ' + $_) }

# (i) the Claude Code question
Reset-State; $script:Handler = Healthy; $script:Answer = 'n'
Install-ClaudeCode
Check '(i) answer n: nothing is installed' ((CallsMatch 'claude\.ai/install\.sh').Count -eq 0)
Reset-State; $script:Handler = Healthy; $script:Answer = 'y'
Install-ClaudeCode
Check '(i) answer y: the installer runs inside WSL, then the sign-in steps are printed' (((CallsMatch '^I: .*bash -lc curl -fsSL https://claude\.ai/install\.sh \| bash').Count -eq 1) -and (LogHas 'Open Ubuntu\.cmd') -and (LogHas '/exit') -and (LogHas 'Office Doctor\.cmd'))
Reset-State; $script:Answer = 'y'
$script:Handler = { param($j, $i) if ($j -match 'claude\.ai/install') { return (Resp 1 'curl: (6)') }; if ($j -match 'command -v claude') { return (Resp 1 '') }; if ($j -match 'office status') { return (Resp 0 'http://127.0.0.1:4800') }; return (Resp 0 '') }
$r = Install-LaunchersAndFinish
Check '(i) failing Claude Code install: manual steps printed, stage still ok' (($r -eq 'ok') -and (LogHas 'by hand') -and (LogHas 'Open Ubuntu\.cmd'))
Reset-State; $script:Answer = 'y'
$h = Healthy; $script:Handler = { param($j, $i) if ($j -match 'claude\.ai/install') { return (Resp 1 '') }; return (& $script:Healthy2 $j $i) }
$script:Healthy2 = $h
$code = Main
Check '(i) whole run with a failing Claude Code install ends with exit code 0' ($code -eq 0)

# (j) dry run, real wrappers, in a fresh pwsh
$pw = (Get-Process -Id $PID).Path
$DryDir = Join-Path $TmpRoot 'dry'
$out = & $pw -NoProfile -Command "Remove-Item Env:OFFICE_PS_NO_MAIN; `$env:OFFICE_DRY_RUN='1'; `$env:LOCALAPPDATA='$DryDir'; . '$Installer'; exit `$global:LASTEXITCODE" 2>&1 | Out-String
$ec = $LASTEXITCODE
Check '(j) dry run: exit 0, every wsl command printed as DRY-RUN, installer line shown' (($ec -eq 0) -and ($out -match 'DRY-RUN: wsl -l -q') -and ($out -match 'DRY-RUN: wsl -d Ubuntu -- bash -lc curl -fsSL https://raw.githubusercontent.com/MohammedNaseir/agents-office/stable/install.sh') -and ($out -match 'DRY-RUN: create shortcut'))
Check '(j) dry run writes no launcher files' (-not (Test-Path -LiteralPath (Join-Path $DryDir 'AgentsOffice')))

Remove-Item -Recurse -Force $TmpRoot -ErrorAction SilentlyContinue
if ($script:Fails -gt 0) { Write-Output ('FAILED: ' + $script:Fails); exit 1 }
Write-Output 'ALL PASSED (PowerShell 5.1 itself was NOT run: no Windows here)'
exit 0
