# Recorded edit -> recalc proof for the Shift Loss Detective workbook.
#
# Opens out/detective-proof.xlsx in desktop Excel via COM, forces a full
# rebuild, compares the machine rows, totals and anomaly deltas on the
# "Shift Loss" sheet against out/detective-proof-expected.json, scans both
# sheets' used ranges for error literals, then edits the unit-margin and
# tariff input cells (located by their column-A labels, column B), forces
# another full rebuild, compares against out/detective-proof-edit-expected.json,
# and confirms the dependent cells actually changed. Closes WITHOUT saving.
#
# Prints PASS/FAIL per check and a final VERIFY PASSED / VERIFY FAILED.
# Exit code 0 = VERIFY PASSED, 1 = VERIFY FAILED.
# Full output is also written to out/detective-recalc.txt.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'out'
$workbookPath = Join-Path $outDir 'detective-proof.xlsx'
$expectedPath = Join-Path $outDir 'detective-proof-expected.json'
$editExpectedPath = Join-Path $outDir 'detective-proof-edit-expected.json'
$logPath = Join-Path $outDir 'detective-recalc.txt'
$tolerance = 0.01

$script:log = New-Object System.Collections.Generic.List[string]
$script:failures = New-Object System.Collections.Generic.List[string]
$script:passed = 0
$script:failed = 0
$script:cellCount = 0
$script:scannedCells = 0
$script:errorHits = New-Object System.Collections.Generic.List[string]
$errorLiterals = @('#REF!', '#NAME?', '#VALUE!', '#DIV/0!', '#N/A', '#NUM!', '#NULL!')

function Say([string]$msg) {
  $script:log.Add($msg)
  Write-Host $msg
}

function Pass([string]$name, [string]$detail = '') {
  $script:passed++
  if ($detail.Length -gt 0) { Say ("PASS  {0} -- {1}" -f $name, $detail) }
  else { Say ("PASS  {0}" -f $name) }
}

function Fail([string]$name, [string]$detail = '') {
  $script:failed++
  $script:failures.Add(("{0} :: {1}" -f $name, $detail))
  Say ("FAIL  {0} -- {1}" -f $name, $detail)
}

function Check([string]$name, [bool]$ok, [string]$detail = '') {
  if ($ok) { Pass $name $detail } else { Fail $name $detail }
}

function Fmt($v) {
  if ($null -eq $v) { return '<blank>' }
  if ($v -is [System.DBNull]) { return '<blank>' }
  if ($v -is [double] -or $v -is [int] -or $v -is [long] -or $v -is [decimal] -or $v -is [single]) {
    return ([double]$v).ToString('0.####', [System.Globalization.CultureInfo]::InvariantCulture)
  }
  return [string]$v
}

function Is-Blank($v) {
  if ($null -eq $v) { return $true }
  if ($v -is [System.DBNull]) { return $true }
  if (($v -is [string]) -and ($v.Length -eq 0)) { return $true }
  return $false
}

# Compare one cell against an expected number (or blank when $want is null).
function Compare-Cell($ws, [string]$cell, $want, [double]$tol, $errs, [hashtable]$vals) {
  $v = $ws.Range($cell).Value2
  $vals[$cell] = $v
  $script:cellCount++
  if ($null -eq $want) {
    if (-not (Is-Blank $v)) { $errs.Add("$cell expected blank got '$v'") }
    return
  }
  if ((Is-Blank $v) -or ($v -is [string]) -or ($v -is [bool])) {
    $errs.Add("$cell expected $want got '$v'")
    return
  }
  $a = [double]$v
  $e = [double]$want
  if ([math]::Abs($a - $e) -gt $tol) { $errs.Add("$cell got $a expected $e") }
}

