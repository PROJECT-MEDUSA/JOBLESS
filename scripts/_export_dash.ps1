$ErrorActionPreference = 'Stop'
$root = 'C:\Users\Lenovo LOQ\.deepai-code\scratch\2026-12-16-sketch-to-twin-sheet-engine-f5990426'
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.ScreenUpdating = $false
$wb = $null
try {
  foreach ($name in @('cold-chain', 'pet-plant')) {
    $wb = $xl.Workbooks.Open((Join-Path $root ("out\paper-twin-{0}.xlsx" -f $name)), 0, $true)
    $xl.CalculateFullRebuild()
    $ws = $wb.Worksheets.Item('Dashboard')
    $i = 1
    foreach ($co in $ws.ChartObjects()) {
      $p = Join-Path $root ("out\check\dash-{0}-chart{1}.png" -f $name, $i)
      $co.Chart.Export($p, 'PNG')
      $i++
    }
    $wb.Close($false); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb); $wb = $null
  }
  Write-Host 'exported'
} finally {
  if ($wb) { $wb.Close($false) }
  $xl.Quit(); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}
