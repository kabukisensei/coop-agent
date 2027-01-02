#!/usr/bin/env pwsh
# Measurement only. Times coop's Windows startup. Does not change product code.
# Run on a windows-latest runner: pwsh -NoLogo -NoProfile -File scripts\bench\startup-bench.ps1
# -SmokeRegions checks instrumented parsing, home setup and synthetic samples (no timings).

$ErrorActionPreference = 'Stop'

$script:Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
# No deletion or reuse. Reject symlinks and Windows reparse points in every
# existing component before creating an isolated, runner-owned directory.
function Assert-BenchPath([string]$Path) {
  $item = [System.IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Path))
  while ($null -ne $item) {
    if ($item.LinkTarget -or ($item.Exists -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
      throw 'benchmark path contains a link or junction'
    }
    $item = $item.Parent
  }
}
$parentDir = $env:COOP_BENCH_OUT
if (-not $parentDir) { $parentDir = Join-Path ([IO.Path]::GetTempPath()) 'coop-startup-bench' }
Assert-BenchPath $parentDir
$script:Out = Join-Path $parentDir ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $script:Out | Out-Null
Assert-BenchPath $script:Out
New-Item -ItemType Directory -Force -Path (Join-Path $script:Out 'logs') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $script:Out 'stamps') | Out-Null
$script:Tools = Join-Path $script:Out 'tools'
$script:Homes = Join-Path $script:Out 'homes'
New-Item -ItemType Directory -Force -Path $script:Tools | Out-Null
New-Item -ItemType Directory -Force -Path $script:Homes | Out-Null

$script:Rows = New-Object System.Collections.Generic.List[object]
$script:Phases = New-Object System.Collections.Generic.List[object]
$script:Notes = New-Object System.Collections.Generic.List[string]
$script:RegionSamples = New-Object System.Collections.Generic.List[object]
$script:ColdCounter = 0
function Add-Note([string]$Text) {
  $script:Notes.Add($Text)
  Write-Host $Text
}

function Format-Ms($Value) {
  if ($null -eq $Value) { return '' }
  return ([double]$Value).ToString('0.0', [System.Globalization.CultureInfo]::InvariantCulture)
}

function Get-Stat($Values) {
  $nums = New-Object System.Collections.Generic.List[double]
  foreach ($v in @($Values)) {
    if ($null -ne $v) { $nums.Add([double]$v) }
  }
  if ($nums.Count -eq 0) { return @{ N = 0; Min = $null; Median = $null; Max = $null; Values = @() } }
  $sorted = @($nums | Sort-Object)
  $n = $sorted.Count
  $mid = [int][math]::Floor($n / 2)
  if (($n % 2) -eq 1) { $median = [double]$sorted[$mid] }
  else { $median = ([double]$sorted[$mid - 1] + [double]$sorted[$mid]) / 2.0 }
  return @{ N = $n; Min = [double]$sorted[0]; Median = $median; Max = [double]$sorted[$n - 1]; Values = @($sorted) }
}

function Format-Stat($Stat) {
  if (-not $Stat -or $Stat.N -eq 0) { return 'n=0' }
  return ((Format-Ms $Stat.Median) + ' ms  min ' + (Format-Ms $Stat.Min) + '  max ' + (Format-Ms $Stat.Max) + '  n=' + $Stat.N)
}