# Compare every machine row, total row and anomaly delta against one expected JSON.
function Compare-Block($ws, $exp) {
  $errs = New-Object System.Collections.Generic.List[string]
  $vals = @{}
  foreach ($group in @($exp.machines, $exp.baseline)) {
    foreach ($m in @($group)) {
      $r = [int]$m.row
      $a = [string]$ws.Range("A$r").Value2
      if ($a -ne [string]$m.label) { $errs.Add("A$r label '$a' expected '$($m.label)'") }
      Compare-Cell $ws "I$r" $m.rejectRatePct $tolerance $errs $vals
      Compare-Cell $ws "J$r" $m.rejectedLossNpr $tolerance $errs $vals
      Compare-Cell $ws "K$r" $m.downtimeLossNpr $tolerance $errs $vals
      Compare-Cell $ws "L$r" $m.energyLossNpr $tolerance $errs $vals
      Compare-Cell $ws "M$r" $m.totalLossNpr $tolerance $errs $vals
      Compare-Cell $ws "F$r" $m.controllableStopMin $tolerance $errs $vals
      Compare-Cell $ws "G$r" $m.externalStopMin $tolerance $errs $vals
      Compare-Cell $ws "H$r" $m.unclassifiedStopMin $tolerance $errs $vals
    }
  }
  foreach ($t in @($exp.shiftTotal, $exp.baselineTotal)) {
    $r = [int]$t.row
    $a = [string]$ws.Range("A$r").Value2
    if ($a -ne [string]$t.label) { $errs.Add("A$r label '$a' expected '$($t.label)'") }
    Compare-Cell $ws "J$r" $t.rejectedLossNpr $tolerance $errs $vals
    Compare-Cell $ws "K$r" $t.downtimeLossNpr $tolerance $errs $vals
    Compare-Cell $ws "L$r" $t.energyLossNpr $tolerance $errs $vals
    Compare-Cell $ws "M$r" $t.totalLossNpr $tolerance $errs $vals
  }
  foreach ($key in @('extraCost', 'rejectRateDelta', 'downtimeDelta', 'outputDelta', 'outputDeltaPct')) {
    $d = $exp.anomaly.$key
    $r = [int]$d.row
    $a = [string]$ws.Range("A$r").Value2
    if ($a -ne [string]$d.label) { $errs.Add("A$r label '$a' expected '$($d.label)'") }
    Compare-Cell $ws "B$r" $d.value $tolerance $errs $vals
  }
  return @{ Errors = $errs; Values = $vals }
}

# Find the input row by its column-A label text (rows 1..30), value in column B.
function Find-InputCell($ws, [string]$needle) {
  for ($r = 1; $r -le 30; $r++) {
    $a = $ws.Range("A$r").Value2
    if (($a -is [string]) -and ($a.ToLowerInvariant().Contains($needle.ToLowerInvariant()))) {
      return @{ row = $r; cell = "B$r"; label = $a }
    }
  }
  return $null
}

# Scan a sheet's used range for error literals (both Value2 and displayed Text).
function Scan-Errors($ws, [string]$sheetName) {
  $used = $ws.UsedRange
  $r0 = [int]$used.Row
  $c0 = [int]$used.Column
  $rows = [int]$used.Rows.Count
  $cols = [int]$used.Columns.Count
  for ($i = 0; $i -lt $rows; $i++) {
    for ($j = 0; $j -lt $cols; $j++) {
      $cell = $ws.Cells.Item($r0 + $i, $c0 + $j)
      $script:scannedCells++
      $v = $cell.Value2
      $t = $cell.Text
      $hit = $false
      if ($v -is [string]) {
        foreach ($lit in $errorLiterals) {
          if ($v.StartsWith($lit)) { $hit = $true; break }
        }
      }
      if ((-not $hit) -and ($t -is [string])) {
        foreach ($lit in $errorLiterals) {
          if ($t.StartsWith($lit)) { $hit = $true; break }
        }
      }
      if ($hit) { $script:errorHits.Add("$sheetName!R$($r0 + $i)C$($c0 + $j) = '$v' / '$t'") }
    }
  }
}

