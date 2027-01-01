#!/usr/bin/env pwsh
# Measurement only. Times coop's Windows startup. Does not change product code.
# Run on a windows-latest runner: pwsh -NoLogo -NoProfile -File scripts\bench\startup-bench.ps1
# -SmokeRegions checks instrumented parsing, home setup and synthetic samples (no timings).

$ErrorActionPreference = 'Stop'

$script:Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if ($env:COOP_BENCH_OUT) { $script:Out = $env:COOP_BENCH_OUT } else { $script:Out = Join-Path ([System.IO.Path]::GetTempPath()) 'coop-startup-bench' }
New-Item -ItemType Directory -Force -Path $script:Out | Out-Null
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
$script:Exclusion = ''
$script:WaitersKilled = 0
$script:ColdCounter = 0
$script:SecretNames = @(
  'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'AZURE_OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'MISTRAL_API_KEY',
  'COHERE_API_KEY', 'XAI_API_KEY'
)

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

function Stop-DocsWaiters {
  try {
    $procs = @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" -ErrorAction Stop)
  } catch { return }
  foreach ($p in $procs) {
    $cl = [string]$p.CommandLine
    if ($cl -and $cl.Contains('docs-refresh.ps1') -and $cl.Contains('-WaiterFrom')) {
      try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch { }
      $script:WaitersKilled = $script:WaitersKilled + 1
    }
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
    [switch]$ClearModulePath,
    [int]$TimeoutSec = 180,
    [string]$StampFile,
    [switch]$Heartbeat
  )
  if ($StampFile) { Remove-Item -LiteralPath $StampFile -Force -ErrorAction SilentlyContinue }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FileName
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.RedirectStandardInput = $true
  if ($WorkingDirectory) { $psi.WorkingDirectory = $WorkingDirectory }
  if ($Arguments) {
    $psi.Arguments = $Arguments
  } else {
    foreach ($a in @($ArgumentList)) {
      if ($null -ne $a) { [void]$psi.ArgumentList.Add([string]$a) }
    }
  }
  $null = $psi.Environment.Count
  if ($ClearModulePath) { [void]$psi.Environment.Remove('PSModulePath') }
  if ($HidePwsh) {
    $oldPath = [string]$psi.Environment['Path']
    $kept = New-Object System.Collections.Generic.List[string]
    foreach ($part in ($oldPath -split ';')) {
      if (-not $part) { continue }
      $candidate = Join-Path $part 'pwsh.exe'
      if (Test-Path -LiteralPath $candidate) { continue }
      $kept.Add($part)
    }
    $psi.Environment['Path'] = ($kept -join ';')
  }
  if ($PathPrepend -and @($PathPrepend).Count -gt 0) {
    $oldPath = [string]$psi.Environment['Path']
    $psi.Environment['Path'] = ((@($PathPrepend) -join ';') + ';' + $oldPath)
  }
  if ($EnvSet) {
    foreach ($k in @($EnvSet.Keys)) {
      $val = $EnvSet[$k]
      if ($null -eq $val) { [void]$psi.Environment.Remove([string]$k) }
      else { $psi.Environment[[string]$k] = [string]$val }
    }
  }
  foreach ($secret in $script:SecretNames) { [void]$psi.Environment.Remove($secret) }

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
    if ((-not $timedOut) -and ($sw.Elapsed.TotalSeconds -ge $TimeoutSec) -and (-not $proc.HasExited)) {
      $timedOut = $true
      Stop-BenchTree $proc.Id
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
  if (-not $proc.HasExited) {
    $timedOut = $true
    Stop-BenchTree $proc.Id
  }
  try { [void]$proc.WaitForExit(10000) } catch { }
  $sw.Stop()
  $code = $null
  try { $code = $proc.ExitCode } catch { }
  try { $proc.Dispose() } catch { }
  $delta = $null
  if ($StampFile -and (Test-Path -LiteralPath $StampFile)) {
    $raw = ([System.IO.File]::ReadAllText($StampFile)).Trim()
    $parsed = [int64]0
    if ([int64]::TryParse($raw, [System.Globalization.NumberStyles]::Integer, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$parsed)) {
      $delta = [double]($parsed - $startUnix)
    }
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
  $aborted = $false
  $total = $Warmups + $Runs
  for ($i = 0; $i -lt $total; $i++) {
    $warmup = ($i -lt $Warmups)
    $label = if ($warmup) { 'warmup' } else { ('run-' + ($i - $Warmups + 1)) }
    Write-Host ('  ' + $label)
    $run = $null
    try { $run = & $RunOnce } catch {
      $run = @{ WallMs = $null; ExitCode = $null; TimedOut = $false; Stdout = ''; Stderr = $_.Exception.Message; FirstLineMs = $null; StampDeltaMs = $null; Error = $_.Exception.Message }
      Write-Host ('  ERROR ' + $_.Exception.Message)
    }
    Save-RunLog $Name $label $run
    if ($run.TimedOut -and $warmup) {
      Add-Note ($Name + ': warmup timed out; remaining runs skipped')
      $aborted = $true
      break
    }
    if (-not $warmup) { $measured.Add($run) }
    if ($run.Phases) {
      foreach ($k in @($run.Phases.Keys)) {
        $script:Phases.Add([pscustomobject]@{ Series = $Name; Step = [string]$k; Ms = [double]$run.Phases[$k] })
      }
    }
  }
  $stat = Get-Stat $(foreach ($m in $measured) { $m.$ValueKey })
  $exits = @($measured | ForEach-Object { $_.ExitCode })
  $row = [pscustomobject]@{
    Name = $Name
    Host = $HostName
    Stat = $stat
    Exits = @($exits)
    Aborted = $aborted
    Samples = $measured.ToArray()
  }
  $script:Rows.Add($row)
  Write-Host ('  => ' + (Format-Stat $stat))
  return $row
}

function New-BenchHome([string]$Name) {
  $benchHome = Join-Path $script:Homes $Name
  foreach ($sub in @('', 'AppData\Roaming', 'AppData\Local', 'work', '.coop')) {
    $dir = if ($sub) { Join-Path $benchHome $sub } else { $benchHome }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  return $benchHome
}

function Get-HomeEnv([string]$HomeDir) {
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
    COOP_LAUNCH_TIMINGS = '1'
    COOP_BENCH_PI_VERSION = $script:PiPin
    npm_config_prefix = $script:FakePrefix
    GIT_TERMINAL_PROMPT = '0'
  }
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
$ErrorActionPreference = 'Continue'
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
$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'common.ps1')
exit 0
'@
  Write-Utf8Bom (Join-Path $Dir 'run.ps1') $runner
}

function Get-DefenderReport {
  $report = @{ Ok = $false; Error = ''; Status = @{}; ExclusionSet = $false; ExclusionError = '' }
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

if (@($args) -contains '-SmokeRegions') {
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
  $manifestPath = Join-Path $script:Root 'config\release-manifest.json'
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  $script:PiPin = [string]$manifest.pi.version
  $script:PiPackage = [string]$manifest.pi.package
  $script:ElectronPin = [string]$manifest.desktop.electron
  $script:PdfPin = [string]$manifest.desktop.pdfjs
  $script:PowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $script:Cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $script:Pwsh = ''
  try { $script:Pwsh = (Get-Command pwsh -ErrorAction Stop).Source } catch { }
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
      Invoke-Captured -FileName $h.Exe -ArgumentList @('-NoLogo', '-NoProfile', '-Command', 'exit') -ClearModulePath -TimeoutSec 60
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
    if (-not $exe) { Add-Note ('spawn skipped, missing ' + $pair.Name); continue }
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
        Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-Command', $cmdText) -ClearModulePath -TimeoutSec 60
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
$ErrorActionPreference = 'Continue'
. $args[0]
exit 0
'@
  Write-Utf8Bom $dotRunner $dotBody
  foreach ($h in $hosts) {
    if (-not $h.Exe) { continue }
    $hostExe = $h.Exe
    Invoke-Series -Name ('2 ParseFile+GetScriptBlock ' + $h.Name) -HostName $h.Name -RunOnce {
      $run = Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $parseRunner, $script:Common) -ClearModulePath -TimeoutSec 120
      $run.ParseMs = $null
      $run.CompileMs = $null
      foreach ($line in ($run.Stdout -split "`n")) {
        $t = $line.Trim()
        if ($t.StartsWith('PARSE_MS=')) { $run.ParseMs = [double]::Parse($t.Substring(9), [System.Globalization.CultureInfo]::InvariantCulture) }
        if ($t.StartsWith('COMPILE_MS=')) { $run.CompileMs = [double]::Parse($t.Substring(11), [System.Globalization.CultureInfo]::InvariantCulture) }
      }
      return $run
    }
    Invoke-Series -Name ('2 dot-source common.ps1 ' + $h.Name) -HostName $h.Name -RunOnce {
      Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $dotRunner, $script:Common) -ClearModulePath -TimeoutSec 180
    }
  }

  $instrumented = Join-Path $script:Root 'lib\startup-bench-instrumented.ps1'
  try {
    $gen = New-InstrumentedCommon $script:Common $instrumented
    Add-Note ('instrumented common.ps1 markers=' + $gen.Markers + ' top-level statements=' + $gen.Statements)
  } catch {
    Add-Note ('region split was not generated: ' + $_.Exception.Message)
    $instrumented = ''
  }
  $script:RegionSamples = New-Object System.Collections.Generic.List[object]
  if ($instrumented) {
    foreach ($h in $hosts) {
      if (-not $h.Exe) { continue }
      $hostExe = $h.Exe
      $seriesName = '2 regions ' + $h.Name
      Invoke-Series -Name $seriesName -HostName $h.Name -RunOnce {
        $run = Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $instrumented) -ClearModulePath -TimeoutSec 180
        $map = Get-RegionMap $run.Stdout
        foreach ($k in @($map.Keys)) {
          $script:RegionSamples.Add([pscustomobject]@{ Series = $seriesName; Name = [string]$k; Ms = [double]$map[$k] })
        }
        return $run
      }
    }
    Remove-Item -LiteralPath $instrumented -Force -ErrorAction SilentlyContinue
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
      Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $runner) -ClearModulePath -TimeoutSec 180
    }
  }
  $excludedRoot = Join-Path $script:Out 'amsi-excluded'
  New-Item -ItemType Directory -Force -Path $excludedRoot | Out-Null
  $exclusionOk = $false
  $exclusionError = ''
  try {
    Add-MpPreference -ExclusionPath $excludedRoot -ErrorAction Stop
    $script:Exclusion = $excludedRoot
    $exclusionOk = $true
    Add-Note ('Defender exclusion added for ' + $excludedRoot)
  } catch {
    $exclusionError = $_.Exception.Message
    Add-Note ('Add-MpPreference -ExclusionPath was not allowed: ' + $exclusionError)
  }
  if ($exclusionOk) {
    foreach ($h in $hosts) {
      if (-not $h.Exe) { continue }
      $dir = Join-Path $excludedRoot ($h.Name -replace '[^A-Za-z0-9]+', '-')
      New-DotCopy $dir $script:Common
      $hostExe = $h.Exe
      $runner = Join-Path $dir 'run.ps1'
      Invoke-Series -Name ('3 common.ps1 copy, exclusion ' + $h.Name) -HostName $h.Name -RunOnce {
        Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $runner) -ClearModulePath -TimeoutSec 180
      }
    }
    Clear-DefenderExclusion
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
    $stamp = Join-Path (Join-Path $script:Out 'stamps') ($StampName + '.txt')
    $envMap = Get-HomeEnv $HomeDir
    $envMap[$StampEnv] = $stamp
    if ($Arguments) {
      $run = Invoke-Captured -FileName $FileName -Arguments $Arguments -WorkingDirectory (Join-Path $HomeDir 'work') -EnvSet $envMap -PathPrepend @($script:StubDir) -HidePwsh:$HidePwsh -ClearModulePath -TimeoutSec $TimeoutSec -StampFile $stamp
    } else {
      $run = Invoke-Captured -FileName $FileName -ArgumentList $ArgumentList -WorkingDirectory (Join-Path $HomeDir 'work') -EnvSet $envMap -PathPrepend @($script:StubDir) -HidePwsh:$HidePwsh -ClearModulePath -TimeoutSec $TimeoutSec -StampFile $stamp
    }
    $run.Phases = Get-TimingMap $run.Stderr
    Stop-DocsWaiters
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
      $stamp = Join-Path (Join-Path $script:Out 'stamps') ('noprefix-' + (Get-LogSlug $h.Name) + '.txt')
      $envMap = Get-HomeEnv $homeDir
      $envMap.Remove('npm_config_prefix')
      $envMap['COOP_BENCH_PI_STAMP'] = $stamp
      $run = Invoke-Captured -FileName $hostExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script:CoopPs1) -WorkingDirectory (Join-Path $homeDir 'work') -EnvSet $envMap -PathPrepend @($script:StubDir) -ClearModulePath -TimeoutSec 180 -StampFile $stamp
      $run.Phases = Get-TimingMap $run.Stderr
      Stop-DocsWaiters
      return $run
    }
  }

  Write-Host '==== case 5: shortcut desktop launcher and stand-in'
  $probeHome = New-BenchHome 'desktop-probe'
  Install-FakeWindowRuntime $probeHome
  $probeRunner = Join-Path $script:Tools 'probe-runtime.ps1'
  Write-Utf8Bom $probeRunner @'
