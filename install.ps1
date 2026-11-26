# Agents Office - Windows installer.
# Run in PowerShell (Windows PowerShell 5.1 or PowerShell 7):
#   irm https://raw.githubusercontent.com/MohammedNaseir/agents-office/stable/install.ps1 | iex
# It takes you from nothing to a running office, in five stages. Every stage can be run again:
# when it stops and asks you to do something, do it, then type the same command again.
# Environment (all optional): OFFICE_VERSION, OFFICE_REPO, OFFICE_ANSWERS (a Windows path to an
#   answers file: unattended), OFFICE_REINSTALL=1, OFFICE_DRY_RUN=1 (print commands, run nothing).
# Pure ASCII on purpose: Windows PowerShell 5.1 misreads UTF-8 without a BOM when it is piped.
# Everything is inside functions and Main runs last, so a half-downloaded script does nothing.
# This script never exits the shell (that would close the window and hide the messages when it is
# piped to iex); it sets $global:LASTEXITCODE instead.

$script:RawBase = 'https://raw.githubusercontent.com/MohammedNaseir/agents-office/stable'
$script:RunCommand = 'irm ' + $script:RawBase + '/install.ps1 | iex'
$script:Distro = 'Ubuntu'
$script:Port = 4800
$script:Log = New-Object System.Collections.ArrayList

function Say {
    param([string]$Text = '')
    [void]$script:Log.Add($Text)
    Write-Host $Text
}

function Test-DryRun {
    return ($env:OFFICE_DRY_RUN -eq '1')
}

function Get-OfficeSetting {
    param([string]$Name)
    $item = Get-Item -Path ('Env:' + $Name) -ErrorAction SilentlyContinue
    if ($null -eq $item) { return '' }
    return [string]$item.Value
}

# ---------------------------------------------------------------- wrappers (tests replace these)

function Get-WindowsBuild {
    if (Test-DryRun) { Say 'DRY-RUN: read the Windows build number'; return 22631 }
    $isWin = $true
    if ($PSVersionTable.PSObject.Properties.Name -contains 'Platform') {
        if ($PSVersionTable.Platform -ne 'Win32NT') { $isWin = $false }
    }
    if (-not $isWin) { return -1 }
    try {
        return [int](Get-CimInstance -ClassName Win32_OperatingSystem).BuildNumber
    } catch {
        return [int][Environment]::OSVersion.Version.Build
    }
}