# Confirm a set of cells either all changed or all stayed the same between passes.
function Check-CellDelta([hashtable]$before, [hashtable]$after, [string[]]$cells, [bool]$shouldChange, [string]$name) {
  $bad = New-Object System.Collections.Generic.List[string]
  foreach ($cell in $cells) {
    $b = $before[$cell]
    $a = $after[$cell]
    if ((Is-Blank $b) -or (Is-Blank $a) -or ($b -is [string]) -or ($a -is [string])) {
      $bad.Add("$cell missing numeric value (before '$b', after '$a')")
      continue
    }
    $diff = [math]::Abs([double]$a - [double]$b)
    if ($shouldChange -and ($diff -le $tolerance)) { $bad.Add("$cell unchanged ($b -> $a)") }
    if ((-not $shouldChange) -and ($diff -gt $tolerance)) { $bad.Add("$cell changed unexpectedly ($b -> $a)") }
  }
  if ($bad.Count -eq 0) {
    if ($shouldChange) { Pass $name ("{0}/{0} cells changed" -f $cells.Count) }
    else { Pass $name ("{0}/{0} cells unchanged" -f $cells.Count) }
  } else {
    $shown = @($bad | Select-Object -First 6) -join '; '
    Fail $name ("{0} issue(s): {1}" -f $bad.Count, $shown)
  }
}

$exitCode = 1
$excelVersion = ''
$xl = $null
$wb = $null

