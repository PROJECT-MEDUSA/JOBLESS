# excel_bridge.ps1 — desktop-Excel COM backend for Paper Twin's optional
# Live Excel bridge (server/excel-bridge.mjs).
#
#   -Action version                         -> { ok, excel }
#   -Action open   -File <xlsx> [-Refs ..]  -> opens the workbook VISIBLE in Excel,
#                                              forces a full recalculation, returns
#                                              the requested cell values; Excel is
#                                              left open for the presenter.
#   -Action verify -File <xlsx> -Refs ..    -> hidden read-only Excel instance,
#                                              full recalculation, returns values,
#                                              then closes and quits.
#   -Action read   -File <xlsx>             -> reads the open workbook (attaches to
#                                              the running Excel when possible, else
#                                              opens hidden): params T6:T10 + rows.
#   -Action close  -File <xlsx>             -> closes that workbook in the running
#                                              Excel (quits Excel if it was the last).
#
# Always prints ONE compact JSON object on the last stdout line.
param(
  [Parameter(Mandatory = $true)][ValidateSet('version', 'open', 'verify', 'read', 'close')][string]$Action,
  [string]$File = '',
  [string]$Refs = '',
  [switch]$Attach
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Json($obj) {
  $json = $obj | ConvertTo-Json -Depth 6 -Compress
  [Console]::Out.WriteLine($json)
}

function Release-Com($o) {
  if ($o) { try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($o) } catch { } }
}

function Get-CellValue($wb, [string]$ref) {
  $parts = $ref.Split('!', 2)
  if ($parts.Count -ne 2) { return $null }
  try {
    $ws = $wb.Worksheets.Item($parts[0])
    $v = $ws.Range($parts[1]).Value2
    if ($null -eq $v) { return $null }
    if ($v -is [double] -or $v -is [int] -or $v -is [decimal]) { return [double]$v }
    return [string]$v
  } catch {
    return $null
  }
}

function Read-Refs($wb, [string]$list) {
  $out = @{}
  if (-not $list) { return $out }
  foreach ($raw in $list.Split(',')) {
    $ref = $raw.Trim()
    if (-not $ref) { continue }
    $out[$ref] = Get-CellValue $wb $ref
  }
  return $out
}

function Read-Inputs($wb) {
  $data = $wb.Worksheets.Item('Data')
  $params = @{
    downtimeNprHr = [double]$data.Range('T6').Value2
    tariffNprKwh  = [double]$data.Range('T7').Value2
    unitsPerHr    = [double]$data.Range('T8').Value2
    unitMarginNpr = [double]$data.Range('T9').Value2
    stress        = [double]$data.Range('T10').Value2
  }
  $rows = @()
  for ($r = 6; $r -le 45; $r++) {
    $name = $data.Cells.Item($r, 2).Value2
    if ($null -eq $name) { continue }
    $nameStr = [string]$name
    if (-not $nameStr -or $nameStr -eq 'Open slot') { continue }
    $idv = $data.Cells.Item($r, 1).Value2
    if ($null -eq $idv) { continue }
    $rows += @{
      row    = $r
      id     = [int][double]$idv
      name   = $nameStr
      load   = [double]$data.Cells.Item($r, 4).Value2
      temp   = [double]$data.Cells.Item($r, 5).Value2
      scrap  = [double]$data.Cells.Item($r, 6).Value2
      kw     = [double]$data.Cells.Item($r, 7).Value2
      active = [int][double]$data.Cells.Item($r, 8).Value2
    }
  }
  return @{ params = $params; rows = $rows }
}