$ErrorActionPreference = 'Continue'
. $args[0]
Write-Output ('STATE=' + (Get-CoopDesktopRuntimeState))
Write-Output ('EXE=' + (Get-CoopDesktopElectronExe))
exit 0
'@
  $probeExe = $script:Pwsh
  if (-not $probeExe) { $probeExe = $script:PowerShell }
  $probe = Invoke-Captured -FileName $probeExe -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $probeRunner, $script:Common) -EnvSet (Get-HomeEnv $probeHome) -ClearModulePath -TimeoutSec 120
  Save-RunLog '5 runtime probe' 'once' $probe
  $stateLine = ''
  foreach ($line in ($probe.Stdout -split "`n")) { if ($line.Trim().StartsWith('STATE=')) { $stateLine = $line.Trim() } }
  Add-Note ('desktop runtime probe ' + $stateLine + ' ; see logs for EXE')
  $runtimeReady = $stateLine.EndsWith('STATE=current')
  if (-not $runtimeReady) {
    Add-Note 'desktop timings skipped: the planted runtime was not current, so coop desktop would download Electron'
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

  Write-Host '==== case 6: real Pi'
  $realPrefix = Join-Path $script:Tools 'pi-real'
  New-Item -ItemType Directory -Force -Path $realPrefix | Out-Null
  $npm = ''
  try { $npm = (Get-Command npm.cmd -ErrorAction Stop).Source } catch { }
  if (-not $npm) {
    try {
      $npmAny = (Get-Command npm -ErrorAction Stop).Source
      $npmCmd = Join-Path (Split-Path -Parent $npmAny) 'npm.cmd'
      if (Test-Path -LiteralPath $npmCmd) { $npm = $npmCmd } else { $npm = $npmAny }
    } catch { }
  }
  if (-not $npm) {
    Add-Note 'case 6 skipped: npm is not on PATH'
  } else {
    $pkgSpec = $script:PiPackage + '@' + $script:PiPin
    Add-Note ('npm install -g --prefix <bench> ' + $pkgSpec)
    $install = Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call "' + $npm + '" install -g --prefix "' + $realPrefix + '" --no-audit --no-fund ' + $pkgSpec)) -TimeoutSec 600 -Heartbeat
    Save-RunLog '6 npm install pi' 'once' $install
    Add-Note ('npm install exit=' + $install.ExitCode + ' wall_ms=' + (Format-Ms $install.WallMs) + ' timed_out=' + $install.TimedOut)
    $piCmd = Join-Path $realPrefix 'pi.cmd'
    if (-not (Test-Path -LiteralPath $piCmd)) {
      Add-Note ('pi.cmd was not created at ' + $piCmd)
    } else {
      $shimHead = ''
      try { $shimHead = ([System.IO.File]::ReadAllText($piCmd)).Substring(0, [Math]::Min(500, ([System.IO.File]::ReadAllText($piCmd)).Length)) } catch { }
      Write-Utf8 (Join-Path $script:Out 'pi-cmd-head.txt') $shimHead
      $syncHome = New-BenchHome 'pi-sync'
      $syncEnv = Get-HomeEnv $syncHome
      $syncEnv['npm_config_prefix'] = $realPrefix
      $syncEnv['COOP_ASSUME_YES'] = '1'
      $syncEnv['COOP_SKIP_AZ'] = '1'
      $syncEnv['COOP_NO_DOCS_REFRESH'] = '1'
      $syncEnv['COOP_SKIP_UPDATE_CHECK'] = '1'
      Add-Note 'coop sync (non-interactive, COOP_ASSUME_YES=1, COOP_SKIP_AZ=1) into the bench home'
      $sync = Invoke-Captured -FileName $script:Pwsh -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script:CoopPs1, 'sync') -WorkingDirectory (Join-Path $syncHome 'work') -EnvSet $syncEnv -PathPrepend @($realPrefix) -ClearModulePath -TimeoutSec 1200 -Heartbeat
      Save-RunLog '6 coop sync' 'once' $sync
      Add-Note ('coop sync exit=' + $sync.ExitCode + ' wall_ms=' + (Format-Ms $sync.WallMs) + ' timed_out=' + $sync.TimedOut)
      $help = Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call "' + $piCmd + '" --help')) -EnvSet $syncEnv -PathPrepend @($realPrefix) -TimeoutSec 120
      Save-RunLog '6 pi --help' 'once' $help
      $helpText = [string]$help.Stdout + "`n" + [string]$help.Stderr
      $usePrint = ($helpText -match '(?m)--print\b' -or $helpText -match '(?m)\s-p[,\s]')
      $printArgs = @()
      if ($usePrint) { $printArgs = @('-p', 'Reply with the single word ok.') }
      Add-Note ('pi --help exit=' + $help.ExitCode + ' print_mode=' + $usePrint)
      $specRun = Invoke-Captured -FileName $script:Pwsh -ArgumentList @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script:CoopPs1, 'launch-spec', '--json') -WorkingDirectory (Join-Path $syncHome 'work') -EnvSet $syncEnv -PathPrepend @($realPrefix) -ClearModulePath -TimeoutSec 180
      Save-RunLog '6 launch-spec' 'once' $specRun
      $piArgs = @()
      $piEnv = @{}
      $specOk = $false
      try {
        $jsonLine = ''
        foreach ($line in ($specRun.Stdout -split "`n")) {
          $t = $line.Trim()
          if ($t.StartsWith('{') -and $t.Contains('"args"')) { $jsonLine = $t }
        }
        if ($jsonLine) {
          $specObj = $jsonLine | ConvertFrom-Json
          $piArgs = @($specObj.args)
          if ($specObj.env) {
            foreach ($prop in $specObj.env.PSObject.Properties) { $piEnv[$prop.Name] = [string]$prop.Value }
          }
          $specOk = $true
        }
      } catch {
        Add-Note ('launch-spec JSON was not usable: ' + $_.Exception.Message)
      }
      if (-not $specOk) {
        Add-Note 'launch-spec JSON missing; pi startup uses the repo -e folders directly'
        foreach ($rel in @(
            'extensions\coop-powerline', 'extensions\coop-tools', 'extensions\coop-guardrails',
            'extensions\coop-profile', 'extensions\coop-codemode', 'extensions\coop-router'
          )) {
          $full = Join-Path $script:Root $rel
          if (Test-Path -LiteralPath $full) { $piArgs += @('-e', $full) }
        }
        $guard = Join-Path $script:Root 'docs\guardrails.md'
        if (Test-Path -LiteralPath $guard) { $piArgs = @('--append-system-prompt', $guard) + $piArgs }
      }
      foreach ($k in @($syncEnv.Keys)) { if (-not $piEnv.ContainsKey($k)) { $piEnv[$k] = [string]$syncEnv[$k] } }
      $piEnv['PI_SKIP_VERSION_CHECK'] = '1'
      if (-not $piEnv.ContainsKey('PI_RADIUS_GATEWAY')) { $piEnv['PI_RADIUS_GATEWAY'] = 'https://radius.coop.invalid' }
      $agentDir = Join-Path $syncHome '.coop\agent'
      if (-not $piEnv.ContainsKey('PI_CODING_AGENT_DIR')) { $piEnv['PI_CODING_AGENT_DIR'] = $agentDir }

      Invoke-Series -Name '6 pi.cmd --version' -HostName 'cmd shim' -RunOnce {
        Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call ' + (Join-CmdLine $piCmd @('--version')))) -EnvSet $piEnv -PathPrepend @($realPrefix) -TimeoutSec 120
      }

      $measuredWhat = if ($usePrint) { 'pi.cmd plus coop args plus -p (print mode, no API keys)' } else { 'pi.cmd plus coop args, no print flag found in --help' }
      Add-Note ('case 6 startup measured: ' + $measuredWhat)
      $cacheDirs = New-Object System.Collections.Generic.List[string]
      $discoverArgs = @($piArgs) + @($printArgs)
      $discover = Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call ' + (Join-CmdLine $piCmd $discoverArgs))) -WorkingDirectory (Join-Path $syncHome 'work') -EnvSet $piEnv -PathPrepend @($realPrefix) -TimeoutSec 180
      Save-RunLog '6 pi discover' 'cold-first' $discover
      Add-Note ('pi discovery exit=' + $discover.ExitCode + ' wall_ms=' + (Format-Ms $discover.WallMs) + ' first_line_ms=' + (Format-Ms $discover.FirstLineMs))
      $firstOut = ''
      foreach ($line in (($discover.Stdout + "`n" + $discover.Stderr) -split "`n")) {
        if ($line.Trim()) { $firstOut = $line.Trim(); break }
      }
      if ($firstOut.Length -gt 180) { $firstOut = $firstOut.Substring(0, 180) }
      Add-Note ('pi discovery first line: ' + $firstOut)
      if ($discover.TimedOut) {
        Add-Note 'pi discovery timed out; repeated startup runs skipped'
      } else {
      if (Test-Path -LiteralPath $agentDir) {
        Get-ChildItem -LiteralPath $agentDir -Recurse -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object {
          $leaf = $_.Name.ToLowerInvariant()
          if ($leaf.Contains('cache') -or $leaf.Contains('esbuild') -or $leaf.Contains('bundle')) {
            $cacheDirs.Add($_.FullName)
          }
        }
      }
      Add-Note ('cache directories under the agent dir: ' + $cacheDirs.Count)
      Write-Utf8 (Join-Path $script:Out 'pi-cache-dirs.txt') (($cacheDirs -join "`r`n"))

      function Clear-PiCaches {
        foreach ($dir in @($cacheDirs)) {
          if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
        }
      }

      if ($cacheDirs.Count -gt 0) {
        Invoke-Series -Name '6 pi startup cold (cache cleared)' -HostName 'cmd shim' -RunOnce {
          Clear-PiCaches
          $run = Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call ' + (Join-CmdLine $piCmd $discoverArgs))) -WorkingDirectory (Join-Path $syncHome 'work') -EnvSet $piEnv -PathPrepend @($realPrefix) -TimeoutSec 180
          return $run
        }
      } else {
        Add-Note 'no cache directory name matched; the discovery run above is the cold sample, and the following runs are the cached ones'
      }
      Invoke-Series -Name '6 pi startup cached' -HostName 'cmd shim' -RunOnce {
        Invoke-Captured -FileName $script:Cmd -Arguments (Format-CmdC ('call ' + (Join-CmdLine $piCmd $discoverArgs))) -WorkingDirectory (Join-Path $syncHome 'work') -EnvSet $piEnv -PathPrepend @($realPrefix) -TimeoutSec 180
      }
      }
    }
  }
}