try {
  Say '=== Detective .xlsx edit -> recalc proof (desktop Excel COM) ==='
  if (-not (Test-Path -LiteralPath $workbookPath)) { throw "missing workbook $workbookPath - run npx vite-node scripts/detective_xlsx_proof.ts first" }
  if (-not (Test-Path -LiteralPath $expectedPath)) { throw "missing expected json $expectedPath" }
  if (-not (Test-Path -LiteralPath $editExpectedPath)) { throw "missing edit expected json $editExpectedPath" }
  $expected = Get-Content -Raw -Path $expectedPath | ConvertFrom-Json
  $editExpected = Get-Content -Raw -Path $editExpectedPath | ConvertFrom-Json
  $hashBefore = (Get-FileHash -Algorithm SHA256 -LiteralPath $workbookPath).Hash
  Say ("workbook : out/detective-proof.xlsx ({0} bytes)" -f (Get-Item -LiteralPath $workbookPath).Length)
  Say 'expected : out/detective-proof-expected.json + out/detective-proof-edit-expected.json'

  $xl = New-Object -ComObject Excel.Application
  $xl.Visible = $false
  $xl.DisplayAlerts = $false
  $xl.ScreenUpdating = $false
  $xl.EnableEvents = $false
  $xl.AutomationSecurity = 3
  $excelVersion = [string]$xl.Version
  Say ("excel    : {0}" -f $excelVersion)

  $wb = $xl.Workbooks.Open($workbookPath, 0, $false)
  $names = @($wb.Worksheets | ForEach-Object { $_.Name })
  $wantSheets = @('Shift Loss', 'Formulas & Notes')
  $sheetOk = ($names.Count -eq $wantSheets.Count) -and (($names -join '|') -eq ($wantSheets -join '|'))
  Check 'workbook opens clean in Excel (sheet names and order)' $sheetOk ("Excel {0}; sheets [{1}]" -f $excelVersion, ($names -join ', '))
  if (-not $sheetOk) { throw ("unexpected sheets [{0}]" -f ($names -join ', ')) }

  $ws = $wb.Worksheets.Item('Shift Loss')
  $wsNotes = $wb.Worksheets.Item('Formulas & Notes')

  # Force a full recalculation (formulas carry no cached values).
  $xl.CalculateFullRebuild()
  try { $xl.CalculateUntilAsyncQueriesDone() } catch { }

  # --- Locate the confirmed input cells by column-A label text (not hardcoded).
  $tariffLoc = Find-InputCell $ws 'Tariff'
  $marginLoc = Find-InputCell $ws 'Unit margin'
  $downtimeLoc = Find-InputCell $ws 'Downtime cost'
  $shiftLoc = Find-InputCell $ws 'Shift length'
  $locsOk = ($null -ne $tariffLoc) -and ($null -ne $marginLoc) -and ($null -ne $downtimeLoc) -and ($null -ne $shiftLoc)
  if (-not $locsOk) { throw 'could not locate all four confirmed input rows by column-A label' }
  $locDetail = "Tariff (NPR/kWh) -> $($tariffLoc.cell), Unit margin (NPR/unit) -> $($marginLoc.cell), Downtime cost (NPR/hr) -> $($downtimeLoc.cell), Shift length (min) -> $($shiftLoc.cell)"
  Check 'input cells located by column-A label, value in column B' $true $locDetail
  $cellsMatch = ($tariffLoc.cell -eq [string]$expected.inputCells.tariff.cell) -and
                ($marginLoc.cell -eq [string]$expected.inputCells.margin.cell) -and
                ($downtimeLoc.cell -eq [string]$expected.inputCells.downtime.cell) -and
                ($shiftLoc.cell -eq [string]$expected.inputCells.shiftLength.cell)
  Check 'located input cells match expected addresses' $cellsMatch ("tariff {0}, margin {1}, downtime {2}, shift {3}" -f $expected.inputCells.tariff.cell, $expected.inputCells.margin.cell, $expected.inputCells.downtime.cell, $expected.inputCells.shiftLength.cell)

  # --- Pass 1: original inputs (tariff 8.55, margin 12, downtime 900, shift 480).
  $inputErrs = New-Object System.Collections.Generic.List[string]
  $inputVals = @{}
  Compare-Cell $ws $tariffLoc.cell $expected.inputs.tariffNprKwh 0.000001 $inputErrs $inputVals
  Compare-Cell $ws $marginLoc.cell $expected.inputs.unitMarginNpr 0.000001 $inputErrs $inputVals
  Compare-Cell $ws $downtimeLoc.cell $expected.inputs.downtimeNprHr 0.000001 $inputErrs $inputVals
  Compare-Cell $ws $shiftLoc.cell $expected.inputs.shiftLengthMin 0.000001 $inputErrs $inputVals
  if ($inputErrs.Count -eq 0) {
    Pass 'input cells hold the expected original values' ("{0}={1}, {2}={3}, {4}={5}, {6}={7}" -f $tariffLoc.cell, (Fmt $inputVals[$tariffLoc.cell]), $marginLoc.cell, (Fmt $inputVals[$marginLoc.cell]), $downtimeLoc.cell, (Fmt $inputVals[$downtimeLoc.cell]), $shiftLoc.cell, (Fmt $inputVals[$shiftLoc.cell]))
  } else {
    Fail 'input cells hold the expected original values' (($inputErrs | Select-Object -First 4) -join '; ')
  }

  $script:cellCount = 0
  $first = Compare-Block $ws $expected
  $firstCount = $script:cellCount
  if ($first.Errors.Count -eq 0) {
    Pass 'pass 1 (original inputs): machine rows, totals and anomaly deltas match engine after CalculateFullRebuild' ("{0} formula cells compared, 0 mismatches (tolerance {1})" -f $firstCount, $tolerance)
  } else {
    $shown = @($first.Errors | Select-Object -First 8) -join '; '
    Fail 'pass 1 (original inputs): machine rows, totals and anomaly deltas match engine after CalculateFullRebuild' ("{0} mismatch(es): {1}" -f $first.Errors.Count, $shown)
  }

  # Stop columns: controllable priced, external power_cut shown but never priced.
  $sc = $expected.stopColumns
  $fStop = $ws.Range($sc.controllableCell).Value2
  $gStop = $ws.Range($sc.externalCell).Value2
  $hStop = $ws.Range($sc.unclassifiedCell).Value2
  $kStop = $ws.Range($sc.pricedDowntimeLossCell).Value2
  $stopErrs = New-Object System.Collections.Generic.List[string]
  $stopVals = @{}
  Compare-Cell $ws $sc.controllableCell $sc.controllableStopMin $tolerance $stopErrs $stopVals
  Compare-Cell $ws $sc.externalCell $sc.externalStopMin $tolerance $stopErrs $stopVals
  Compare-Cell $ws $sc.unclassifiedCell $sc.unclassifiedStopMin $tolerance $stopErrs $stopVals
  Compare-Cell $ws $sc.pricedDowntimeLossCell $sc.pricedDowntimeLossNpr $tolerance $stopErrs $stopVals
  $stopDetail = "{0}={1}, {2}={3}, {4}={5} -> {6}={7} (controllable {1} min priced; external power_cut {3} min shown, never priced)" -f $sc.controllableCell, (Fmt $fStop), $sc.externalCell, (Fmt $gStop), $sc.unclassifiedCell, (Fmt $hStop), $sc.pricedDowntimeLossCell, (Fmt $kStop)
  if ($stopErrs.Count -eq 0) { Pass 'stop columns: controllable priced, external shown but not priced' $stopDetail }
  else { Fail 'stop columns: controllable priced, external shown but not priced' (($stopErrs | Select-Object -First 4) -join '; ') }

  # Error-literal scan, pass 1.
  $script:scannedCells = 0
  $script:errorHits.Clear()
  Scan-Errors $ws 'Shift Loss'
  Scan-Errors $wsNotes 'Formulas & Notes'
  $scan1 = $script:scannedCells
  $hits1 = $script:errorHits.Count
  Check 'pass 1: no error literals after full recalc' ($hits1 -eq 0) ("{0} cells scanned in both sheets, {1} error literal(s) {2}" -f $scan1, $hits1, (($script:errorHits | Select-Object -First 4) -join '; '))

  # Print the actual recalculated values read from Excel (pass 1).
  Say ''
  Say ("RECALC PASS 1 (Excel values; inputs {0}={1}, {2}={3}, {4}={5}, {6}={7}):" -f $tariffLoc.cell, (Fmt $inputVals[$tariffLoc.cell]), $marginLoc.cell, (Fmt $inputVals[$marginLoc.cell]), $downtimeLoc.cell, (Fmt $inputVals[$downtimeLoc.cell]), $shiftLoc.cell, (Fmt $inputVals[$shiftLoc.cell]))
  foreach ($m in @($expected.machines)) {
    $r = [int]$m.row
    $line = "  row {0} {1}: I={2} J={3} K={4} L={5} M={6}" -f $r, $m.label, (Fmt $first.Values["I$r"]), (Fmt $first.Values["J$r"]), (Fmt $first.Values["K$r"]), (Fmt $first.Values["L$r"]), (Fmt $first.Values["M$r"])
    if ($null -ne $m.controllableStopMin) {
      $line += " | stops F={0} G={1} H={2}" -f (Fmt $first.Values["F$r"]), (Fmt $first.Values["G$r"]), (Fmt $first.Values["H$r"])
    }
    Say $line
  }
  $tr = [int]$expected.shiftTotal.row
  Say ("  shift total row {0}: J={1} K={2} L={3} M={4}" -f $tr, (Fmt $first.Values["J$tr"]), (Fmt $first.Values["K$tr"]), (Fmt $first.Values["L$tr"]), (Fmt $first.Values["M$tr"]))
  foreach ($m in @($expected.baseline)) {
    $r = [int]$m.row
    Say ("  baseline row {0} {1}: I={2} J={3} K={4} L={5} M={6}" -f $r, $m.label, (Fmt $first.Values["I$r"]), (Fmt $first.Values["J$r"]), (Fmt $first.Values["K$r"]), (Fmt $first.Values["L$r"]), (Fmt $first.Values["M$r"]))
  }
  $btr = [int]$expected.baselineTotal.row
  Say ("  baseline total row {0}: J={1} K={2} L={3} M={4}" -f $btr, (Fmt $first.Values["J$btr"]), (Fmt $first.Values["K$btr"]), (Fmt $first.Values["L$btr"]), (Fmt $first.Values["M$btr"]))
  Say ("  anomaly ({0}, {1}): {2} extra cost={3} | {4} reject delta={5} pp | {6} downtime delta={7} min | {8} output delta={9} units | {10} output delta={11}%" -f $expected.anomaly.kind, $expected.anomaly.machine, $expected.anomaly.extraCost.cell, (Fmt $first.Values[$expected.anomaly.extraCost.cell]), $expected.anomaly.rejectRateDelta.cell, (Fmt $first.Values[$expected.anomaly.rejectRateDelta.cell]), $expected.anomaly.downtimeDelta.cell, (Fmt $first.Values[$expected.anomaly.downtimeDelta.cell]), $expected.anomaly.outputDelta.cell, (Fmt $first.Values[$expected.anomaly.outputDelta.cell]), $expected.anomaly.outputDeltaPct.cell, (Fmt $first.Values[$expected.anomaly.outputDeltaPct.cell]))
  Say ''

  # --- Edit scenario: unit margin 12->15 (B14) and tariff 8.55->9 (B13).
  $marginEdit = $null
  $tariffEdit = $null
  foreach ($e in @($editExpected.edits)) {
    if ($e.cell -eq $marginLoc.cell) { $marginEdit = $e }
    if ($e.cell -eq $tariffLoc.cell) { $tariffEdit = $e }
  }
  if (($null -eq $marginEdit) -or ($null -eq $tariffEdit)) {
    throw ("edit-expected edits do not match the located input cells ({0}, {1})" -f $marginLoc.cell, $tariffLoc.cell)
  }
  $ws.Range($marginLoc.cell).Value2 = [double]$marginEdit.to
  $ws.Range($tariffLoc.cell).Value2 = [double]$tariffEdit.to
  $marginAfterSet = $ws.Range($marginLoc.cell).Value2
  $tariffAfterSet = $ws.Range($tariffLoc.cell).Value2
  $setOk = ([math]::Abs([double]$marginAfterSet - [double]$marginEdit.to) -le 0.000001) -and ([math]::Abs([double]$tariffAfterSet - [double]$tariffEdit.to) -le 0.000001)
  Check 'edit: input cells updated in the open workbook' $setOk ("{0} {1} -> {2} (read back {3}); {4} {5} -> {6} (read back {7})" -f $marginLoc.cell, (Fmt $marginEdit.from), (Fmt $marginEdit.to), (Fmt $marginAfterSet), $tariffLoc.cell, (Fmt $tariffEdit.from), (Fmt $tariffEdit.to), (Fmt $tariffAfterSet))

  $xl.CalculateFullRebuild()
  try { $xl.CalculateUntilAsyncQueriesDone() } catch { }

  # Pass 2: compare against the edited-inputs engine values.
  $script:cellCount = 0
  $second = Compare-Block $ws $editExpected
  $secondCount = $script:cellCount
  if ($second.Errors.Count -eq 0) {
    Pass 'edit -> full rebuild: machine rows, totals and anomaly deltas match engine for edited inputs' ("{0} formula cells compared, 0 mismatches (tolerance {1})" -f $secondCount, $tolerance)
  } else {
    $shown = @($second.Errors | Select-Object -First 8) -join '; '
    Fail 'edit -> full rebuild: machine rows, totals and anomaly deltas match engine for edited inputs' ("{0} mismatch(es): {1}" -f $second.Errors.Count, $shown)
  }

  # Confirm values actually changed / stayed the same across the edit -> recalc.
  Check-CellDelta $first.Values $second.Values @($editExpected.mustChange) $true 'edit -> recalc: dependent cells (rejected loss, energy, total, extra cost) changed'
  Check-CellDelta $first.Values $second.Values @($editExpected.mustStaySame) $false 'edit -> recalc: input-independent cells (reject rate, downtime loss, metric deltas) unchanged'

  # Error-literal scan, pass 2 (after edit).
  $script:scannedCells = 0
  $script:errorHits.Clear()
  Scan-Errors $ws 'Shift Loss'
  Scan-Errors $wsNotes 'Formulas & Notes'
  $scan2 = $script:scannedCells
  $hits2 = $script:errorHits.Count
  Check 'edit -> full rebuild: no error literals' ($hits2 -eq 0) ("{0} cells scanned in both sheets, {1} error literal(s) {2}" -f $scan2, $hits2, (($script:errorHits | Select-Object -First 4) -join '; '))

  # Print the actual before -> after values read from Excel.
  Say ''
  Say ("CHANGED CELLS after editing {0} {1} -> {2} and {3} {4} -> {5} (pass 1 -> pass 2, Excel values):" -f $marginLoc.cell, (Fmt $marginEdit.from), (Fmt $marginEdit.to), $tariffLoc.cell, (Fmt $tariffEdit.from), (Fmt $tariffEdit.to))
  foreach ($m in @($editExpected.machines)) {
    $r = [int]$m.row
    Say ("  current row {0} {1}: J{0} {2} -> {3} | L{0} {4} -> {5} | M{0} {6} -> {7}" -f $r, $m.label, (Fmt $first.Values["J$r"]), (Fmt $second.Values["J$r"]), (Fmt $first.Values["L$r"]), (Fmt $second.Values["L$r"]), (Fmt $first.Values["M$r"]), (Fmt $second.Values["M$r"]))
  }
  $tr2 = [int]$editExpected.shiftTotal.row
  Say ("  shift total row {0}: J{0} {1} -> {2} | L{0} {3} -> {4} | M{0} {5} -> {6}" -f $tr2, (Fmt $first.Values["J$tr2"]), (Fmt $second.Values["J$tr2"]), (Fmt $first.Values["L$tr2"]), (Fmt $second.Values["L$tr2"]), (Fmt $first.Values["M$tr2"]), (Fmt $second.Values["M$tr2"]))
  foreach ($m in @($editExpected.baseline)) {
    $r = [int]$m.row
    Say ("  baseline row {0} {1}: J{0} {2} -> {3} | L{0} {4} -> {5} | M{0} {6} -> {7}" -f $r, $m.label, (Fmt $first.Values["J$r"]), (Fmt $second.Values["J$r"]), (Fmt $first.Values["L$r"]), (Fmt $second.Values["L$r"]), (Fmt $first.Values["M$r"]), (Fmt $second.Values["M$r"]))
  }
  $btr2 = [int]$editExpected.baselineTotal.row
  Say ("  baseline total row {0}: J{0} {1} -> {2} | L{0} {3} -> {4} | M{0} {5} -> {6}" -f $btr2, (Fmt $first.Values["J$btr2"]), (Fmt $second.Values["J$btr2"]), (Fmt $first.Values["L$btr2"]), (Fmt $second.Values["L$btr2"]), (Fmt $first.Values["M$btr2"]), (Fmt $second.Values["M$btr2"]))
  $ec = [string]$editExpected.anomaly.extraCost.cell
  Say ("  anomaly extra cost {0}: {1} -> {2} (reject delta {3} unchanged {4}, downtime delta {5} unchanged {6}, output delta {7} unchanged {8}, output delta % {9} unchanged {10})" -f $ec, (Fmt $first.Values[$ec]), (Fmt $second.Values[$ec]), $editExpected.anomaly.rejectRateDelta.cell, (Fmt $second.Values[$editExpected.anomaly.rejectRateDelta.cell]), $editExpected.anomaly.downtimeDelta.cell, (Fmt $second.Values[$editExpected.anomaly.downtimeDelta.cell]), $editExpected.anomaly.outputDelta.cell, (Fmt $second.Values[$editExpected.anomaly.outputDelta.cell]), $editExpected.anomaly.outputDeltaPct.cell, (Fmt $second.Values[$editExpected.anomaly.outputDeltaPct.cell]))
  Say ''
} catch {
  $script:failed++
  $msg = $_.Exception.Message
  Say ("FAIL  script error -- {0}" -f $msg)
  $script:failures.Add("script error :: $msg")
} finally {
  if ($null -ne $wb) {
    try { $wb.Close($false) } catch { }
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) } catch { }
    $wb = $null
  }
  if ($null -ne $xl) {
    try { $xl.Quit() } catch { }
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) } catch { }
    $xl = $null
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}

# Confirm the workbook on disk was not modified (closed without saving).
if (Test-Path -LiteralPath $workbookPath) {
  $hashAfter = (Get-FileHash -Algorithm SHA256 -LiteralPath $workbookPath).Hash
  if ($null -ne $hashBefore) {
    Check 'workbook closed without saving (file hash unchanged)' ($hashBefore -eq $hashAfter) ("sha256 {0}" -f $hashAfter)
  }
}

Say ''
if ($script:failed -gt 0) {
  Say ("VERIFY FAILED ({0} check(s) failed, {1} passed):" -f $script:failed, $script:passed)
  foreach ($f in $script:failures) { Say (" - {0}" -f $f) }
  $exitCode = 1
} else {
  Say ("VERIFY PASSED: {0} checks passed in Excel {1} -- workbook opens clean, edit -> full recalc matches the deterministic engine for edited inputs, 0 error literals." -f $script:passed, $excelVersion)
  $exitCode = 0
}

try {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllLines($logPath, $script:log, $utf8NoBom)
} catch {
  Write-Host ("WARN could not write {0}: {1}" -f $logPath, $_.Exception.Message)
}
exit $exitCode
