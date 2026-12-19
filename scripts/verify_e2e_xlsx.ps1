# Open the workbook downloaded by the browser E2E (out/e2e/paper-twin-*.xlsx)
# in desktop Excel via COM, force a full recalculation, and print the headline
# values so they can be compared with out/e2e/export-state.json.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$file = Get-ChildItem -Path (Join-Path $root 'out\e2e') -Filter 'paper-twin-*.xlsx' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $file) { Write-Host 'No E2E workbook in out/e2e. Run node scripts/e2e.mjs first.'; exit 1 }
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false
$xl.DisplayAlerts = $false
$xl.ScreenUpdating = $false
$xl.EnableEvents = $false
$xl.AutomationSecurity = 3
$wb = $null
try {
  $wb = $xl.Workbooks.Open($file.FullName, 0, $true)
  $xl.CalculateFullRebuild()
  $data = $wb.Worksheets.Item('Data')
  $readme = $wb.Worksheets.Item('Read Me')
  $dash = $wb.Worksheets.Item('Dashboard')
  $path = $wb.Worksheets.Item('Path')
  $map = $wb.Worksheets.Item('Map')
  $sheets = @($wb.Worksheets | ForEach-Object { $_.Name }) -join '|'
  $errs = @()
  foreach ($r in 4..8) { foreach ($c in 2..17) { $v = $dash.Cells.Item($r, $c).Value2; if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Dashboard!R${r}C${c}=$v" } } }
  foreach ($r in 9..15) { foreach ($c in 15..17) { $v = $dash.Cells.Item($r, $c).Value2; if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Dashboard!R${r}C${c}=$v" } } }
  foreach ($r in 28..35) { foreach ($c in 10..16) { $v = $dash.Cells.Item($r, $c).Value2; if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Dashboard!R${r}C${c}=$v" } } }
  $dashB5 = [double]$dash.Range('B5').Value2
  $dataT17 = [double]$data.Range('T17').Value2
  if ([math]::Abs($dashB5 - $dataT17) -gt 0.01) { $errs += "Dashboard B5 $dashB5 != Data T17 $dataT17" }
  $chartCount = [int]$dash.ChartObjects().Count
  if ($chartCount -ne 3) { $errs += "Dashboard charts=$chartCount expected 3" }
  foreach ($r in 6..45) {
    foreach ($c in 9..16) {
      $v = $data.Cells.Item($r, $c).Value2
      if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Data!R${r}C${c}=$v" }
    }
    foreach ($c in 21..31) {
      $v = $data.Cells.Item($r, $c).Value2
      if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Data!R${r}C${c}=$v" }
    }
    foreach ($c in 20..20) {
      $v = $data.Cells.Item($r, $c).Value2
      if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Data!T$r=$v" }
    }
  }
  foreach ($r in 7..13) { $v = $readme.Cells.Item($r, 2).Value2; if ($v -is [string] -and $v.StartsWith('#')) { $errs += "ReadMe!B$r=$v" } }
  foreach ($r in 2..101) { foreach ($c in 4..5) { $v = $path.Cells.Item($r, $c).Value2; if ($v -is [string] -and $v.StartsWith('#')) { $errs += "Path!R${r}C${c}=$v" } } }
  $maxRow = 0
  for ($r = 6; $r -le 45; $r++) { if ([double]$data.Cells.Item($r, 8).Value2 -ne 0) { $maxRow = $r } }
  Write-Host ("FILE      : {0} ({1} bytes)" -f $file.Name, $file.Length)
  Write-Host ("SHEETS    : {0}" -f $sheets)
  Write-Host ("TITLE     : {0}" -f $readme.Range('B3').Value2)
  Write-Host ("META      : {0}" -f $readme.Range('B4').Value2)
  Write-Host ("MACHINES  : {0} active rows (rows 6..{1})" -f ($maxRow - 5), $maxRow)
  Write-Host ("WORST     : {0} (#{1}) NPR {2}/hr" -f $data.Range('T14').Value2, $data.Range('T15').Value2, $data.Range('T16').Value2)
  Write-Host ("TOTAL     : NPR {0}/hr | peak risk {1} | active {2}" -f $data.Range('T17').Value2, $data.Range('T18').Value2, $data.Range('T11').Value2)
  Write-Host ("PLAYBOOK  : {0}" -f $data.Range('T21').Value2)
  Write-Host ("DASHBOARD : burn/hr {0} | charts {1} | split total {2}" -f $dash.Range('B5').Value2, $chartCount, $dash.Range('P7').Value2)
  Write-Host ("FIX BLOCK : now {0}/hr -> after {1}/hr | saved {2}/hr = {3}/yr | peak risk {4} -> {5}" -f $dash.Range('P10').Value2, $dash.Range('P11').Value2, $dash.Range('P12').Value2, $dash.Range('P13').Value2, $dash.Range('P14').Value2, $dash.Range('P15').Value2)
  Write-Host ("MAP       : border A1={0} R18={1} B2={2}" -f $map.Range('A1').Value2, $map.Range('R18').Value2, $map.Range('B2').Value2)
  Write-Host ("PATH      : A2=({0},{1}) D101={2} E51={3}" -f $path.Range('A2').Value2, $path.Range('B2').Value2, $path.Range('D101').Value2, $path.Range('E51').Value2)
  if ($errs.Count) { Write-Host ("ERRORS    : " + ($errs -join '; ')); exit 1 }
  Write-Host ("EXCEL     : {0} - opened clean, recalculated, no error literals" -f $xl.Version)
  $json = @{ file = $file.Name; bytes = $file.Length; title = [string]$readme.Range('B3').Value2; worst = [string]$data.Range('T14').Value2; worstBurn = [double]$data.Range('T16').Value2; total = [double]$data.Range('T17').Value2; activeRows = $maxRow - 5; sheets = $sheets; fixAfter = [double]$dash.Range('P11').Value2; savedHr = [double]$dash.Range('P12').Value2; savedYr = [double]$dash.Range('P13').Value2; peakRiskAfter = [double]$dash.Range('P15').Value2 } | ConvertTo-Json
  Set-Content -Path (Join-Path $root 'out\e2e\excel-verify.json') -Value $json -Encoding UTF8
} finally {
  if ($wb) { $wb.Close($false); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) }
  $xl.Quit()
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}