function Clear-DefenderExclusion {
  if (-not $script:Exclusion) { return }
  try { Remove-MpPreference -ExclusionPath $script:Exclusion -ErrorAction Stop } catch { }
  $script:Exclusion = ''
}

function Write-Summary {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.AppendLine('# Windows startup bench')
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('Each measured row is 5 runs after 1 warmup. Times are wall-clock milliseconds of the child process unless a row says the number was printed from inside the process (PARSE_MS, COMPILE_MS, BENCH_REGION).')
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
    $tails = @()
    foreach ($m in @($row.Samples)) {
      if ($null -ne $m.StampDeltaMs -and $null -ne $m.WallMs) { $tails += ([double]$m.WallMs - [double]$m.StampDeltaMs) }
    }
    $tail = Get-Stat $tails
    [void]$sb.AppendLine('| ' + $row.Name + ' | ' + (Format-Ms $stamp.Median) + ' | ' + (Format-Ms $stamp.Min) + ' | ' + (Format-Ms $stamp.Max) + ' | ' + (Format-Ms $tail.Median) + ' |')
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## COOP_LAUNCH_TIMINGS phases')
  [void]$sb.AppendLine('')
  $phaseGroups = @($script:Phases | Group-Object Series, Step)
  foreach ($g in $phaseGroups) {
    $stat = Get-Stat $(foreach ($item in @($g.Group)) { $item.Ms })
    [void]$sb.AppendLine('- ' + $g.Name + ' ' + (Format-Stat $stat))
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Slowest instrumented top-level regions')
  [void]$sb.AppendLine('')
  $regionGroups = @($script:RegionSamples | Group-Object Series, Name)
  $regionRows = New-Object System.Collections.Generic.List[object]
  foreach ($g in $regionGroups) {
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
  [void]$sb.AppendLine('- docs-refresh waiters stopped after launches: ' + $script:WaitersKilled)
  $text = $sb.ToString()
  Write-Utf8 (Join-Path $script:Out 'summary.md') $text
  Write-Host ''
  Write-Host $text
  $dump = @{
    Rows = @($script:Rows | ForEach-Object {
        @{
          Name = $_.Name
          Host = $_.Host
          N = $_.Stat.N
          Min = $_.Stat.Min
          Median = $_.Stat.Median
          Max = $_.Stat.Max
          Values = @($_.Stat.Values)
          Exits = @($_.Exits)
        }
      })
    Notes = @($script:Notes)
    WaitersKilled = $script:WaitersKilled
  }
  Write-Utf8 (Join-Path $script:Out 'summary.json') ($dump | ConvertTo-Json -Depth 6)
}

$failed = $false
try {
  Invoke-BenchMain
} catch {
  $failed = $true
  Add-Note ('BENCH ABORTED: ' + $_.Exception.Message)
  Write-Host ($_ | Out-String)
} finally {
  try { Clear-DefenderExclusion } catch { }
  try { Stop-DocsWaiters } catch { }
  try { Remove-Item -LiteralPath (Join-Path $script:Root 'lib\startup-bench-instrumented.ps1') -Force -ErrorAction SilentlyContinue } catch { }
  try { Write-Summary } catch { Write-Host $_ }
}
if ($failed) { exit 1 }
exit 0
