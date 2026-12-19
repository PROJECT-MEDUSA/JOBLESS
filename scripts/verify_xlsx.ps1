# Open every out/paper-twin-*.xlsx in desktop Excel via COM, force a full
# recalculation, and compare the workbook against out/expected-*.json.
# Fails (exit 1) on any mismatch, error literal, or missing sheet.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'out'
$files = Get-ChildItem -Path $outDir -Filter 'paper-twin-*.xlsx' -ErrorAction SilentlyContinue
if (-not $files) { Write-Host 'No workbooks in out/. Run scripts/make_samples.ts first.'; exit 1 }

function Get-Cell($ws, $a1) { return $ws.Range($a1).Value2 }
function Get-Grid($range) {
  # Excel returns a 1-based 2D array for multi-cell ranges and a scalar for 1x1 ranges.
  # Wrap in a single-element list (comma operator) so PowerShell does not unroll rows.
  $v = $range.Value2
  if ($null -eq $v) { return @{} }
  if ($v -is [double] -or $v -is [string]) { return ,@(,@($v)) }
  return $v
}

$failures = New-Object System.Collections.Generic.List[string]
$passed = 0
$excelVersion = ''

$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false
$xl.DisplayAlerts = $false
$xl.ScreenUpdating = $false
$xl.EnableEvents = $false
$xl.AutomationSecurity = 3
$excelVersion = $xl.Version