function Test-Admin {
    if (Test-DryRun) { Say 'DRY-RUN: check for administrator rights'; return $true }
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-WslExe {
    if (Test-DryRun) { Say 'DRY-RUN: look for wsl.exe'; return $true }
    return ($null -ne (Get-Command -Name 'wsl.exe' -ErrorAction SilentlyContinue))
}

function ConvertTo-ArgString {
    param([string[]]$Items)
    $parts = @()
    foreach ($a in $Items) {
        if ($a -match '[\s"]') { $parts += ('"' + ($a -replace '"', '\"') + '"') } else { $parts += $a }
    }
    return ($parts -join ' ')
}

# Runs wsl.exe. Default: captures the output. -Interactive: the console is attached, so the
# questions of the program appear in this window and the user can answer (nothing is captured).
# Returns an object with ExitCode and Output (wsl.exe writes UTF-16: NUL characters are removed).
function Invoke-Wsl {
    param(
        [string[]]$WslArgs,
        [switch]$Interactive
    )
    if (Test-DryRun) {
        Say ('DRY-RUN: wsl ' + ($WslArgs -join ' '))
        $joined = ($WslArgs -join ' ')
        $out = 'ok'
        $code = 0
        if ($joined -match '^-l -q') { $out = 'Ubuntu' }
        if ($joined -match 'test -x') { $code = 1; $out = '' }
        if ($joined -match 'office status') { $out = '' }
        if ($joined -match 'command -v') { $code = 1; $out = '' }
        if ($joined -match 'id -u') { $out = '1000' }
        return (New-Object PSObject -Property @{ ExitCode = $code; Output = $out })
    }
    $ErrorActionPreference = 'Continue'
    if ($Interactive) {
        $p = Start-Process -FilePath 'wsl.exe' -ArgumentList (ConvertTo-ArgString $WslArgs) -Wait -NoNewWindow -PassThru
        $null = $p.Handle
        return (New-Object PSObject -Property @{ ExitCode = [int]$p.ExitCode; Output = '' })
    }
    $text = & wsl.exe @WslArgs 2>&1 | Out-String
    $code = $LASTEXITCODE
    $text = $text -replace "`0", ''
    return (New-Object PSObject -Property @{ ExitCode = [int]$code; Output = $text })
}

function New-Shortcut {
    param([string]$Path, [string]$Target, [string]$WorkingDirectory, [string]$Description)
    if (Test-DryRun) { Say ('DRY-RUN: create shortcut ' + $Path + ' -> ' + $Target); return }
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($Path)
    $lnk.TargetPath = $Target
    $lnk.WorkingDirectory = $WorkingDirectory
    $lnk.Description = $Description
    $lnk.Save()
}

function Open-Url {
    param([string]$Url)
    if (Test-DryRun) { Say ('DRY-RUN: open ' + $Url); return }
    Start-Process $Url
}

function Get-DesktopPath {
    if (Test-DryRun) { return 'DRY-RUN-DESKTOP' }
    return [Environment]::GetFolderPath('Desktop')
}

function Read-Answer {
    param([string]$Prompt)
    if (Test-DryRun) { Say ('DRY-RUN: ask "' + $Prompt + '" (answering n)'); return 'n' }
    return (Read-Host $Prompt)
}

# ---------------------------------------------------------------- helpers

function Get-DistroName {
    param([string]$Raw)
    # wsl.exe writes UTF-16: NULs (and a byte order mark) must go before matching.
    $clean = $Raw -replace "`0", ''
    $clean = $clean -replace [string][char]0xFEFF, ''
    $names = @()
    foreach ($line in ($clean -split "[`r`n]+")) {
        $n = $line.Trim()
        if ($n.Length -gt 0) { $names += $n }
    }
    foreach ($n in $names) { if ($n -ceq 'Ubuntu') { return $n } }
    foreach ($n in $names) { if ($n -like 'Ubuntu*') { return $n } }
    return ''
}

function Test-SafeValue {
    param([string]$Value, [string]$Pattern)
    return ($Value -match $Pattern)
}

function Invoke-InUbuntu {
    param([string]$Command, [switch]$Interactive)
    # Commands built here contain no double quotes and no dollar signs, so they reach bash unchanged
    # whether wsl.exe hands them to a shell or runs them directly.
    return (Invoke-Wsl -WslArgs @('-d', $script:Distro, '--', 'bash', '-lc', $Command) -Interactive:$Interactive)
}

function Stop-Normal {
    param([string[]]$Lines)
    Say ''
    foreach ($l in $Lines) { Say $l }
    Say ''
    Say 'This is a normal stop, not an error. After you did it, type the same command again:'
    Say ('    ' + $script:RunCommand)
    return 'stop'
}

# ---------------------------------------------------------------- stage 1

function Test-Windows {
    Say '[1/5] Checking Windows...'
    $build = Get-WindowsBuild
    if ($build -eq -1) {
        Say ('This script is for Windows. On Linux or macOS use:  curl -fsSL ' + $script:RawBase + '/install.sh | bash')
        return 'error'
    }
    if ($build -lt 19041) {
        Say ('Your Windows is too old for WSL 2 (build ' + $build + '; it needs Windows 10 version 2004, build 19041, or newer, or Windows 11).')
        Say 'Update Windows from Settings > Windows Update, then run this command again:'
        Say ('    ' + $script:RunCommand)
        return 'stop'
    }
    if (-not (Test-WslExe)) {
        Say 'wsl.exe was not found on this computer.'
        Say 'Open PowerShell as administrator, type  wsl --install -d Ubuntu , restart Windows if it asks, then run this command again:'
        Say ('    ' + $script:RunCommand)
        return 'stop'
    }
    Say ('Windows build ' + $build + ' and wsl.exe: OK.')
    return 'ok'
}

# ---------------------------------------------------------------- stage 2

function Install-UbuntuDistro {
    Say '[2/5] Looking for Ubuntu...'
    $r = Invoke-Wsl -WslArgs @('-l', '-q')
    $name = ''
    if ($r.ExitCode -eq 0) { $name = Get-DistroName -Raw $r.Output }
    if ($name.Length -gt 0) {
        $script:Distro = $name
        Say ('Ubuntu found: ' + $name + '.')
        return 'ok'
    }
    Say 'Ubuntu is not installed yet (WSL alone is not enough: the office lives inside Ubuntu).'
    if (-not (Test-Admin)) {
        Say 'Installing it needs PowerShell opened as administrator:'
        Say '  1. Close this window.'
        Say '  2. Click Start, type  PowerShell , right-click "Windows PowerShell", choose "Run as administrator", answer Yes.'
        Say '  3. In that window type the same command again:'
        Say ('         ' + $script:RunCommand)
        return 'stop'
    }
    Say 'Installing Ubuntu (this downloads a few hundred MB and can take several minutes)...'
    $i = Invoke-Wsl -WslArgs @('--install', '-d', 'Ubuntu') -Interactive
    if ($i.ExitCode -ne 0) {
        Say ('The command  wsl --install -d Ubuntu  ended with code ' + $i.ExitCode + '. Read the message above.')
    }
    return (Stop-Normal @(
        'What happens next, in this order:',
        '  1. Windows may ask you to RESTART the computer. Do it.',
        '  2. After that (or right away if no restart was asked) a window named Ubuntu opens once and asks for a NEW username and a NEW password.',
        '     They are for Ubuntu only, not your Windows account. Choose any short username (lowercase letters).',
        '     When you type the password NOTHING appears on the screen: that is normal, just type it and press Enter (twice).',
        '     If no Ubuntu window opens, open it yourself: Start menu > Ubuntu.',
        '  3. When you see a line like  name@PC:~$  close the Ubuntu window.'))
}

# ---------------------------------------------------------------- stage 3

function Test-UbuntuReady {
    Say '[3/5] Checking that Ubuntu starts...'
    $r = Invoke-Wsl -WslArgs @('-d', $script:Distro, '--', 'echo', 'ok')
    if (($r.ExitCode -ne 0) -or ($r.Output -notmatch 'ok')) {
        return (Stop-Normal @(
            'Ubuntu did not answer. It probably has not been set up yet.',
            'Do this: Start menu > Ubuntu. Wait until it asks for a username and password, create them',
            '(the password shows nothing while you type: normal), and when you see  name@PC:~$  close that window.'))
    }
    $u = Invoke-Wsl -WslArgs @('-d', $script:Distro, '--', 'id', '-u')
    if ($u.Output.Trim() -eq '0') {
        Say 'Note: Ubuntu runs as root (no normal user was created). That works, so I continue.'
    }
    Say 'Ubuntu answers: OK.'
    return 'ok'
}

# ---------------------------------------------------------------- stage 4

function Get-InstallerCommand {
    # The one line that runs the Linux installer inside Ubuntu. Values are checked, then single-quoted.
    $envs = @()
    $v = Get-OfficeSetting 'OFFICE_VERSION'
    if ($v.Length -gt 0) {
        if (-not (Test-SafeValue $v '^[A-Za-z0-9._+-]+$')) { return $null }
        $envs += ('OFFICE_VERSION=' + "'" + $v + "'")
    }
    $repo = Get-OfficeSetting 'OFFICE_REPO'
    if ($repo.Length -gt 0) {
        if (-not (Test-SafeValue $repo '^[A-Za-z0-9._:/@~+-]+$')) { return $null }
        $envs += ('OFFICE_REPO=' + "'" + $repo + "'")
    }
    $ans = Get-OfficeSetting 'OFFICE_ANSWERS'
    if ($ans.Length -gt 0) {
        if ($ans.Contains("'")) { return $null }
        $w = Invoke-InUbuntu ("wslpath -a '" + $ans + "'")
        $linuxPath = $w.Output.Trim()
        if (($w.ExitCode -ne 0) -or ($linuxPath.Length -eq 0)) { return $null }
        if ($linuxPath.Contains("'")) { return $null }
        $envs += ('OFFICE_ANSWERS=' + "'" + $linuxPath + "'")
    }
    $prefix = ''
    if ($envs.Count -gt 0) { $prefix = ($envs -join ' ') + ' ' }
    return ('curl -fsSL ' + $script:RawBase + '/install.sh | ' + $prefix + 'bash')
}

function Install-OfficeInUbuntu {
    Say '[4/5] Installing the office inside Ubuntu...'
    $reinstall = (Get-OfficeSetting 'OFFICE_REINSTALL') -eq '1'
    $have = Invoke-InUbuntu 'test -x ~/office/bin/office'
    if (($have.ExitCode -eq 0) -and (-not $reinstall)) {
        Say 'The office is already installed in Ubuntu: skipping this stage. (To install again: set OFFICE_REINSTALL=1.)'
        return 'ok'
    }
    $c = Invoke-InUbuntu 'command -v curl'
    if ($c.ExitCode -ne 0) {
        Say 'curl is missing inside Ubuntu; I install it first.'
        $uid = Invoke-Wsl -WslArgs @('-d', $script:Distro, '--', 'id', '-u')
        if ($uid.Output.Trim() -eq '0') {
            $apt = 'apt-get update && apt-get install -y curl ca-certificates'
        } else {
            Say 'Ubuntu will now ask for YOUR UBUNTU PASSWORD (the one you created for Ubuntu, not the Windows one).'
            Say 'Nothing appears while you type it: normal. Type it and press Enter.'
            $apt = 'sudo apt-get update && sudo apt-get install -y curl ca-certificates'
        }
        $a = Invoke-InUbuntu $apt -Interactive
        if ($a.ExitCode -ne 0) {
            Say 'Installing curl failed. Open Ubuntu (Start menu), type  sudo apt-get install -y curl  and then run this command again:'
            Say ('    ' + $script:RunCommand)
            return 'error'
        }
    }
    $cmd = Get-InstallerCommand
    if ($null -eq $cmd) {
        Say 'OFFICE_VERSION, OFFICE_REPO or OFFICE_ANSWERS has a value I cannot pass safely (or the answers file path could not be converted). Check it and run again.'
        return 'error'
    }
    Say 'Now the office installer asks its questions in this same window (in English). Answer them as they appear.'
    $r = Invoke-InUbuntu $cmd -Interactive
    if ($r.ExitCode -ne 0) {
        Say ('The office installer ended with code ' + $r.ExitCode + '. Read its message above, fix what it says, then run this command again:')
        Say ('    ' + $script:RunCommand)
        return 'error'
    }
    Say 'The office is installed.'
    return 'ok'
}

# ---------------------------------------------------------------- stage 5

function Get-OfficePort {
    $s = Invoke-InUbuntu 'office status'
    $m = [regex]::Match($s.Output, '(?:localhost|127\.0\.0\.1):(\d{2,5})')
    if ($m.Success) { return [int]$m.Groups[1].Value }
    return 4800
}

function Get-LauncherFiles {
    param([string]$Distro, [int]$Port)
    $d = $Distro
    $files = [ordered]@{}
    $files['Start Office.cmd'] = @(
        '@echo off',
        'title Agents Office - KEEP THIS WINDOW OPEN',
        'echo Starting the office...',
        ('wsl -d ' + $d + ' -- bash -lc "office start"'),
        'if errorlevel 1 goto failed',
        ('start "" "http://localhost:' + $Port + '"'),
        'echo.',
        'echo ============================================================',
        'echo   The office is RUNNING while this window stays open.',
        'echo   Minimise this window; do not close it.',
        'echo   If you close it, Windows stops Ubuntu and the office pauses.',
        'echo   Nothing is lost: start it again with the Agents Office shortcut.',
        ('echo   The office page: http://localhost:' + $Port),
        'echo ============================================================',
        'echo.',
        ('wsl -d ' + $d + ' -- bash -lc "echo Office is running. Keep this window open.; exec sleep infinity"'),
        'echo.',
        'echo The window was closed or Ubuntu stopped: the office is paused.',
        'pause',
        'exit /b 0',
        ':failed',
        'echo.',
        'echo The office did not start. Double-click "Office Doctor.cmd" to see why,',
        'echo or run the installer command again.',
        'pause',
        'exit /b 1')
    $files['Stop Office.cmd'] = @(
        '@echo off',
        'title Agents Office - stop',
        ('wsl -d ' + $d + ' -- bash -lc "office stop"'),
        'echo.',
        'echo The office is stopped. You can close the Start Office window.',
        'pause')
    $files['Office Doctor.cmd'] = @(
        '@echo off',
        'title Agents Office - doctor',
        ('wsl -d ' + $d + ' -- bash -lc "office doctor"'),
        'echo.',
        'pause')
    $files['Update Office.cmd'] = @(
        '@echo off',
        'title Agents Office - update',
        ('wsl -d ' + $d + ' -- bash -lc "office update"'),
        'echo.',
        'pause')
    $files['Open Ubuntu.cmd'] = @(
        '@echo off',
        'title Ubuntu',
        'echo This is Ubuntu (the Linux inside Windows). Type  exit  to come back.',
        ('wsl -d ' + $d))
    return $files
}

function Install-Shortcuts {
    param([string]$Dir, [string]$Desktop)
    $files = Get-LauncherFiles -Distro $script:Distro -Port $script:Port
    if (Test-DryRun) {
        foreach ($k in $files.Keys) { Say ('DRY-RUN: write ' + (Join-Path $Dir $k)) }
    } else {
        if (-not (Test-Path -LiteralPath $Dir)) { New-Item -ItemType Directory -Path $Dir -Force | Out-Null }
        foreach ($k in $files.Keys) {
            $text = ($files[$k] -join "`r`n") + "`r`n"
            [System.IO.File]::WriteAllText((Join-Path $Dir $k), $text, [System.Text.Encoding]::ASCII)
        }
    }
    New-Shortcut -Path (Join-Path $Desktop 'Agents Office.lnk') -Target (Join-Path $Dir 'Start Office.cmd') -WorkingDirectory $Dir -Description 'Start the Agents Office and open it in the browser'
    New-Shortcut -Path (Join-Path $Desktop 'Agents Office - Stop.lnk') -Target (Join-Path $Dir 'Stop Office.cmd') -WorkingDirectory $Dir -Description 'Stop the Agents Office'
}

function Install-ClaudeCode {
    $have = Invoke-InUbuntu 'command -v claude'
    if ($have.ExitCode -eq 0) {
        Say 'Claude Code is already installed inside Ubuntu.'
        return
    }
    Say ''
    Say 'The office is ready, but its agents answer only after an ENGINE is installed INSIDE Ubuntu.'
    Say 'The Claude app for Windows (Claude Desktop) is a different thing and is not enough.'
    $a = Read-Answer 'Install Claude Code inside Ubuntu now? (y/n)'
    if (($null -eq $a) -or ($a.Trim().ToLower() -notmatch '^y')) {
        Say 'Skipped. Later: open Ubuntu.cmd, then run  curl -fsSL https://claude.ai/install.sh | bash'
        return
    }
    $r = Invoke-InUbuntu 'curl -fsSL https://claude.ai/install.sh | bash' -Interactive
    if ($r.ExitCode -ne 0) {
        Say ('The Claude Code installer failed (code ' + $r.ExitCode + '). It is not needed to finish; do it by hand:')
        Say '  1. Double-click "Open Ubuntu.cmd" (in the AgentsOffice folder).'
        Say '  2. Type:  curl -fsSL https://claude.ai/install.sh | bash'
        Say '  3. Then continue with the steps below. If it keeps failing, see the official Claude Code install page.'
    } else {
        Say 'Claude Code installed.'
    }
    Say 'Now sign in (once):'
    Say '  1. Double-click "Open Ubuntu.cmd".'
    Say '  2. Type  claude  and press Enter. Sign in with the same account as your Claude app (a paid plan is needed).'
    Say '  3. When it works, type  /exit  and press Enter.'
    Say '  4. Double-click "Office Doctor.cmd": the Claude Code line must show a check mark.'
}

function Install-LaunchersAndFinish {
    Say '[5/5] Creating the shortcuts...'
    $script:Port = Get-OfficePort
    $base = Get-OfficeSetting 'LOCALAPPDATA'
    if ($base.Length -eq 0) { $base = [System.IO.Path]::GetTempPath() }
    $dir = Join-Path $base 'AgentsOffice'
    Install-Shortcuts -Dir $dir -Desktop (Get-DesktopPath)
    Say ('Files are in ' + $dir + ' ; on the desktop: "Agents Office" (start) and "Agents Office - Stop".')
    Say ''
    Say 'IMPORTANT: how the shortcut works'
    Say ('  - Double-click "Agents Office": it starts the office and opens http://localhost:' + $script:Port + ' in your browser.')
    Say '  - A black window stays open. That is on purpose: the office runs while it stays open.'
    Say '    Minimise it, do not close it. If you close it, Windows stops Ubuntu and the office pauses'
    Say '    (nothing is lost; start it again with the shortcut).'
    Say '  - The computer must be on and awake for the office to work.'
    Install-ClaudeCode
    Say ''
    Say 'Done. Other engine instead of Claude (a ChatGPT plan): see docs/howto-engines.md ( office engine codex ).'
    return 'ok'
}

# ---------------------------------------------------------------- main

function Main {
    Set-StrictMode -Version 2
    Say 'Agents Office - Windows installer'
    if (Test-DryRun) { Say 'DRY RUN: commands are printed, nothing is run.' }
    $stages = @('Test-Windows', 'Install-UbuntuDistro', 'Test-UbuntuReady', 'Install-OfficeInUbuntu', 'Install-LaunchersAndFinish')
    foreach ($s in $stages) {
        $res = & $s
        if ($res -eq 'stop') { return 0 }
        if ($res -eq 'error') { Say 'Stopped because of an error (see above).'; return 1 }
    }
    return 0
}

if ($env:OFFICE_PS_NO_MAIN -ne '1') {
    $officeExit = Main
    $global:LASTEXITCODE = $officeExit
    $asFile = $false
    $pcp = Get-Variable -Name PSCommandPath -ErrorAction SilentlyContinue
    if (($null -ne $pcp) -and ($null -ne $pcp.Value) -and ([string]$pcp.Value).Length -gt 0) { $asFile = $true }
    if ($asFile) { exit $officeExit }
}