function Write-Utf8Bom([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding $true
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Write-Utf8([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Format-CmdC([string]$Command) {
  # cmd /s strips one pair of quotes around the whole command. The inner quotes stay.
  return '/d /s /c "' + $Command + '"'
}

function Join-CmdLine([string]$Exe, [string[]]$CmdArgs) {
  $parts = New-Object System.Collections.Generic.List[string]
  $parts.Add('"' + $Exe + '"')
  foreach ($a in @($CmdArgs)) {
    if ($null -eq $a) { continue }
    $text = [string]$a
    if ($text -match '[\s&|<>^"]') { $parts.Add('"' + ($text.Replace('"', '""')) + '"') }
    else { $parts.Add($text) }
  }
  return ($parts -join ' ')
}

function Get-LogSlug([string]$Text) {
  $s = $Text -replace '[^A-Za-z0-9._-]+', '-'
  return $s.Trim('-')
}

function Save-RunLog([string]$Name, [string]$Label, $Run) {
  $path = Join-Path (Join-Path $script:Out 'logs') ((Get-LogSlug $Name) + '-' + (Get-LogSlug $Label) + '.txt')
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.AppendLine('name=' + $Name)
  [void]$sb.AppendLine('label=' + $Label)
  [void]$sb.AppendLine('wall_ms=' + (Format-Ms $Run.WallMs))
  [void]$sb.AppendLine('exit=' + $Run.ExitCode)
  [void]$sb.AppendLine('timed_out=' + $Run.TimedOut)
  [void]$sb.AppendLine('first_line_ms=' + (Format-Ms $Run.FirstLineMs))
  [void]$sb.AppendLine('stamp_delta_ms=' + (Format-Ms $Run.StampDeltaMs))
  [void]$sb.AppendLine('--- stdout ---')
  [void]$sb.AppendLine([string]$Run.Stdout)
  [void]$sb.AppendLine('--- stderr ---')
  [void]$sb.AppendLine([string]$Run.Stderr)
  Write-Utf8 $path $sb.ToString()
}

function Stop-BenchTree([int]$ProcessId) {
  $taskkill = Join-Path $env:SystemRoot 'System32\taskkill.exe'
  if (Test-Path -LiteralPath $taskkill) {
    & $taskkill /PID $ProcessId /T /F *> $null
  } else {
    try { Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue } catch { }
  }
}

function Invoke-Captured {
  param(
    [Parameter(Mandatory = $true)][string]$FileName,
    [string[]]$ArgumentList,
    [string]$Arguments,
    [string]$WorkingDirectory,
    [hashtable]$EnvSet,
    [string[]]$PathPrepend,
    [switch]$HidePwsh,
    [int]$TimeoutSec = 180,
    [string]$StampFile,
    [switch]$Heartbeat
  )
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FileName
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = $true
  if (-not $EnvSet) { $EnvSet = Get-HomeEnv $script:UtilityHome -NoPrefix }
  if (-not $WorkingDirectory) { $WorkingDirectory = Join-Path $EnvSet.HOME 'work' }
  Assert-BenchPath $WorkingDirectory
  $psi.WorkingDirectory = $WorkingDirectory
  if ($Arguments) {
    $psi.Arguments = $Arguments
  } else {
    foreach ($a in @($ArgumentList)) {
      if ($null -ne $a) { [void]$psi.ArgumentList.Add([string]$a) }
    }
  }
  # Start empty: no inherited Coop/Pi/project, login, credential, npm,
  # Python, Node, Git or PowerShell overrides. Keep only OS/tool discovery.
  $psi.Environment.Clear()
  foreach ($key in @('PATH','PATHEXT','OS','SystemRoot','SystemDrive','WINDIR','ComSpec',
      'ProgramFiles','ProgramFiles(x86)','ProgramW6432','PROCESSOR_ARCHITECTURE',
      'NUMBER_OF_PROCESSORS','LANG','LC_ALL')) {
    $value = [Environment]::GetEnvironmentVariable($key)
    if ($value) { $psi.Environment[$key] = $value }
  }
  if ($HidePwsh) {
    $oldPath = [string]$psi.Environment['PATH']
    $kept = New-Object System.Collections.Generic.List[string]
    foreach ($part in ($oldPath -split ';')) {
      if (-not $part) { continue }
      $candidate = Join-Path $part 'pwsh.exe'
      if (Test-Path -LiteralPath $candidate) { continue }
      $kept.Add($part)
    }
    $psi.Environment['PATH'] = ($kept -join ';')
  }
  if ($PathPrepend -and @($PathPrepend).Count -gt 0) {
    $oldPath = [string]$psi.Environment['PATH']
    $psi.Environment['PATH'] = ((@($PathPrepend) -join ';') + ';' + $oldPath)
  }
  if ($EnvSet) {
    foreach ($k in @($EnvSet.Keys)) {
      $val = $EnvSet[$k]
      if ($null -eq $val) { [void]$psi.Environment.Remove([string]$k) }
      else { $psi.Environment[[string]$k] = [string]$val }
    }
  }

  # Read the pipes on this thread. OutputDataReceived runs a scriptblock on a
  # thread-pool thread, and pwsh then crashes with "no Runspace available".
  $outSb = New-Object System.Text.StringBuilder
  $errSb = New-Object System.Text.StringBuilder
  $outChars = New-Object char[] 4096
  $errChars = New-Object char[] 4096
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  $startUnix = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  [void]$proc.Start()
  try { $proc.StandardInput.Close() } catch { }
  $outTask = $proc.StandardOutput.ReadAsync($outChars, 0, $outChars.Length)
  $errTask = $proc.StandardError.ReadAsync($errChars, 0, $errChars.Length)
  $outEof = $false
  $errEof = $false
  $firstMs = $null
  $timedOut = $false
  $drainDeadline = $null
  while (-not ($outEof -and $errEof)) {
    if ((-not $timedOut) -and ($sw.Elapsed.TotalSeconds -ge $TimeoutSec)) {
      $timedOut = $true
      if (-not $proc.HasExited) { Stop-BenchTree $proc.Id }
      $drainDeadline = [DateTime]::UtcNow.AddSeconds(15)
    }
    if ($timedOut -and $null -ne $drainDeadline -and ([DateTime]::UtcNow -gt $drainDeadline)) { break }
    $waiters = New-Object System.Collections.Generic.List[System.Threading.Tasks.Task]
    if (-not $outEof) { $waiters.Add($outTask) }
    if (-not $errEof) { $waiters.Add($errTask) }
    if ($waiters.Count -eq 0) { break }
    $idx = [System.Threading.Tasks.Task]::WaitAny($waiters.ToArray(), 1000)
    if ($idx -lt 0) {
      if ($Heartbeat -and -not $proc.HasExited) {
        Write-Host ('  still running ' + [int]$sw.Elapsed.TotalSeconds + 's')
      }
      continue
    }
    $done = $waiters[$idx]
    $isOut = ((-not $outEof) -and [object]::ReferenceEquals($done, $outTask))
    $n = 0
    $readOk = $false
    try {
      $n = [int]$done.Result
      $readOk = $true
    } catch {
      $n = 0
    }
    if ((-not $readOk) -or $n -le 0) {
      if ($isOut) { $outEof = $true } else { $errEof = $true }
    } elseif ($isOut) {
      if ($null -eq $firstMs) { $firstMs = $sw.Elapsed.TotalMilliseconds }
      [void]$outSb.Append($outChars, 0, $n)
      $outTask = $proc.StandardOutput.ReadAsync($outChars, 0, $outChars.Length)
    } else {
      if ($null -eq $firstMs) { $firstMs = $sw.Elapsed.TotalMilliseconds }
      [void]$errSb.Append($errChars, 0, $n)
      $errTask = $proc.StandardError.ReadAsync($errChars, 0, $errChars.Length)
    }
  }
  if (-not $proc.HasExited -and -not $proc.WaitForExit(1000)) {
    $timedOut = $true
    Stop-BenchTree $proc.Id
  }
  try { [void]$proc.WaitForExit(10000) } catch { }
  $sw.Stop()
  $code = $null
  try { $code = $proc.ExitCode } catch { }
  try { $proc.Dispose() } catch { }
  $delta = $null
  if ($StampFile -and $code -eq 0 -and -not $timedOut) {
    # The shortcut may return before its stand-in. Never reuse an old stamp.
    $limit = [DateTime]::UtcNow.AddSeconds(5)
    while (-not (Test-Path -LiteralPath $StampFile -PathType Leaf)) {
      if ([DateTime]::UtcNow -ge $limit) { throw 'launcher returned without a handoff stamp' }
      Start-Sleep -Milliseconds 25
    }
    $raw = ([System.IO.File]::ReadAllText($StampFile)).Trim()
    $parsed = [int64]0
    if ([int64]::TryParse($raw, [System.Globalization.NumberStyles]::Integer, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$parsed)) {
      $delta = [double]($parsed - $startUnix)
    }
    if ($null -eq $delta -or $delta -lt 0) { throw 'invalid handoff stamp' }
  }
  return @{
    WallMs = [double]$sw.Elapsed.TotalMilliseconds
    ExitCode = $code
    TimedOut = [bool]$timedOut
    Stdout = $outSb.ToString()
    Stderr = $errSb.ToString()
    FirstLineMs = $firstMs
    StampDeltaMs = $delta
  }
}

function Get-TimingMap([string]$Text) {
  $map = @{}
  if (-not $Text) { return $map }
  foreach ($line in ($Text -split "`n")) {
    $t = $line.Trim()
    if ($t -match '^timing: (.+) (\d+) ms$') {
      $map[$Matches[1]] = [int]$Matches[2]
    }
  }
  return $map
}

function Invoke-Series {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [string]$HostName,
    [Parameter(Mandatory = $true)][scriptblock]$RunOnce,
    [int]$Warmups = 1,
    [int]$Runs = 5,
    [string]$ValueKey = 'WallMs'
  )
  Write-Host ('---- ' + $Name)
  $measured = New-Object System.Collections.Generic.List[object]
  $total = $Warmups + $Runs
  for ($i = 0; $i -lt $total; $i++) {
    $warmup = ($i -lt $Warmups)
    $label = if ($warmup) { 'warmup' } else { ('run-' + ($i - $Warmups + 1)) }
    Write-Host ('  ' + $label)
    $run = & $RunOnce
    if ($run -isnot [hashtable]) { throw "$Name $label returned no unique result" }
    Save-RunLog $Name $label $run
    $ms = $run[$ValueKey]
    if ($run.TimedOut -or $run.Error -or $run.ExitCode -isnot [int] -or $run.ExitCode -ne 0 -or
        ($ms -isnot [double] -and $ms -isnot [int] -and $ms -isnot [long]) -or $ms -lt 0 -or
        [double]::IsNaN($ms) -or [double]::IsInfinity($ms)) {
      throw "$Name $label invalid: exit=$($run.ExitCode), timeout=$($run.TimedOut), metric=$ValueKey"
    }
    if ($warmup) { continue }
    $measured.Add($run)
  }
  $stat = Get-Stat $(foreach ($m in $measured) { $m.$ValueKey })
  if ($Runs -lt 1 -or $stat.N -ne $Runs) { throw "$Name incomplete series" }
  foreach ($m in $measured) {
    if ($m.Phases) {
      foreach ($k in $m.Phases.Keys) {
        $script:Phases.Add([pscustomobject]@{ Series = $Name; Step = $k; Ms = $m.Phases[$k] })
      }
    }
    if ($m.Regions) {
      foreach ($k in $m.Regions.Keys) {
        $script:RegionSamples.Add([pscustomobject]@{ Series = $Name; Name = $k; Ms = $m.Regions[$k] })
      }
    }
  }
  $exits = @($measured | ForEach-Object { $_.ExitCode })
  $row = [pscustomobject]@{
    Name = $Name
    Host = $HostName
    Metric = $ValueKey
    Stat = $stat
    Exits = @($exits)
    Samples = $measured.ToArray()
  }
  $script:Rows.Add($row)
  Write-Host ('  => ' + (Format-Stat $stat))
  return $row
}

function New-BenchHome([string]$Name) {
  if ($Name -notmatch '^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$') { throw 'invalid benchmark home name' }
  $benchHome = Join-Path $script:Homes $Name
  Assert-BenchPath $benchHome
  New-Item -ItemType Directory -Path $benchHome -ErrorAction Stop | Out-Null
  foreach ($sub in @('AppData\Roaming', 'AppData\Local', 'work\.coop', '.coop\agent', '.azure', 'temp', 'machine')) {
    $dir = if ($sub) { Join-Path $benchHome $sub } else { $benchHome }
    Assert-BenchPath $dir
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  # A nearest synthetic contract prevents upward discovery of a real project.
  # Turn cleanup off too: legacy targets can extend beyond the working folder.
  [IO.File]::WriteAllText((Join-Path $benchHome 'work\.coop\project.yml'), "# synthetic benchmark`n")
  [IO.File]::WriteAllText((Join-Path $benchHome '.coop\config'), '{"cleanup":{"days":0}}')
  return $benchHome
}

function Get-HomeEnv([string]$HomeDir, [switch]$NoPrefix) {
  $agent = Join-Path $HomeDir '.coop\agent'
  $temp = Join-Path $HomeDir 'temp'
  $rootPath = [System.IO.Path]::GetPathRoot($HomeDir)
  $drive = $rootPath.TrimEnd('\')
  $rest = $HomeDir.Substring($rootPath.Length)
  if (-not $rest.StartsWith('\')) { $rest = '\' + $rest }
  $envMap = @{
    HOME = $HomeDir
    USERPROFILE = $HomeDir
    APPDATA = (Join-Path $HomeDir 'AppData\Roaming')
    LOCALAPPDATA = (Join-Path $HomeDir 'AppData\Local')
    HOMEDRIVE = $drive
    HOMEPATH = $rest
    TEMP = $temp
    TMP = $temp
    TMPDIR = $temp
    CI = 'true'
    COOP_DIR = $HomeDir
    COOP_AGENT_DIR = $agent
    PI_CODING_AGENT_DIR = $agent
    COOP_MACHINE_DIR = (Join-Path $HomeDir 'machine')
    COOP_PROJECT_YML = (Join-Path $HomeDir 'work\.coop\project.yml')
    COOP_NO_MODEL_LOGIN = '1'
    COOP_SKIP_AZ = '1'
    COOP_NO_DOCS_REFRESH = '1'
    AZURE_CONFIG_DIR = (Join-Path $HomeDir '.azure')
    COOP_LAUNCH_TIMINGS = '1'
    COOP_BENCH_PI_VERSION = $script:PiPin
    npm_config_userconfig = (Join-Path $HomeDir '.npmrc')
    npm_config_cache = (Join-Path $HomeDir '.npm-cache')
    GIT_CONFIG_NOSYSTEM = '1'
    GIT_CONFIG_GLOBAL = (Join-Path $HomeDir '.gitconfig')
    GIT_TERMINAL_PROMPT = '0'
  }
  if (-not $NoPrefix) { $envMap['npm_config_prefix'] = $script:FakePrefix }
  return $envMap
}

function Build-Csc([string]$Source, [string]$Output) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path -LiteralPath $csc)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
  }
  if (-not (Test-Path -LiteralPath $csc)) { throw 'csc.exe was not found' }
  & $csc /nologo /optimize+ /target:exe ('/out:' + $Output) $Source
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Output)) { throw ('csc failed for ' + $Output) }
}

function Install-FakePiPackage([string]$Prefix, [string]$Version) {
  $pkg = Join-Path $Prefix 'node_modules\@earendil-works\pi-coding-agent'
  $dist = Join-Path $pkg 'dist'
  New-Item -ItemType Directory -Force -Path $dist | Out-Null
  $json = '{"name":"@earendil-works/pi-coding-agent","version":"' + $Version + '","bin":{"pi":"dist/cli.js"}}'
  Write-Utf8 (Join-Path $pkg 'package.json') $json
  Write-Utf8 (Join-Path $dist 'cli.js') "process.stdout.write('stub-entry');`n"
}

function Install-FakeWindowRuntime([string]$HomeDir) {
  $rt = Join-Path $HomeDir '.coop\desktop\runtime'
  $electron = Join-Path $rt 'node_modules\electron'
  $dist = Join-Path $electron 'dist'
  $pdf = Join-Path $rt 'node_modules\pdfjs-dist'
  New-Item -ItemType Directory -Force -Path $dist | Out-Null
  New-Item -ItemType Directory -Force -Path $pdf | Out-Null
  Write-Utf8 (Join-Path $electron 'package.json') ('{"name":"electron","version":"' + $script:ElectronPin + '"}')
  Write-Utf8 (Join-Path $electron 'path.txt') "coop-standin.exe"
  Write-Utf8 (Join-Path $pdf 'package.json') ('{"name":"pdfjs-dist","version":"' + $script:PdfPin + '"}')
  Copy-Item -LiteralPath $script:StandInExe -Destination (Join-Path $dist 'coop-standin.exe') -Force
  Copy-Item -LiteralPath (Join-Path $script:Root 'config\desktop-lock.json') -Destination (Join-Path $rt 'package-lock.json') -Force
}

function New-InstrumentedCommon([string]$Source, [string]$Dest) {
  $text = [System.IO.File]::ReadAllText($Source)
  $tokens = $null
  $errs = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($Source, [ref]$tokens, [ref]$errs)
  if ($errs -and @($errs).Count -gt 0) { throw ('common.ps1 did not parse: ' + $errs[0].ToString()) }
  $stmts = @()
  if ($ast -and $ast.EndBlock -and $ast.EndBlock.Statements) { $stmts = @($ast.EndBlock.Statements) }
  $markers = New-Object System.Collections.Generic.List[object]
  $i = 0
  while ($i -lt $stmts.Count) {
    $s = $stmts[$i]
    $isFn = $s -is [System.Management.Automation.Language.FunctionDefinitionAst]
    if ($isFn) {
      $j = $i
      while (($j + 1) -lt $stmts.Count -and ($stmts[$j + 1] -is [System.Management.Automation.Language.FunctionDefinitionAst])) { $j++ }
      $count = $j - $i + 1
      $label = 'function definitions x' + $count + ' L' + $s.Extent.StartLineNumber + '-L' + $stmts[$j].Extent.EndLineNumber
      $markers.Add([pscustomobject]@{ Offset = [int]$stmts[$j].Extent.EndOffset; Label = $label })
      $i = $j + 1
    } else {
      $preview = ($s.Extent.Text -replace '\s+', ' ')
      if ($preview.Length -gt 70) { $preview = $preview.Substring(0, 70) }
      $preview = $preview -replace "'", ''
      $label = 'L' + $s.Extent.StartLineNumber + ' ' + $preview
      $markers.Add([pscustomobject]@{ Offset = [int]$s.Extent.EndOffset; Label = $label })
      $i++
    }
  }
  $piece = ''
  if ($stmts.Count -gt 0) {
    $piece = $text.Substring($stmts[0].Extent.StartOffset, $stmts[0].Extent.EndOffset - $stmts[0].Extent.StartOffset)
    if ($piece -ne $stmts[0].Extent.Text) { throw 'parser offsets do not match the file text' }
  }
  $preamble = @'
$ErrorActionPreference = 'Stop'
function CoopBenchMarkRegion([string]$Name) {
  $ms = $script:CoopBenchSw.Elapsed.TotalMilliseconds.ToString('0.0', [System.Globalization.CultureInfo]::InvariantCulture)
  [Console]::Out.WriteLine('BENCH_REGION|' + $ms + '|' + $Name)
  $script:CoopBenchSw.Restart()
}
$script:CoopBenchSw = [System.Diagnostics.Stopwatch]::StartNew()

'@
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append($preamble)
  $cursor = 0
  foreach ($m in $markers) {
    if ($m.Offset -lt $cursor) { throw 'region offsets went backwards' }
    [void]$sb.Append($text.Substring($cursor, $m.Offset - $cursor))
    [void]$sb.Append("`r`nCoopBenchMarkRegion '" + $m.Label + "'`r`n")
    $cursor = $m.Offset
  }
  [void]$sb.Append($text.Substring($cursor))
  [void]$sb.Append("`r`nCoopBenchMarkRegion 'after last statement'`r`nexit 0`r`n")
  Write-Utf8Bom $Dest $sb.ToString()
  return @{ Path = $Dest; Markers = $markers.Count; Statements = $stmts.Count }
}

function Get-RegionMap([string]$Text) {
  $map = @{}
  if (-not $Text) { return $map }
  foreach ($line in ($Text -split "`n")) {
    $t = $line.Trim()
    if ($t.StartsWith('BENCH_REGION|')) {
      $parts = $t.Split('|')
      if ($parts.Length -ge 3) {
        $ms = 0.0
        if ([double]::TryParse($parts[1], [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$ms)) {
          $map[$parts[2]] = $ms
        }
      }
    }
  }
  return $map
}

function New-DotCopy([string]$Dir, [string]$CommonPath) {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  Copy-Item -LiteralPath $CommonPath -Destination (Join-Path $Dir 'common.ps1') -Force
  $runner = @'
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
exit 0
'@
  Write-Utf8Bom (Join-Path $Dir 'run.ps1') $runner
}

function Get-DefenderReport {
  $report = @{ Ok = $false; Error = ''; Status = @{} }
  try {
    $status = Get-MpComputerStatus -ErrorAction Stop
    $report.Ok = $true
    foreach ($n in @(
        'RealTimeProtectionEnabled', 'IoavProtectionEnabled', 'AntivirusEnabled',
        'AntispywareEnabled', 'BehaviorMonitorEnabled', 'NISEnabled', 'AMServiceEnabled',
        'IsTamperProtected', 'OnAccessProtectionEnabled'
      )) {
      $prop = $status.PSObject.Properties[$n]
      if ($prop) { $report.Status[$n] = $prop.Value }
    }
  } catch {
    $report.Error = $_.Exception.Message
  }
  return $report
}

# Single-process controls, NOT benchmark series. No product scripts, imports,
# profile or auth. Use .NET for all markers so the probe itself needs no cmdlet.
function Invoke-HostControl([string]$Exe, [string]$Label, [ValidateSet('baseline','modules','runtime')]$Variant) {
  $map = Get-HomeEnv $script:UtilityHome -NoPrefix
  if ($Variant -eq 'modules') {
    # Construct from the tested executable, never copy the caller's module path.
    $map.PSModulePath = Join-Path (Split-Path -Parent $Exe) 'Modules'
    Assert-BenchPath $map.PSModulePath
    if (-not [IO.Directory]::Exists($map.PSModulePath)) { throw 'host module directory missing' }
  } elseif ($Variant -eq 'runtime') {
    # Machine-wide known folders only. In particular, no user or login variables.
    $map.ProgramData = [Environment]::GetFolderPath('CommonApplicationData')
    $map.CommonProgramFiles = [Environment]::GetFolderPath('CommonProgramFiles')
    $map['CommonProgramFiles(x86)'] = [Environment]::GetFolderPath('CommonProgramFilesX86')
  }
  $runner = Join-Path $script:Tools 'host-control.ps1'
  Write-Utf8Bom $runner @'
$ErrorActionPreference = 'Stop'
[Console]::Out.WriteLine('ENTRY')
$clock = [Diagnostics.Stopwatch]::StartNew()
$null = Write-Output 'control'
$write = $clock.ElapsedMilliseconds
$clock.Restart()
$path = Join-Path $PSScriptRoot '..'
$join = $clock.ElapsedMilliseconds
$clock.Restart()
$null = Resolve-Path -LiteralPath $path
$resolve = $clock.ElapsedMilliseconds
$clock.Restart()
$null = Write-Output 'control'
$repeat = $clock.ElapsedMilliseconds
[Console]::Out.WriteLine("$write,$join,$resolve,$repeat")
'@
  $run = Invoke-Captured -FileName $Exe -EnvSet $map -TimeoutSec 40 -ArgumentList @(
    '-NoLogo','-NoProfile','-File',$runner)
  if ($run.ExitCode -ne 0 -or $run.TimedOut -or $run.Stderr -or $null -eq $run.FirstLineMs -or
      $run.Stdout.Trim() -cnotmatch '^ENTRY\r?\n(\d+),(\d+),(\d+),(\d+)$') {
    throw "host diagnostic failed: $Label $Variant (exit=$($run.ExitCode), timeout=$($run.TimedOut))"
  }
  Add-Note ("Host control $Label $Variant (single run, ms): entry observed=$(Format-Ms $run.FirstLineMs), " +
    "Write-Output=$($Matches[1]), Join-Path=$($Matches[2]), Resolve-Path=$($Matches[3]), " +
    "repeat Write-Output=$($Matches[4]), wall=$(Format-Ms $run.WallMs)")
}

$script:UtilityHome = New-BenchHome 'utility'
if (@($args) -contains '-SmokeRegions') {
  . (Join-Path $PSScriptRoot 'series.test.ps1')
  $dest = Join-Path $script:Out 'smoke-common.ps1'
  $gen = New-InstrumentedCommon (Join-Path $script:Root 'lib\common.ps1') $dest
  $parseErrs = $null
  $null = [System.Management.Automation.Language.Parser]::ParseFile($dest, [ref]$null, [ref]$parseErrs)
  Write-Output ('markers=' + $gen.Markers + ' statements=' + $gen.Statements)
  if ($parseErrs -and @($parseErrs).Count -gt 0) {
    $parseErrs | ForEach-Object { Write-Output $_.ToString() }
    exit 1
  }
  # Exercise the real setup path: $HOME is read-only, even inside a function.
  $smokeHome = New-BenchHome 'smoke'
  if ($smokeHome -ne (Join-Path $script:Homes 'smoke') -or
      -not (Test-Path -LiteralPath (Join-Path $smokeHome 'work') -PathType Container)) {
    throw 'benchmark home setup failed'
  }
  # Exercise the same list conversion and median as the Windows run.
  $sample = Invoke-Series -Name smoke -RunOnce { @{ WallMs = 3; ExitCode = 0 } }
  if ($sample.Samples.Count -ne 5 -or $sample.Stat.Median -ne 3) { throw "series aggregation failed" }
  Write-Output 'smoke parse, home and series ok'
  exit 0
}

function Invoke-BenchMain {
  # Registry-based Windows startup entries are outside profile redirection.
  if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Full benchmark requires a disposable GitHub-hosted Windows runner; use -SmokeRegions locally.'
  }
  Add-Note 'Synthetic homes and project; daily cleanup, docs refresh and Azure/model sign-in disabled.'
  $manifestPath = Join-Path $script:Root 'config\release-manifest.json'
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $script:PiPin = [string]$manifest.pi.version
  $script:PiPackage = [string]$manifest.pi.package
  $script:ElectronPin = [string]$manifest.desktop.electron
  $script:PdfPin = [string]$manifest.desktop.pdfjs
  $script:PowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $script:Cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $script:Pwsh = (Get-Command pwsh -ErrorAction Stop).Source
  $script:Common = Join-Path $script:Root 'lib\common.ps1'
  $script:CoopPs1 = Join-Path $script:Root 'bin\coop.ps1'
  $script:CoopCmd = Join-Path $script:Root 'bin\coop.cmd'
  $script:DesktopPs1 = Join-Path $script:Root 'bin\coop-desktop.ps1'
  $script:FakePrefix = Join-Path $script:Tools 'npm-prefix'
  $script:StubDir = Join-Path $script:Tools 'stub'
  New-Item -ItemType Directory -Force -Path $script:StubDir | Out-Null
  New-Item -ItemType Directory -Force -Path $script:FakePrefix | Out-Null

  $info = New-Object System.Text.StringBuilder
  [void]$info.AppendLine('repo=' + $script:Root)
  try { [void]$info.AppendLine('git=' + ((& git -C $script:Root rev-parse HEAD).Trim())) } catch { }
  [void]$info.AppendLine('pi_pin=' + $script:PiPin)
  [void]$info.AppendLine('electron_pin=' + $script:ElectronPin)
  [void]$info.AppendLine('orchestrator=' + $PSVersionTable.PSVersion.ToString())
  [void]$info.AppendLine('powershell=' + $script:PowerShell)
  [void]$info.AppendLine('pwsh=' + $script:Pwsh)
  [void]$info.AppendLine('IMAGE=' + [string]$env:ImageVersion)
  [void]$info.AppendLine('RUNNER_OS=' + [string]$env:RUNNER_OS)
  foreach ($tool in @('node', 'python', 'git', 'npm', 'az')) {
    $cmd = Get-Command $tool -ErrorAction SilentlyContinue
    if ($cmd) { [void]$info.AppendLine($tool + '=' + $cmd.Source) } else { [void]$info.AppendLine($tool + '=missing') }
  }
  Write-Utf8 (Join-Path $script:Out 'machine.txt') $info.ToString()
  Write-Host $info.ToString()

  $hosts = @(
    @{ Name = 'Windows PowerShell 5.1'; Exe = $script:PowerShell },
    @{ Name = 'pwsh 7'; Exe = $script:Pwsh }
  )

  Write-Host '==== case 1: bare host'
  foreach ($h in $hosts) {
    if (-not $h.Exe) { Add-Note ('case 1 skipped, missing ' + $h.Name); continue }
    Invoke-Series -Name ('1 bare host ' + $h.Name) -HostName $h.Name -RunOnce {
      Invoke-Captured -FileName $h.Exe -ArgumentList @('-NoLogo', '-NoProfile', '-Command', 'exit') -TimeoutSec 60
    }
  }

  Write-Host '==== native and in-host spawns'
  foreach ($pair in @(
      @{ Name = 'git'; Args = @('--version') },
      @{ Name = 'node'; Args = @('--version') },
      @{ Name = 'python'; Args = @('--version') }
    )) {
    $exe = ''
    try { $exe = (Get-Command $pair.Name -ErrorAction Stop).Source } catch { }
    if (-not $exe) { throw ('missing ' + $pair.Name) }
    $toolExe = $exe
    $toolArgs = @($pair.Args)
    Invoke-Series -Name ('spawn CreateProcess ' + $pair.Name) -HostName 'native' -RunOnce {
      Invoke-Captured -FileName $toolExe -ArgumentList $toolArgs -TimeoutSec 60
    }
  }
  foreach ($h in $hosts) {
    if (-not $h.Exe) { continue }
    foreach ($command in @('git --version', 'node --version', 'python --version')) {
      $hostExe = $h.Exe
      $cmdText = $command
      Invoke-Series -Name ('spawn in host ' + $command) -HostName $h.Name -RunOnce {
        Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-Command', $cmdText) -TimeoutSec 60
      }
    }
  }

  Write-Host '==== case 2: common.ps1 parse, compile, dot-source, regions'
  $parseRunner = Join-Path $script:Tools 'parse-common.ps1'
  $parseBody = @'
$ErrorActionPreference = 'Stop'
$tokens = $null
$errs = $null
$path = $args[0]
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errs)
$sw.Stop()
$parseMs = $sw.Elapsed.TotalMilliseconds.ToString('0.0', [System.Globalization.CultureInfo]::InvariantCulture)
$sw2 = [System.Diagnostics.Stopwatch]::StartNew()
$null = $ast.GetScriptBlock()
$sw2.Stop()
$compileMs = $sw2.Elapsed.TotalMilliseconds.ToString('0.0', [System.Globalization.CultureInfo]::InvariantCulture)
Write-Output ('PARSE_MS=' + $parseMs)
Write-Output ('COMPILE_MS=' + $compileMs)
if ($errs -and @($errs).Count -gt 0) { Write-Output ('PARSE_ERRORS=' + @($errs).Count); exit 1 }
exit 0
'@
  Write-Utf8Bom $parseRunner $parseBody
  $dotRunner = Join-Path $script:Tools 'dot-common.ps1'
  $dotBody = @'
$ErrorActionPreference = 'Stop'
. $args[0]
exit 0
'@
  Write-Utf8Bom $dotRunner $dotBody
  foreach ($h in $hosts) {
    if (-not $h.Exe) { continue }
    $hostExe = $h.Exe
    Invoke-Series -Name ('2 ParseFile+GetScriptBlock ' + $h.Name) -HostName $h.Name -RunOnce {
      $run = Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $parseRunner, $script:Common) -TimeoutSec 120
      $run.ParseMs = $null
      $run.CompileMs = $null
      foreach ($line in ($run.Stdout -split "`n")) {
        $t = $line.Trim()
        if ($t.StartsWith('PARSE_MS=')) { $run.ParseMs = [double]::Parse($t.Substring(9), [System.Globalization.CultureInfo]::InvariantCulture) }
        if ($t.StartsWith('COMPILE_MS=')) { $run.CompileMs = [double]::Parse($t.Substring(11), [System.Globalization.CultureInfo]::InvariantCulture) }
      }
      if ($null -eq $run.ParseMs -or $null -eq $run.CompileMs) { throw 'parse metrics missing' }
      return $run
    }
    Invoke-Series -Name ('2 dot-source common.ps1 ' + $h.Name) -HostName $h.Name -RunOnce {
      Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $dotRunner, $script:Common) -TimeoutSec 180
    }
  }

  # A disposable copy, never a write or deletion in the repository.
  $instrumented = Join-Path $script:Tools 'startup-bench-instrumented.ps1'
  try {
    $gen = New-InstrumentedCommon $script:Common $instrumented
    Add-Note ('instrumented common.ps1 markers=' + $gen.Markers + ' top-level statements=' + $gen.Statements)
  } catch {
    throw 'region split failed'
  }
  $script:RegionSamples = New-Object System.Collections.Generic.List[object]
  if ($instrumented) {
    foreach ($h in $hosts) {
      if (-not $h.Exe) { continue }
      $hostExe = $h.Exe
      $seriesName = '2 regions ' + $h.Name
      Invoke-Series -Name $seriesName -HostName $h.Name -RunOnce {
        $run = Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $instrumented) -TimeoutSec 180
        $run.Regions = Get-RegionMap $run.Stdout
        if (-not $run.Regions.Count) { throw 'region measurements missing' }
        return $run
      }
    }
  }

  Write-Host '==== case 3: Defender / AMSI'
  $defender = Get-DefenderReport
  $defPath = Join-Path $script:Out 'defender.json'
  Write-Utf8 $defPath (($defender | ConvertTo-Json -Depth 5))
  if ($defender.Ok) {
    Add-Note ('Defender RealTimeProtectionEnabled=' + $defender.Status['RealTimeProtectionEnabled'] + ' IoavProtectionEnabled=' + $defender.Status['IoavProtectionEnabled'] + ' AntivirusEnabled=' + $defender.Status['AntivirusEnabled'] + ' BehaviorMonitorEnabled=' + $defender.Status['BehaviorMonitorEnabled'] + ' AMServiceEnabled=' + $defender.Status['AMServiceEnabled'])
  } else {
    Add-Note ('Get-MpComputerStatus failed: ' + $defender.Error)
  }
  $scannedRoot = Join-Path $script:Out 'amsi-scanned'
  foreach ($h in $hosts) {
    if (-not $h.Exe) { continue }
    $dir = Join-Path $scannedRoot ($h.Name -replace '[^A-Za-z0-9]+', '-')
    New-DotCopy $dir $script:Common
    $hostExe = $h.Exe
    $runner = Join-Path $dir 'run.ps1'
    Invoke-Series -Name ('3 common.ps1 copy, no exclusion ' + $h.Name) -HostName $h.Name -RunOnce {
      Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $runner) -TimeoutSec 180
    }
  }

  Write-Host '==== case 4 and 5 tools: stub pi and fake window runtime'
  Build-Csc (Join-Path $script:Root 'scripts\bench\PiStub.cs') (Join-Path $script:StubDir 'pi.exe')
  $script:StandInExe = Join-Path $script:Tools 'coop-standin.exe'
  Build-Csc (Join-Path $script:Root 'scripts\bench\StandIn.cs') $script:StandInExe
  Install-FakePiPackage $script:FakePrefix $script:PiPin

  function Invoke-CoopLaunch {
    param(
      [string]$FileName,
      [string[]]$ArgumentList,
      [string]$Arguments,
      [string]$HomeDir,
      [string]$StampName,
      [switch]$HidePwsh,
      [string]$StampEnv,
      [int]$TimeoutSec = 180
    )
    $stamp = Join-Path (Join-Path $script:Out 'stamps') ($StampName + [guid]::NewGuid().ToString('N') + '.txt')
    $envMap = Get-HomeEnv $HomeDir
    $envMap[$StampEnv] = $stamp
    if ($Arguments) {
      $run = Invoke-Captured -FileName $FileName -Arguments $Arguments -WorkingDirectory (Join-Path $HomeDir 'work') -EnvSet $envMap -PathPrepend @($script:StubDir) -HidePwsh:$HidePwsh -TimeoutSec $TimeoutSec -StampFile $stamp
    } else {
      $run = Invoke-Captured -FileName $FileName -ArgumentList $ArgumentList -WorkingDirectory (Join-Path $HomeDir 'work') -EnvSet $envMap -PathPrepend @($script:StubDir) -HidePwsh:$HidePwsh -TimeoutSec $TimeoutSec -StampFile $stamp
    }
    $run.Phases = Get-TimingMap $run.Stderr
    return $run
  }

  Write-Host '==== case 4: terminal launch to the pi stub'
  $coldN = 0
  foreach ($spec in @(
      @{ Name = '4 coop.cmd cold'; Host = 'cmd then Windows PowerShell 5.1'; Kind = 'cmd'; Cold = $true },
      @{ Name = '4 coop.cmd warm'; Host = 'cmd then Windows PowerShell 5.1'; Kind = 'cmd'; Cold = $false },
      @{ Name = '4 powershell -File coop.ps1 cold'; Host = 'Windows PowerShell 5.1'; Kind = 'ps'; Cold = $true },
      @{ Name = '4 powershell -File coop.ps1 warm'; Host = 'Windows PowerShell 5.1'; Kind = 'ps'; Cold = $false },
      @{ Name = '4 pwsh -File coop.ps1 cold'; Host = 'pwsh 7'; Kind = 'pwsh'; Cold = $true },
      @{ Name = '4 pwsh -File coop.ps1 warm'; Host = 'pwsh 7'; Kind = 'pwsh'; Cold = $false }
    )) {
    if ($spec.Kind -eq 'pwsh' -and -not $script:Pwsh) { Add-Note ($spec.Name + ' skipped, pwsh missing'); continue }
    $fixedHome = $null
    if (-not $spec.Cold) { $fixedHome = New-BenchHome (Get-LogSlug $spec.Name) }
    $specName = $spec.Name
    $kind = $spec.Kind
    $isCold = $spec.Cold
    Invoke-Series -Name $specName -HostName $spec.Host -RunOnce {
      $homeDir = $fixedHome
      if ($isCold) {
        $script:ColdCounter = $script:ColdCounter + 1
        $homeDir = New-BenchHome ((Get-LogSlug $specName) + '-' + $script:ColdCounter)
      }
      $file = $script:PowerShell
      $argList = @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script:CoopPs1)
      $cmdArguments = ''
      if ($kind -eq 'pwsh') { $file = $script:Pwsh }
      if ($kind -eq 'cmd') {
        $file = $script:Cmd
        $cmdArguments = Format-CmdC ('call "' + $script:CoopCmd + '"')
      }
      Invoke-CoopLaunch -FileName $file -ArgumentList $argList -Arguments $cmdArguments -HomeDir $homeDir -StampName (Get-LogSlug $specName) -StampEnv 'COOP_BENCH_PI_STAMP'
    }
  }

  Write-Host '==== case 4b: warm terminal without npm_config_prefix (pays npm prefix -g)'
  foreach ($h in $hosts) {
    if (-not $h.Exe) { continue }
    $homeDir = New-BenchHome ('noprefix-' + (Get-LogSlug $h.Name))
    $hostExe = $h.Exe
    Invoke-Series -Name ('4b no npm_config_prefix ' + $h.Name) -HostName $h.Name -RunOnce {
      $stamp = Join-Path (Join-Path $script:Out 'stamps') ('noprefix-' + [guid]::NewGuid().ToString('N') + '.txt')
      $envMap = Get-HomeEnv $homeDir -NoPrefix
      $envMap['COOP_BENCH_PI_STAMP'] = $stamp
      $run = Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script:CoopPs1) -WorkingDirectory (Join-Path $homeDir 'work') -EnvSet $envMap -PathPrepend @($script:StubDir) -TimeoutSec 180 -StampFile $stamp
      $run.Phases = Get-TimingMap $run.Stderr
      return $run
    }
  }

  Write-Host '==== case 5: shortcut desktop launcher and stand-in'
  $probeHome = New-BenchHome 'desktop-probe'
  Install-FakeWindowRuntime $probeHome
  $probeRunner = Join-Path $script:Tools 'probe-runtime.ps1'
  Write-Utf8Bom $probeRunner @'