try {
  foreach ($file in $files) {
    $label = $file.Name
    $expectedPath = Join-Path $outDir ($file.Name -replace '^paper-twin-', 'expected-' -replace '\.xlsx$', '.json')
    if (-not (Test-Path $expectedPath)) { $failures.Add("$label missing expected json $expectedPath"); continue }
    $exp = Get-Content -Raw -Path $expectedPath | ConvertFrom-Json
    $wb = $null
    try {
      $wb = $xl.Workbooks.Open($file.FullName, 0, $true)
      $xl.CalculateFullRebuild()
      $names = @($wb.Worksheets | ForEach-Object { $_.Name })
      $want = @('Read Me', 'Dashboard', 'Data', 'Map', 'Path')
      if (($names -join '|') -ne ($want -join '|')) { $failures.Add("$label sheets are [$($names -join ', ')] expected [$($want -join ', ')]"); continue }
      $data = $wb.Worksheets.Item('Data')
      $readme = $wb.Worksheets.Item('Read Me')
      $dash = $wb.Worksheets.Item('Dashboard')
      $map = $wb.Worksheets.Item('Map')
      $path = $wb.Worksheets.Item('Path')

      # 1) Per-row parity with the JS twin (risk, burn, energy, scrap, risk cost, rail T).
      $rowErrs = @()
      for ($i = 0; $i -lt $exp.rows.Count; $i++) {
        $r = 6 + $i
        $e = $exp.rows[$i]
        $risk = [double](Get-Cell $data "I$r"); $burn = [double](Get-Cell $data "L$r")
        $energy = [double](Get-Cell $data "N$r"); $scrapLoss = [double](Get-Cell $data "O$r"); $riskCost = [double](Get-Cell $data "P$r")
        $railT = [double](Get-Cell $data "M$r"); $active = [double](Get-Cell $data "H$r")
        $name = [string](Get-Cell $data "B$r")
        if ([math]::Abs($risk - [double]$e.risk) -gt 0.11) { $rowErrs += "I$r risk $risk vs $($e.risk)" }
        if ([math]::Abs($burn - [double]$e.burn) -gt 0.51) { $rowErrs += "L$r burn $burn vs $($e.burn)" }
        if ([math]::Abs($energy - [double]$e.energy) -gt 0.51) { $rowErrs += "N$r energy $energy vs $($e.energy)" }
        if ([math]::Abs($scrapLoss - [double]$e.scrapLoss) -gt 0.51) { $rowErrs += "O$r scrap $scrapLoss vs $($e.scrapLoss)" }
        if ([math]::Abs($riskCost - [double]$e.riskCost) -gt 0.51) { $rowErrs += "P$r riskCost $riskCost vs $($e.riskCost)" }
        if ([math]::Abs($railT - [double]$e.railT) -gt 0.01) { $rowErrs += "M$r railT $railT vs $($e.railT)" }
        if ([math]::Abs($active - [double]$e.active) -gt 0.01) { $rowErrs += "H$r active $active vs $($e.active)" }
        if ($name -ne [string]$e.name) { $rowErrs += "B$r name '$name' vs '$($e.name)'" }
        # Apply-fix mirror (Data!U:AE): risk AA and burn AE must match applyFixToAsset().
        if ($exp.fixed -and $exp.fixed.Count -gt $i) {
          $f = $exp.fixed[$i]
          $fRisk = [double](Get-Cell $data "AA$r"); $fBurn = [double](Get-Cell $data "AE$r")
          if ([math]::Abs($fRisk - [double]$f.risk) -gt 0.11) { $rowErrs += "AA$r fix risk $fRisk vs $($f.risk)" }
          if ([math]::Abs($fBurn - [double]$f.burn) -gt 0.51) { $rowErrs += "AE$r fix burn $fBurn vs $($f.burn)" }
        }
      }
      # Remaining placeholder rows must be inactive and zero-burn (incl. apply-fix mirror).
      for ($i = $exp.rows.Count; $i -lt 40; $i++) {
        $r = 6 + $i
        if ([double](Get-Cell $data "H$r") -ne 0 -or [double](Get-Cell $data "L$r") -ne 0 -or [double](Get-Cell $data "AE$r") -ne 0) { $rowErrs += "row $r placeholder not neutral" }
      }

      # 2) Summary block + Read Me headline links.
      $s = $exp.summary
      $sumErrs = @()
      $t14 = [string](Get-Cell $data 'T14'); if ($t14 -ne [string]$s.worstName) { $sumErrs += "T14 '$t14' vs '$($s.worstName)'" }
      $t15 = Get-Cell $data 'T15'; if ($null -ne $s.worstId -and [double]$t15 -ne [double]$s.worstId) { $sumErrs += "T15 $t15 vs $($s.worstId)" }
      $t16 = [double](Get-Cell $data 'T16'); if ([math]::Abs($t16 - [double]$s.worstBurn) -gt 0.51) { $sumErrs += "T16 $t16 vs $($s.worstBurn)" }
      $t17 = [double](Get-Cell $data 'T17'); if ([math]::Abs($t17 - [double]$s.totalBurn) -gt 1.5) { $sumErrs += "T17 $t17 vs $($s.totalBurn)" }
      $t18 = [double](Get-Cell $data 'T18'); if ([math]::Abs($t18 - [double]$s.peakRisk) -gt 0.11) { $sumErrs += "T18 $t18 vs $($s.peakRisk)" }
      $t11 = [double](Get-Cell $data 'T11'); if ([math]::Abs($t11 - [double]$s.activeCount) -gt 0.01) { $sumErrs += "T11 $t11 vs $($s.activeCount)" }
      $t21 = [string](Get-Cell $data 'T21'); if ($t21 -ne [string]$s.worstPlaybook) { $sumErrs += "T21 '$t21' vs '$($s.worstPlaybook)'" }
      if ([double](Get-Cell $data 'T10') -ne 100) { $sumErrs += 'T10 stress != 100' }
      $r8 = [string](Get-Cell $readme 'B8'); if ($r8 -ne $t14) { $sumErrs += "ReadMe B8 '$r8' != T14 '$t14'" }
      $r9 = [double](Get-Cell $readme 'B9'); if ([math]::Abs($r9 - $t16) -gt 0.01) { $sumErrs += "ReadMe B9 $r9 != T16 $t16" }
      $r13 = [string](Get-Cell $readme 'B13'); if ($r13 -ne $t21) { $sumErrs += "ReadMe B13 mismatch '$r13' vs '$t21'" }
      $title = [string](Get-Cell $readme 'B3'); if ($title -ne [string]$exp.title) { $sumErrs += "ReadMe B3 '$title' vs '$($exp.title)'" }

      # 2b) Dashboard: KPI cards and helper table must equal the live Data summary, with 3 native charts.
      if ($t17 -ne $null) {
        $dB5 = [double](Get-Cell $dash 'B5'); if ([math]::Abs($dB5 - [double]$t17) -gt 0.01) { $sumErrs += "Dashboard B5 $dB5 != T17 $t17" }
        $dF5 = [double](Get-Cell $dash 'F5'); if ([math]::Abs($dF5 - ([double]$t17 * 48)) -gt 2.0) { $sumErrs += "Dashboard F5 $dF5 != T17*48" }
        $dH5 = [string](Get-Cell $dash 'H5'); if ($dH5 -ne $t14) { $sumErrs += "Dashboard H5 '$dH5' != T14 '$t14'" }
        $dJ5 = [double](Get-Cell $dash 'J5'); if ([math]::Abs($dJ5 - [double]$t18) -gt 0.11) { $sumErrs += "Dashboard J5 $dJ5 != T18 $t18" }
        $dL5 = [double](Get-Cell $dash 'L5'); if ([math]::Abs($dL5 - [double]$t11) -gt 0.01) { $sumErrs += "Dashboard L5 $dL5 != T11 $t11" }
        $dP7 = [double](Get-Cell $dash 'P7'); if ([math]::Abs($dP7 - [double]$t17) -gt 0.51) { $sumErrs += "Dashboard P7 $dP7 != T17 $t17" }
        $chartCount = [int]$dash.ChartObjects().Count
        if ($chartCount -ne 3) { $sumErrs += "Dashboard ChartObjects $chartCount, expected 3" }
      }

      # 2c) Dashboard "IF EVERY ROW GETS ITS FIX" block (O9:Q15) vs the JS apply-fix model.
      if ($null -ne $s.fixedTotal) {
        $dP10 = [double](Get-Cell $dash 'P10'); if ([math]::Abs($dP10 - [double]$t17) -gt 0.51) { $sumErrs += "Dashboard P10 $dP10 != T17 $t17" }
        $dP11 = [double](Get-Cell $dash 'P11'); if ([math]::Abs($dP11 - [double]$s.fixedTotal) -gt 0.51) { $sumErrs += "Dashboard P11 $dP11 != fixedTotal $($s.fixedTotal)" }
        $dP12 = [double](Get-Cell $dash 'P12'); if ([math]::Abs($dP12 - [double]$s.savedHr) -gt 0.51) { $sumErrs += "Dashboard P12 $dP12 != savedHr $($s.savedHr)" }
        $dP13 = [double](Get-Cell $dash 'P13'); if ([math]::Abs($dP13 - [double]$s.savedYr) -gt 1.5) { $sumErrs += "Dashboard P13 $dP13 != savedYr $($s.savedYr)" }
        $dP14 = [double](Get-Cell $dash 'P14'); if ([math]::Abs($dP14 - [double]$s.peakRiskNow) -gt 0.11) { $sumErrs += "Dashboard P14 $dP14 != peakRiskNow $($s.peakRiskNow)" }
        $dP15 = [double](Get-Cell $dash 'P15'); if ([math]::Abs($dP15 - [double]$s.peakRiskAfter) -gt 0.11) { $sumErrs += "Dashboard P15 $dP15 != peakRiskAfter $($s.peakRiskAfter)" }
      }

      # 2d) Read Me appendix: assumption sources + the tariff-basis line actually written to Data!T7.
      $rmLast = $readme.UsedRange.Row + $readme.UsedRange.Rows.Count - 1
      $rmLines = @()
      for ($r = 1; $r -le $rmLast; $r++) {
        $v = $readme.Cells.Item($r, 1).Value2
        if ($v -is [string] -and $v.Length -gt 0) { $rmLines += $v }
      }
      $rmAll = $rmLines -join "`n"
      if ($rmAll -notmatch 'Assumptions & sources') { $sumErrs += 'ReadMe missing "Assumptions & sources" appendix' }
      $t7 = [double](Get-Cell $data 'T7')
      $t7Str = if ([math]::Abs($t7 - [math]::Round($t7)) -lt 1e-9) { [string][int]$t7 } else { ([string]([math]::Round($t7, 2))) }
      if ($rmAll -notmatch ("THIS WORKBOOK USES NPR " + [regex]::Escape($t7Str) + "/kWh")) { $sumErrs += "ReadMe tariff-basis line does not match Data!T7 ($t7Str)" }

      # 3) Map parity, all 324 tiles (read cell by cell; COM arrays are 1-based and flattened by PowerShell).
      $mapErrs = @()
      for ($y = 0; $y -lt 18; $y++) {
        for ($x = 0; $x -lt 18; $x++) {
          $cell = $map.Cells.Item($y + 1, $x + 1).Value2
          $wantV = [double]$exp.grid[$y][$x]
          if ([double]$cell -ne $wantV) { $mapErrs += "($($x+1),$($y+1))=$cell want $wantV" }
        }
      }

      # 4) Path parity, all 100 rows x (x, y, yaw).
      $pathErrs = @()
      for ($i = 0; $i -lt 100; $i++) {
        $r = 2 + $i
        $p = $exp.rail[$i]
        $px = [double](Get-Cell $path "A$r"); $py = [double](Get-Cell $path "B$r"); $pyaw = [double](Get-Cell $path "C$r")
        if ([math]::Abs($px - [double]$p.x) -gt 0.00011) { $pathErrs += "A$r=$px want $($p.x)" }
        if ([math]::Abs($py - [double]$p.y) -gt 0.00011) { $pathErrs += "B$r=$py want $($p.y)" }
        if ([math]::Abs($pyaw - [double]$p.yaw) -gt 0.00011) { $pathErrs += "C$r=$pyaw want $($p.yaw)" }
      }
      $d100 = [double](Get-Cell $path 'D101'); if ([math]::Abs($d100 - 100) -gt 0.01) { $pathErrs += "D101=$d100 want 100" }

      # 5) Formula cells must never evaluate to error literals.
      $errs = @()
      $checks = @(
        @('Data', $data, 6, 45, 9, 16), @('Data', $data, 6, 11, 20, 20), @('Data', $data, 14, 21, 20, 20),
        @('Data', $data, 6, 45, 21, 31),
        @('Read Me', $readme, 7, 13, 2, 2), @('Path', $path, 2, 101, 4, 5),
        @('Dashboard', $dash, 4, 8, 2, 17), @('Dashboard', $dash, 9, 15, 15, 17), @('Dashboard', $dash, 28, 35, 10, 16)
      )
      foreach ($chk in $checks) {
        $wsName = $chk[0]; $ws = $chk[1]; $r0 = $chk[2]; $r1 = $chk[3]; $c0 = $chk[4]; $c1 = $chk[5]
        for ($r = $r0; $r -le $r1; $r++) {
          for ($c = $c0; $c -le $c1; $c++) {
            $v = $ws.Cells.Item($r, $c).Value2
            if ($v -is [string] -and $v.StartsWith('#')) { $errs += "$wsName!R${r}C${c} contains $v" }
          }
        }
      }

      $all = @()
      if ($rowErrs.Count) { $all += "rows: $($rowErrs -join '; ')" }
      if ($sumErrs.Count) { $all += "summary: $($sumErrs -join '; ')" }
      if ($mapErrs.Count) { $all += "map: $($mapErrs[0..([math]::Min(4,$mapErrs.Count-1))] -join '; ')" }
      if ($pathErrs.Count) { $all += "path: $($pathErrs[0..([math]::Min(4,$pathErrs.Count-1))] -join '; ')" }
      if ($errs.Count) { $all += "errors: $($errs -join '; ')" }
      if ($all.Count) {
        foreach ($m in $all) { $failures.Add("$label :: $m") }
        Write-Host "FAIL $label"
      } else {
        $passed++
        $fixNote = ''
        if ($null -ne $s.fixedTotal) { $fixNote = " | fix all NPR $($s.fixedTotal)/hr | saved NPR $($s.savedHr)/hr = NPR $($s.savedYr)/yr | peak risk $($s.peakRiskNow) -> $($s.peakRiskAfter)" }
        Write-Host ("PASS {0} | {1} rows | worst '{2}' NPR {3}/hr | total NPR {4}/hr | peak risk {5} | {6} active{7}" -f $label, $exp.rows.Count, $t14, $t16, $t17, $t18, $t11, $fixNote)
      }
    } catch {
      $failures.Add("$label :: Excel error: $($_.Exception.Message) @ $($_.ScriptStackTrace -replace '\s+', ' ')")
    } finally {
      if ($wb) { $wb.Close($false); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) }
    }
  }
} finally {
  $xl.Quit()
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}

Write-Host ''
if ($failures.Count) {
  Write-Host "VERIFY FAILED ($($failures.Count) issue(s), $passed workbook(s) passed):"
  foreach ($f in $failures) { Write-Host " - $f" }
  exit 1
}
Write-Host "VERIFY PASSED: $passed workbook(s) opened clean in Excel $excelVersion and recalculated to match the JS twin."
exit 0