$xl = $null
$wb = $null
$ownInstance = $false
try {
  if ($Action -eq 'version') {
    # Fast path: registry (Click-to-Run) — no Excel process needed for /excel/health.
    $ver = $null
    try {
      $v = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Office\ClickToRun\Configuration' -ErrorAction SilentlyContinue).VersionToReport
      if ($v) {
        $parts = ([string]$v).Split('.')
        if ($parts.Length -ge 2) { $ver = "$($parts[0]).$($parts[1])" }
      }
    } catch { }
    if (-not $ver) {
      # MSI installs: check that excel.exe is registered, then ask COM for the version.
      $exe = $null
      try { $exe = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\excel.exe' -ErrorAction SilentlyContinue).'(default)' } catch { }
      if (-not $exe) { Write-Json @{ ok = $true; excel = $null }; exit 0 }
      $xl = New-Object -ComObject Excel.Application
      $xl.Visible = $false
      $xl.DisplayAlerts = $false
      $ver = [string]$xl.Version
      $xl.Quit()
      Release-Com $xl; $xl = $null
    }
    Write-Json @{ ok = $true; excel = $ver }
    exit 0
  }

  if ($Action -eq 'open') {
    if (-not $File -or -not (Test-Path -LiteralPath $File)) { Write-Json @{ ok = $false; error = "file not found: $File" }; exit 0 }
    $full = (Resolve-Path -LiteralPath $File).Path
    $xl = New-Object -ComObject Excel.Application
    $xl.Visible = $true
    $xl.DisplayAlerts = $false
    $xl.AutomationSecurity = 3
    $xl.EnableEvents = $false
    $wb = $xl.Workbooks.Open($full, 0, $false)
    $xl.CalculateFullRebuild()
    $ver = [string]$xl.Version
    $sheets = @($wb.Worksheets | ForEach-Object { $_.Name }) -join '|'
    $values = Read-Refs $wb $Refs
    $inputs = Read-Inputs $wb
    # Leave Excel open for the presenter: drop our references without closing.
    Release-Com $wb; $wb = $null
    Release-Com $xl; $xl = $null
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    Write-Json @{ ok = $true; excel = $ver; file = $full; sheets = $sheets; values = $values; params = $inputs.params; rows = $inputs.rows }
    exit 0
  }

  if ($Action -eq 'verify') {
    if (-not $File -or -not (Test-Path -LiteralPath $File)) { Write-Json @{ ok = $false; error = "file not found: $File" }; exit 0 }
    $full = (Resolve-Path -LiteralPath $File).Path

    # -Attach: verify the workbook that is ALREADY open in desktop Excel (attach
    # by file moniker; no second Excel instance, nothing is closed or saved).
    if ($Attach) {
      try {
        $mon = [System.Runtime.InteropServices.Marshal]::BindToMoniker($full)
        if ($mon -and $mon.Worksheets) { $wb = $mon }
      } catch { $wb = $null }
      if (-not $wb) { Write-Json @{ ok = $false; error = 'workbook is not open in Excel' }; exit 0 }
      $app = $wb.Application
      $app.DisplayAlerts = $false
      $app.CalculateFullRebuild()
      $ver = [string]$app.Version
      $sheets = @($wb.Worksheets | ForEach-Object { $_.Name }) -join '|'
      $values = Read-Refs $wb $Refs
      Release-Com $wb; $wb = $null
      Release-Com $app; $app = $null
      [GC]::Collect(); [GC]::WaitForPendingFinalizers()
      Write-Json @{ ok = $true; excel = $ver; sheets = $sheets; values = $values; attached = $true }
      exit 0
    }

    $xl = New-Object -ComObject Excel.Application
    $xl.Visible = $false
    $xl.DisplayAlerts = $false
    $xl.ScreenUpdating = $false
    $xl.EnableEvents = $false
    $xl.AutomationSecurity = 3
    try { $xl.UserControl = $false; $xl.Interactive = $false } catch { }
    $wb = $xl.Workbooks.Open($full, 0, $true)
    $xl.CalculateFullRebuild()
    $sheets = @($wb.Worksheets | ForEach-Object { $_.Name }) -join '|'
    $values = Read-Refs $wb $Refs
    $ver = [string]$xl.Version
    $wb.Close($false); Release-Com $wb; $wb = $null
    $xl.Quit(); Release-Com $xl; $xl = $null
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    Write-Json @{ ok = $true; excel = $ver; sheets = $sheets; values = $values; attached = $false }
    exit 0
  }

  if ($Action -eq 'read' -or $Action -eq 'close') {
    $full = ''
    if ($File) {
      if (Test-Path -LiteralPath $File) { $full = (Resolve-Path -LiteralPath $File).Path } else { $full = [System.IO.Path]::GetFullPath($File) }
    }
    # 1) Attach to the exact open workbook via its file moniker (works even with
    #    several Excel instances running).
    if ($full) {
      try {
        $mon = [System.Runtime.InteropServices.Marshal]::BindToMoniker($full)
        if ($mon -and $mon.Worksheets) { $wb = $mon }
      } catch { $wb = $null }
    }
    $attached = [bool]$wb
    # 2) Fall back to scanning the active Excel instance.
    if (-not $wb) {
      try { $xl = [System.Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application') } catch { $xl = $null }
      if ($xl) {
        $xl.DisplayAlerts = $false
        foreach ($w in @($xl.Workbooks)) {
          try {
            if ($full -and [string]::Equals([string]$w.FullName, $full, [System.StringComparison]::OrdinalIgnoreCase)) { $wb = $w; break }
          } catch { }
        }
        if (-not $wb -and $xl.Workbooks.Count -gt 0 -and -not $full) { $wb = $xl.Workbooks.Item(1) }
      }
      $attached = [bool]$wb
    }

    if ($Action -eq 'close') {
      if (-not $wb) {
        if ($xl) { Release-Com $xl; $xl = $null }
        Write-Json @{ ok = $true; closed = $false; note = 'workbook not open in Excel' }
        exit 0
      }
      $app = $wb.Application
      $app.DisplayAlerts = $false
      $wb.Close($false); Release-Com $wb; $wb = $null
      $remaining = [int]$app.Workbooks.Count
      if ($remaining -eq 0) { $app.Quit() }
      Release-Com $app; $app = $null
      Release-Com $xl; $xl = $null
      Write-Json @{ ok = $true; closed = $true; remaining = $remaining }
      exit 0
    }

    # read
    if (-not $wb) {
      if (-not $full -or -not (Test-Path -LiteralPath $full)) { Write-Json @{ ok = $false; error = 'no open workbook and no file given' }; exit 0 }
      $xl = New-Object -ComObject Excel.Application
      $xl.Visible = $false
      $xl.DisplayAlerts = $false
      $xl.ScreenUpdating = $false
      $xl.EnableEvents = $false
      $xl.AutomationSecurity = 3
      $ownInstance = $true
      $wb = $xl.Workbooks.Open($full, 0, $true)
    }
    $app = $wb.Application
    $app.CalculateFullRebuild()
    $ver = [string]$app.Version
    $name = [string]$wb.Name
    $inputs = Read-Inputs $wb
    $values = Read-Refs $wb 'Data!T14,Data!T16,Data!T17,Data!T18,Data!T11,Data!T7,Dashboard!P10,Dashboard!P11,Dashboard!P12,Dashboard!P13,Dashboard!P14,Dashboard!P15'
    if ($ownInstance) {
      $wb.Close($false); Release-Com $wb; $wb = $null
      $app.Quit(); Release-Com $app; $app = $null
      Release-Com $xl; $xl = $null
    } else {
      Release-Com $wb; $wb = $null
      Release-Com $app; $app = $null
      Release-Com $xl; $xl = $null
    }
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    Write-Json @{ ok = $true; excel = $ver; attached = $attached; file = $name; params = $inputs.params; rows = $inputs.rows; values = $values }
    exit 0
  }
} catch {
  $msg = $_.Exception.Message
  try { if ($wb) { $wb.Close($false) } } catch { }
  try { if ($xl -and $ownInstance) { $xl.Quit() } } catch { }
  Write-Json @{ ok = $false; error = $msg }
  exit 0
}