$ErrorActionPreference = 'Stop'
. $args[0]
Write-Output ('STATE=' + (Get-CoopDesktopRuntimeState))
Write-Output ('EXE=' + (Get-CoopDesktopElectronExe))
exit 0
'@
  $probeExe = $script:Pwsh
  if (-not $probeExe) { $probeExe = $script:PowerShell }
  $probe = Invoke-Captured -FileName $probeExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $probeRunner, $script:Common) -EnvSet (Get-HomeEnv $probeHome) -TimeoutSec 120
  Save-RunLog '5 runtime probe' 'once' $probe
  $stateLine = ''
  foreach ($line in ($probe.Stdout -split "`n")) { if ($line.Trim().StartsWith('STATE=')) { $stateLine = $line.Trim() } }
  Add-Note ('desktop runtime probe ' + $stateLine + ' (stand-in)')
  $runtimeReady = $stateLine.EndsWith('STATE=current')
  if ($probe.ExitCode -ne 0 -or $probe.TimedOut -or -not $runtimeReady) {
    throw 'desktop runtime probe failed; refusing to download Electron'
  } else {
    $desktopSpecs = @(
      @{ Name = '5 shortcut nested pwsh cold'; Host = 'Windows PowerShell 5.1'; Exe = $script:PowerShell; Hide = $false; Cold = $true; Direct = $false },
      @{ Name = '5 shortcut nested pwsh warm'; Host = 'Windows PowerShell 5.1'; Exe = $script:PowerShell; Hide = $false; Cold = $false; Direct = $false },
      @{ Name = '5 shortcut pwsh hidden warm'; Host = 'Windows PowerShell 5.1'; Exe = $script:PowerShell; Hide = $true; Cold = $false; Direct = $false },
      @{ Name = '5 pwsh launches shortcut script, pwsh visible warm'; Host = 'pwsh 7'; Exe = $script:Pwsh; Hide = $false; Cold = $false; Direct = $false },
      @{ Name = '5 pwsh launches shortcut script, pwsh hidden warm'; Host = 'pwsh 7'; Exe = $script:Pwsh; Hide = $true; Cold = $false; Direct = $false },
      @{ Name = '5 direct powershell -File coop.ps1 desktop warm'; Host = 'Windows PowerShell 5.1'; Exe = $script:PowerShell; Hide = $false; Cold = $false; Direct = $true },
      @{ Name = '5 direct pwsh -File coop.ps1 desktop warm'; Host = 'pwsh 7'; Exe = $script:Pwsh; Hide = $false; Cold = $false; Direct = $true }
    )
    foreach ($spec in $desktopSpecs) {
      if (-not $spec.Exe) { Add-Note ($spec.Name + ' skipped, host missing'); continue }
      $fixedHome = $null
      if (-not $spec.Cold) {
        $fixedHome = New-BenchHome (Get-LogSlug $spec.Name)
        Install-FakeWindowRuntime $fixedHome
      }
      $specName = $spec.Name
      $exe = $spec.Exe
      $hide = [bool]$spec.Hide
      $isCold = [bool]$spec.Cold
      $direct = [bool]$spec.Direct
      Invoke-Series -Name $specName -HostName $spec.Host -RunOnce {
        $homeDir = $fixedHome
        if ($isCold) {
          $script:ColdCounter = $script:ColdCounter + 1
          $homeDir = New-BenchHome ((Get-LogSlug $specName) + '-' + $script:ColdCounter)
          Install-FakeWindowRuntime $homeDir
        }
        $target = $script:DesktopPs1
        if ($direct) { $target = $script:CoopPs1 }
        Invoke-CoopLaunch -FileName $exe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $target, 'desktop') -HomeDir $homeDir -StampName (Get-LogSlug $specName) -StampEnv 'COOP_BENCH_STANDIN_STAMP' -HidePwsh:$hide
      }
    }
  }

  Write-Host '==== case 6: standalone Pi RPC, not Coop or authenticated readiness'
  $pkgSpec = $script:PiPackage + '@' + $script:PiPin
  $realPrefix = Join-Path $script:Tools 'pi-real'
  $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
  $install = Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call "' + $npm + '" install -g --prefix "' + $realPrefix + '" --no-audit --no-fund ' + $pkgSpec)) -TimeoutSec 600 -Heartbeat
  if ($install.TimedOut -or $install.ExitCode -ne 0) { throw 'pinned Pi installation failed' }
  $pkg = Join-Path $realPrefix ('node_modules\' + $script:PiPackage)
  $nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
  $probePath = Join-Path $PSScriptRoot 'pi-rpc.mjs'
  $rpcRow = Invoke-Series -Name '6 standalone offline Pi RPC get_state' -HostName 'node' -ValueKey 'ReadyMs' -RunOnce {
    $run = Invoke-Captured -FileName $nodeExe -ArgumentList @($probePath, $pkg, $script:PiPin, $script:Homes) -TimeoutSec 90
    if ($run.ExitCode -eq 0 -and -not $run.TimedOut) {
      $result = $run.Stdout | ConvertFrom-Json -ErrorAction Stop
      if ($result.auth -notin @('unavailable', 'not tested')) { throw 'missing auth classification' }
      $run.ReadyMs = $result.readyMs
      $run.Auth = $result.auth
    }
    return $run
  }
  Add-Note ('Standalone Pi ' + $script:PiPin + ' RPC only (fresh home, no extensions or MCP); model auth: ' + (($rpcRow.Samples.Auth | Sort-Object -Unique) -join ', '))
  Add-Note 'Authenticated Coop, model response and interactive UI readiness NOT measured. Launcher cases use stand-ins.'

  # Last, so these probes cannot prime the regular series. Each changes only
  # one group relative to the same isolated utility home used for parse-only.
  Add-Note 'No-Coop controls: baseline = isolated; modules = add host PSModulePath; runtime = add ProgramData and both CommonProgramFiles paths. Entry is first output observed by parent; cmdlet durations are measured inside child.'
  foreach ($h in $hosts) {
    foreach ($variant in @('baseline','modules','runtime')) {
      Invoke-HostControl $h.Exe $h.Name $variant
    }
  }
}

function Write-Summary {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.AppendLine('# Windows startup bench')
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('Each measured row is 5 runs after 1 warmup. Times are wall-clock milliseconds of the child process except standalone RPC (spawn to matched get_state response) or when a row says the number was printed from inside the process (PARSE_MS, COMPILE_MS, BENCH_REGION).')
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('| Series | Host | median | min | max | n | exits |')
  [void]$sb.AppendLine('| --- | --- | ---: | ---: | ---: | ---: | --- |')
  foreach ($row in $script:Rows) {
    $st = $row.Stat
    $ex = (@($row.Exits) | ForEach-Object { [string]$_ }) -join ','
    [void]$sb.AppendLine('| ' + $row.Name + ' | ' + $row.Host + ' | ' + (Format-Ms $st.Median) + ' | ' + (Format-Ms $st.Min) + ' | ' + (Format-Ms $st.Max) + ' | ' + $st.N + ' | ' + $ex + ' |')
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## In-process parse and compile')
  [void]$sb.AppendLine('')
  foreach ($row in $script:Rows) {
    if ($row.Name -notlike '2 ParseFile*') { continue }
    $parseStat = Get-Stat $(foreach ($m in @($row.Samples)) { $m.ParseMs })
    $compileStat = Get-Stat $(foreach ($m in @($row.Samples)) { $m.CompileMs })
    [void]$sb.AppendLine('- ' + $row.Name + ' PARSE_MS ' + (Format-Stat $parseStat))
    [void]$sb.AppendLine('- ' + $row.Name + ' COMPILE_MS ' + (Format-Stat $compileStat))
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Stamp deltas (stub pi or stand-in start, minus parent start)')
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('| Series | stamp median | stamp min | stamp max | tail median |')
  [void]$sb.AppendLine('| --- | ---: | ---: | ---: | ---: |')
  foreach ($row in $script:Rows) {
    $has = $false
    foreach ($m in @($row.Samples)) { if ($null -ne $m.StampDeltaMs) { $has = $true } }
    if (-not $has) { continue }
    $stamp = Get-Stat $(foreach ($m in @($row.Samples)) { $m.StampDeltaMs })
    if ($stamp.N -ne $row.Stat.N) { continue }
    $tails = @()
    foreach ($m in @($row.Samples)) {
      if ($null -ne $m.StampDeltaMs -and $null -ne $m.WallMs) { $tails += ([double]$m.WallMs - [double]$m.StampDeltaMs) }
    }
    $tail = Get-Stat $tails
    if ($tail.Min -lt 0) { $tail.Median = $null }
    [void]$sb.AppendLine('| ' + $row.Name + ' | ' + (Format-Ms $stamp.Median) + ' | ' + (Format-Ms $stamp.Min) + ' | ' + (Format-Ms $stamp.Max) + ' | ' + (Format-Ms $tail.Median) + ' |')
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## COOP_LAUNCH_TIMINGS phases')
  [void]$sb.AppendLine('')
  $phaseGroups = @($script:Phases | Group-Object Series, Step)
  foreach ($g in $phaseGroups) {
    if ($g.Count -ne 5) { continue }
    $stat = Get-Stat $(foreach ($item in @($g.Group)) { $item.Ms })
    [void]$sb.AppendLine('- ' + $g.Name + ' ' + (Format-Stat $stat))
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Slowest instrumented top-level regions')
  [void]$sb.AppendLine('')
  $regionGroups = @($script:RegionSamples | Group-Object Series, Name)
  $regionRows = New-Object System.Collections.Generic.List[object]
  foreach ($g in $regionGroups) {
    if ($g.Count -ne 5) { continue }
    $stat = Get-Stat $(foreach ($item in @($g.Group)) { $item.Ms })
    $regionRows.Add([pscustomobject]@{ Name = $g.Name; Median = $stat.Median; Stat = $stat })
  }
  $shown = 0
  foreach ($r in ($regionRows | Sort-Object Median -Descending)) {
    if ($shown -ge 30 -and $r.Median -lt 5) { continue }
    [void]$sb.AppendLine('- ' + $r.Name + ' ' + (Format-Stat $r.Stat))
    $shown = $shown + 1
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Notes')
  [void]$sb.AppendLine('')
  foreach ($n in $script:Notes) { [void]$sb.AppendLine('- ' + $n) }
  if ($script:failed) { [void]$sb.AppendLine('- FAILED: incomplete benchmark; only complete series shown.') }
  $text = $sb.ToString()
  Write-Utf8 (Join-Path $script:Out 'summary.md') $text
  Write-Host ''
  Write-Host $text
  $dump = @{
    Rows = @($script:Rows | ForEach-Object {
        @{
          Name = $_.Name
          Host = $_.Host
          Metric = $_.Metric
          N = $_.Stat.N
          Min = $_.Stat.Min
          Median = $_.Stat.Median
          Max = $_.Stat.Max
          Values = @($_.Stat.Values)
          Exits = @($_.Exits)
        }
      })
    Notes = @($script:Notes)
    Failed = $script:failed
  }
  Write-Utf8 (Join-Path $script:Out 'summary.json') ($dump | ConvertTo-Json -Depth 6)
}

$failed = $false
try {
  Invoke-BenchMain
} catch {
  $failed = $true
  Add-Note ('BENCH ABORTED at line ' + $_.InvocationInfo.ScriptLineNumber + ': ' + $_.Exception.Message)
} finally {
  Write-Summary
}
if ($failed) { exit 1 }
exit 0
