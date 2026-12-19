"""Generate the golden Excel template for Paper Twin (Sheet-Engine v2).

Run:  .venv/Scripts/python.exe scripts/generate_template.py
Output: templates/golden-template.xlsx

The template carries every style, formula, validation and conditional format.
The web app patches only values into it with JSZip, so the workbook can never
drift from the verified layout. Formulas use Excel 2007-safe functions only.
Palette: Vellum & Graphite (aligned with DESIGN.md).
"""

from __future__ import annotations

import os
import re
import zipfile
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.formatting.rule import ColorScaleRule, FormulaRule
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter
from openpyxl.chart import BarChart, DoughnutChart, Reference
from openpyxl.chart.axis import ChartLines
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.series import DataPoint
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.chart.layout import Layout, ManualLayout
from openpyxl.workbook.defined_name import DefinedName

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "templates", "golden-template.xlsx")

# Vellum & Graphite Palette (DESIGN.md)
INK = "16181D"
CONSOLE = "181B20"
CHARCOAL = "262A33"
COBALT = "1D4ED8"
VERMILION = "DC2626"
AMBER = "D97706"
FOREST = "15803D"
TEXT = "FAF8F3"
MUTED = "5B616E"

INPUT_FILL = PatternFill("solid", fgColor="FEF3C7")
STRESS_FILL = PatternFill("solid", fgColor="FDE68A")
FORMULA_FILL = PatternFill("solid", fgColor="EFF6FF")
HEADER_FILL = PatternFill("solid", fgColor=CONSOLE)
SUBHEADER_FILL = PatternFill("solid", fgColor=CHARCOAL)
TERMINAL_FILL = PatternFill("solid", fgColor="ECFDF5")
NOTE_FILL = PatternFill("solid", fgColor="F4F0E8")
SURFACE_FILL = PatternFill("solid", fgColor="FAF8F3")
WELL_FILL = PatternFill("solid", fgColor="EBE5D9")
TITLE_FILL = PatternFill("solid", fgColor=INK)

THIN = Side(style="thin", color="D7D0C3")
STRONG = Side(style="thin", color="B5AD9E")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
BORDER_STRONG = Border(left=STRONG, right=STRONG, top=STRONG, bottom=STRONG)
BOTTOM = Border(bottom=THIN)
NO_BORDER = Border()

NUM_FMT_1 = "0.0"
NUM_FMT_0 = "#,##0"
NUM_FMT_2 = "#,##0.0"


FIXED_ZIP_DATE = (2026, 1, 1, 0, 0, 0)
FIXED_TIMESTAMP = "2026-01-01T00:00:00Z"


def pin_template_metadata(path):
    """openpyxl stamps core.xml and every ZIP entry with 'now' on each save.
    Pin both so template rebuilds are byte-identical; export.ts uses the same
    fixed date for the exported workbook."""
    tmp = path + ".tmp"
    with zipfile.ZipFile(path, "r") as src, zipfile.ZipFile(tmp, "w") as dst:
        for info in src.infolist():
            info.date_time = FIXED_ZIP_DATE
            data = src.read(info.filename)
            if info.filename == "docProps/core.xml":
                text = data.decode("utf-8")
                for tag in ("created", "modified"):
                    text = re.sub(
                        rf"(<dcterms:{tag}\b[^>]*>)[^<]*(</dcterms:{tag}>)",
                        rf"\g<1>{FIXED_TIMESTAMP}\g<2>",
                        text,
                    )
                data = text.encode("utf-8")
            dst.writestr(info, data)
    os.replace(tmp, path)


def font(size=10, bold=False, color=INK, name="Arial", italic=False):
    return Font(name=name, size=size, bold=bold, color=color, italic=italic)


def gridline_props():
    g = GraphicalProperties()
    g.line.solidFill = "E5E0D6"
    g.line.width = 6350
    return ChartLines(spPr=g)


def fill_cell(ws, ref, value=None, *, font_obj=None, fill=None, align=None,
              border=None, numfmt=None):
    c = ws[ref]
    if value is not None:
        c.value = value
    if font_obj:
        c.font = font_obj
    if fill:
        c.fill = fill
    if align:
        c.alignment = align
    if border:
        c.border = border
    if numfmt:
        c.number_format = numfmt
    return c


def merge_put(ws, rng, value, *, font_obj=None, fill=None, align=None, border=None):
    ws.merge_cells(rng)
    first = rng.split(":")[0]
    c = ws[first]
    c.value = value
    if font_obj:
        c.font = font_obj
    if fill:
        c.fill = fill
    if align:
        c.alignment = align
    if fill or border:
        for row in ws[rng]:
            for cell in row:
                if fill:
                    cell.fill = fill
                if border:
                    cell.border = border


# ---------------------------------------------------------------------------
# Read Me
# ---------------------------------------------------------------------------

def build_readme(ws):
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = INK
    widths = {"A": 26, "B": 24, "C": 22, "D": 20, "E": 16, "F": 16, "G": 16, "H": 16}
    for col, w in widths.items():
        ws.column_dimensions[col].width = w

    for row in range(1, 42):
        ws.row_dimensions[row].height = 19

    merge_put(ws, "A1:H1", "PAPER TWIN", font_obj=font(26, True, TEXT), fill=TITLE_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[1].height = 46
    # Honest cover line (B3/B8/B9/B13 stay untouched for the COM checks).
    merge_put(ws, "A2:H2", "Sample plant data · edit every number · sources inside  ·  Sheet-Engine v2: sketch -> walkable twin -> live NPR/hr burn",
              font_obj=font(11, False, INK), fill=WELL_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1, shrink_to_fit=True), border=BOTTOM)
    ws.row_dimensions[2].height = 26

    ws["A3"].value = "CARTRIDGE"
    ws["A3"].font = font(9, True, MUTED)
    ws["A3"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws["A3"].fill = SURFACE_FILL
    ws["B3"].value = "PAPER TWIN CARTRIDGE"
    ws["B3"].font = font(16, True, INK)
    ws["B3"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.merge_cells("B3:H3")
    for cell in ws["B3:H3"][0]:
        cell.fill = SURFACE_FILL
    ws.row_dimensions[3].height = 28

    ws["A4"].value = "SOURCE / COMPILE"
    ws["A4"].font = font(8, True, MUTED)
    ws["A4"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws["A4"].fill = SURFACE_FILL
    ws["A4"].border = BOTTOM
    ws["B4"].value = "preset · compiled in the browser"
    ws["B4"].font = font(10, False, MUTED)
    ws["B4"].alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.merge_cells("B4:H4")
    for cell in ws["B4:H4"][0]:
        cell.fill = SURFACE_FILL
        cell.border = BOTTOM
    ws.row_dimensions[4].height = 20

    ws.row_dimensions[5].height = 10

    # Live headlines (B8:B13 preserved for verify_xlsx.ps1 & verify_e2e_xlsx.ps1)
    merge_put(ws, "A6:H6", "LIVE HEADLINES  (recalculated by Excel from Data)", font_obj=font(10, True, TEXT),
              fill=SUBHEADER_FILL, align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[6].height = 23
    ws.row_dimensions[7].height = 6
    headlines = [
        ("Worst offender", "=Data!$T$14", None, VERMILION),
        ("Worst burn (NPR/hr)", "=Data!$T$16", NUM_FMT_0, VERMILION),
        ("Total burn (NPR/hr)", "=Data!$T$17", NUM_FMT_0, COBALT),
        ("Peak risk (0-100)", "=Data!$T$18", NUM_FMT_1, VERMILION),
        ("Active assets", "=Data!$T$11", "0", FOREST),
        ("Triage playbook", "=Data!$T$21", None, FOREST),
    ]
    r = 8
    for label, formula, fmt, val_color in headlines:
        ws.row_dimensions[r].height = 22
        c_lbl = ws.cell(row=r, column=1, value=label)
        c_lbl.font = font(10, True, INK)
        c_lbl.fill = NOTE_FILL
        c_lbl.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        c_lbl.border = BORDER

        c_val = ws.cell(row=r, column=2, value=formula)
        c_val.font = font(11, True, val_color)
        c_val.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        if fmt:
            c_val.number_format = fmt
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=8)
        for col_idx in range(2, 9):
            cell = ws.cell(row=r, column=col_idx)
            cell.fill = TERMINAL_FILL if val_color == FOREST else SURFACE_FILL
            cell.border = BORDER
        r += 1

    r += 1
    merge_put(ws, f"A{r}:H{r}", "WHAT'S INSIDE", font_obj=font(10, True, TEXT),
              fill=SUBHEADER_FILL, align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[r].height = 23
    r += 1
    sheets = [
        ("Dashboard", "One-screen shift view: 6 live KPIs, 3 native Excel charts (burn by machine, burn split, risk index) and an IF-EVERY-ROW-GETS-ITS-FIX block. Opens first."),
        ("Data", "40 machine rows: amber inputs, formula-driven Risk, Stress Load/Temp, NPR/hr burn, rail triage T and playbook. Columns U:AE mirror the apply-fix playbook as formulas."),
        ("Map", "The 18x18 tile map. Border is locked to 99. 0 = concrete floor, 99 = basalt wall, 1-40 = machine ID. Matches web twin."),
        ("Path", "100 camera rail steps: X, Y, yaw (radians). Step i maps to Path T = i/99*100. Every point keeps >= 0.35 clearance."),
    ]
    for name, desc in sheets:
        c_name = ws.cell(row=r, column=1, value=name)
        c_name.font = font(10, True, COBALT)
        c_name.fill = SURFACE_FILL
        c_name.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        c_name.border = BOTTOM
        c_desc = ws.cell(row=r, column=2, value=desc)
        c_desc.font = font(10, False, INK)
        c_desc.alignment = Alignment(wrap_text=True, vertical="center")
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=8)
        for col_idx in range(2, 9):
            cell = ws.cell(row=r, column=col_idx)
            cell.fill = SURFACE_FILL
            cell.border = BOTTOM
        ws.row_dimensions[r].height = 30
        r += 1

    r += 1
    merge_put(ws, f"A{r}:H{r}", "HOW NPR/HR BURN IS CALCULATED  (edit the stress index at Data!T10)", font_obj=font(10, True, TEXT),
              fill=SUBHEADER_FILL, align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[r].height = 23
    r += 1
    bullets = [
        "Stress load = clamp(Load x Stress/100, 0, 100)      Stress temp = clamp(Temp + (Stress - 100) x 0.55, -25, 140)",
        "Risk = 100 x (0.4 x StressLoad/100 + 0.3 x clamp(Scrap,0,100)/100 + 0.3 x clamp((StressTemp - 25)/75, 0, 1))",
        "Burn NPR/hr = kW x Tariff + Scrap/100 x Units/hr x Margin + Risk/100 x Downtime",
        "Inactive rows (Active = 0) contribute zero risk and zero burn. All assumptions sit in Data!S6:T10.",
    ]
    for text in bullets:
        c = ws.cell(row=r, column=1, value=text)
        c.font = font(10, False, INK)
        c.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=8)
        for col_idx in range(1, 9):
            cell = ws.cell(row=r, column=col_idx)
            cell.fill = NOTE_FILL
            cell.border = BOTTOM
        ws.row_dimensions[r].height = 21
        r += 1

    r += 1
    merge_put(ws, f"A{r}:H{r}", "3-MINUTE DEMO PATH", font_obj=font(10, True, TEXT),
              fill=SUBHEADER_FILL, align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[r].height = 23
    r += 1
    steps = [
        "1. Draw the A4 card: black walls, red bottleneck blobs, blue machines. Photo the full card.",
        "2. In Paper Twin Studio: capture -> drag 4 corners -> Build twin. Under 15 s, fully offline.",
        "3. Drop the messy CSV: worst offender, NPR/hr burn, triage playbook and rail pointer update.",
        "4. Export .xlsx -> this workbook opens clean on the Dashboard. Edit amber cells on Data and watch charts move.",
    ]
    for text in steps:
        c = ws.cell(row=r, column=1, value=text)
        c.font = font(10, False, INK)
        c.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=8)
        for col_idx in range(1, 9):
            cell = ws.cell(row=r, column=col_idx)
            cell.fill = SURFACE_FILL
            cell.border = BOTTOM
        ws.row_dimensions[r].height = 21
        r += 1

    r += 1
    ws.row_dimensions[r].height = 20
    ws.cell(row=r, column=1, value="COLOR & RISK LEGEND").font = font(9, True, MUTED)
    legend = [
        ("Input (edit me)", INPUT_FILL, INK),
        ("Formula (locked)", FORMULA_FILL, COBALT),
        ("Live result", TERMINAL_FILL, FOREST),
        ("Vellum note", NOTE_FILL, MUTED),
        ("Risk: Low (<45)", PatternFill("solid", fgColor=FOREST), "FFFFFF"),
        ("Risk: Mid (45-64)", PatternFill("solid", fgColor=AMBER), "FFFFFF"),
        ("Risk: High (>=65)", PatternFill("solid", fgColor=VERMILION), "FFFFFF"),
    ]
    ws.row_dimensions[r + 1].height = 24
    for idx, (text, fl, color) in enumerate(legend, start=1):
        c = ws.cell(row=r + 1, column=idx, value=text)
        c.font = font(9, True, color)
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.fill = fl
        c.border = BORDER

    ws.print_area = f"A1:H{r + 2}"
    ws.page_setup.orientation = "portrait"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------

DATA_HEADERS = [
    ("A", "ID", 5),
    ("B", "Machine", 24),
    ("C", "Zone", 14),
    ("D", "Load %", 9),
    ("E", "Temp °C", 9),
    ("F", "Scrap %", 9),
    ("G", "Power kW", 9),
    ("H", "Active", 8),
    ("I", "Risk 0-100", 11),
    ("J", "Stress Load %", 11),
    ("K", "Stress Temp °C", 11),
    ("L", "Burn NPR/hr", 13),
    ("M", "Rail T", 8),
    ("N", "Energy NPR/hr", 13),
    ("O", "Scrap Loss NPR/hr", 14),
    ("P", "Risk Cost NPR/hr", 13),
    ("Q", "Playbook Seed (<=64 chars)", 62),
]


def build_data(ws):
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = AMBER
    for col, _, w in DATA_HEADERS:
        ws.column_dimensions[col].width = w
    ws.column_dimensions["R"].width = 2.5
    ws.column_dimensions["S"].width = 22
    ws.column_dimensions["T"].width = 46

    merge_put(ws, "A1:Q1", "PLANT DATA  ·  40 MACHINE ROWS", font_obj=font(20, True, TEXT), fill=TITLE_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[1].height = 38
    merge_put(ws, "A2:Q2", "Amber cells are inputs. Blue cells are Excel-2007-safe formulas. Change any amber cell or the stress index at T10 and every figure re-prices.",
              font_obj=font(10, False, INK), fill=WELL_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1), border=BOTTOM)
    ws.row_dimensions[2].height = 23
    ws.row_dimensions[3].height = 6
    ws["A4"] = "Rows 6-45 are patched from the Paper Twin cartridge. Keep the row order; edit values, not formulas."
    ws["A4"].font = font(9, False, MUTED)
    ws.merge_cells("A4:Q4")
    ws.row_dimensions[4].height = 17

    # Header row 5
    for col, label, _ in DATA_HEADERS:
        c = ws[f"{col}5"]
        c.value = label
        c.font = font(10, True, TEXT)
        c.fill = HEADER_FILL
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = BORDER_STRONG
    ws.row_dimensions[5].height = 32

    input_cols = {"D", "E", "F", "G", "H", "M"}
    formula_cols = {"I", "J", "K", "L", "N", "O", "P"}
    center_cols = {"A", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P"}

    for r in range(6, 46):
        ws.row_dimensions[r].height = 19
        ws[f"A{r}"] = r - 5
        ws[f"B{r}"] = f"Machine {r - 5}"
        ws[f"C{r}"] = "Zone"
        ws[f"D{r}"] = 0
        ws[f"E{r}"] = 25
        ws[f"F{r}"] = 0
        ws[f"G{r}"] = 0
        ws[f"H{r}"] = 0
        ws[f"M{r}"] = 0
        ws[f"Q{r}"] = ""
        # Stress load (J): clamp(load * stress/100, 0, 100)
        ws[f"J{r}"] = f"=MIN(100,MAX(0,D{r}*$T$10/100))"
        # Stress temp (K): clamp(temp + (stress-100)*0.55, -25, 140)
        ws[f"K{r}"] = f"=MIN(140,MAX(-25,E{r}+($T$10-100)*0.55))"
        # Risk (I): inactive -> 0
        ws[f"I{r}"] = (
            f"=IF($H{r}=0,0,ROUND(100*(0.4*(J{r}/100)+0.3*(MIN(100,MAX(0,F{r}))/100)"
            f"+0.3*MIN(1,MAX(0,(K{r}-25)/75))),1))"
        )
        # Energy (N)
        ws[f"N{r}"] = f"=IF($H{r}=0,0,ROUND(G{r}*$T$7,0))"
        # Scrap loss (O)
        ws[f"O{r}"] = f"=IF($H{r}=0,0,ROUND(MIN(100,MAX(0,F{r}))/100*$T$8*$T$9,0))"
        # Risk cost (P)
        ws[f"P{r}"] = f"=IF($H{r}=0,0,ROUND(I{r}/100*$T$6,0))"
        # Burn (L)
        ws[f"L{r}"] = f"=IF($H{r}=0,0,ROUND(N{r}+O{r}+P{r},0))"
        for col, _, _ in DATA_HEADERS:
            c = ws[f"{col}{r}"]
            c.font = font(10, col in ("B", "L"), INK)
            c.border = BOTTOM
            if col in input_cols:
                c.fill = INPUT_FILL
            elif col in formula_cols:
                c.fill = FORMULA_FILL
            else:
                c.fill = SURFACE_FILL
            if col in center_cols:
                c.alignment = Alignment(horizontal="center", vertical="center")
            else:
                c.alignment = Alignment(horizontal="left", vertical="center", indent=1 if col == "B" else 0)
            if col in ("D", "E", "F", "G", "I", "J", "K"):
                c.number_format = NUM_FMT_1
            elif col in ("L", "N", "O", "P"):
                c.number_format = NUM_FMT_0
            elif col in ("M", "H"):
                c.number_format = "0"

    # Apply-fix helper columns U..AE: a formula mirror of the in-app playbook
    # (previewPlaybook in src/ui/shift-lab.ts). Read-only; feeds the Dashboard
    # "IF EVERY ROW GETS ITS FIX" block. Load<=68, temp 58-62, scrap 1.0-1.4,
    # kW x0.85 when a row changed, idle rows revived (active -> 1).
    fix_headers = [
        ("U", "Fix Load %", 10),
        ("V", "Fix Temp °C", 10),
        ("W", "Fix Scrap %", 10),
        ("X", "Fix kW", 9),
        ("Y", "Fix Stress Load", 11),
        ("Z", "Fix Stress Temp", 11),
        ("AA", "Fix Risk 0-100", 11),
        ("AB", "Fix Energy", 12),
        ("AC", "Fix Scrap Loss", 13),
        ("AD", "Fix Risk Cost", 12),
        ("AE", "Fix Burn NPR/hr", 13),
    ]
    merge_put(ws, "U4:AE4",
              "APPLY-FIX MIRROR  ·  formula copy of the in-app playbook (read-only; placeholder rows gated to zero)",
              font_obj=font(9, False, MUTED), fill=WELL_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1))
    for col, label, width in fix_headers:
        ws.column_dimensions[col].width = width
        c = ws[f"{col}5"]
        c.value = label
        c.font = font(9, True, INK)
        c.fill = NOTE_FILL
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = BORDER_STRONG
    for r in range(6, 46):
        dead = f"AND($H{r}=0,D{r}=0,F{r}=0,G{r}=0)"
        ws[f"U{r}"] = f"=IF(D{r}>68,68,D{r})"
        ws[f"V{r}"] = f"=IF(E{r}>64,58+MOD($A{r},3)*2,E{r})"
        ws[f"W{r}"] = f"=IF(F{r}>1.6,1+MOD($A{r},3)*0.2,F{r})"
        ws[f"X{r}"] = f"=IF(OR($H{r}=0,D{r}>68,E{r}>64,F{r}>1.6),IF(G{r}>20,MAX(20,ROUND(G{r}*0.85,0)),G{r}),G{r})"
        ws[f"Y{r}"] = f"=MIN(100,MAX(0,U{r}*$T$10/100))"
        ws[f"Z{r}"] = f"=MIN(140,MAX(-25,V{r}+($T$10-100)*0.55))"
        ws[f"AA{r}"] = f"=IF({dead},0,ROUND(100*(0.4*(Y{r}/100)+0.3*(MIN(100,MAX(0,W{r}))/100)+0.3*MIN(1,MAX(0,(Z{r}-25)/75))),1))"
        ws[f"AB{r}"] = f"=IF({dead},0,ROUND(X{r}*$T$7,0))"
        ws[f"AC{r}"] = f"=IF({dead},0,ROUND(MIN(100,MAX(0,W{r}))/100*$T$8*$T$9,0))"
        ws[f"AD{r}"] = f"=IF({dead},0,ROUND(AA{r}/100*$T$6,0))"
        ws[f"AE{r}"] = f"=AB{r}+AC{r}+AD{r}"
        for col, _, _ in fix_headers:
            c = ws[f"{col}{r}"]
            c.font = font(9, col in ("AA", "AE"), INK if col == "AE" else MUTED)
            c.fill = FORMULA_FILL if col in ("AA", "AB", "AC", "AD", "AE") else NOTE_FILL
            c.border = BOTTOM
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.number_format = NUM_FMT_1 if col in ("U", "V", "W", "X", "Y", "Z", "AA") else NUM_FMT_0

    # Parameters block S5:T11
    merge_put(ws, "S5:T5", "SCENARIO PARAMETERS", font_obj=font(10, True, TEXT), fill=HEADER_FILL,
              align=Alignment(horizontal="center", vertical="center"), border=BORDER_STRONG)
    params = [
        ("Downtime NPR/hr", 2500, "T6", "#,##0"),
        ("Tariff NPR/kWh", 12.5, "T7", "0.00"),
        ("Units per hour", 600, "T8", "#,##0"),
        ("Margin NPR/unit", 18, "T9", "0.00"),
        ("Stress index %", 100, "T10", "0"),
        ("Active assets", "=COUNTIF($H$6:$H$45,1)", "T11", "0"),
    ]
    for i, (label, value, ref, fmt) in enumerate(params):
        r = 6 + i
        lc = ws[f"S{r}"]
        lc.value = label
        lc.font = font(10, False, INK)
        lc.fill = NOTE_FILL
        lc.border = BORDER
        lc.alignment = Alignment(vertical="center", indent=1)
        vc = ws[ref]
        vc.value = value
        vc.number_format = fmt
        vc.border = BORDER
        vc.alignment = Alignment(horizontal="center", vertical="center")
        if label == "Stress index %":
            vc.font = font(11, True, INK)
            vc.fill = STRESS_FILL
        elif label == "Active assets":
            vc.font = font(10, True, FOREST)
            vc.fill = TERMINAL_FILL
        else:
            vc.font = font(10, True, INK)
            vc.fill = INPUT_FILL

    merge_put(ws, "S13:T13", "SHIFT SUMMARY", font_obj=font(10, True, TEXT), fill=HEADER_FILL,
              align=Alignment(horizontal="center", vertical="center"), border=BORDER_STRONG)
    summary = [
        ("S14", "T14", "Worst offender", '=IF(MAX($L$6:$L$45)=0,"No active assets",INDEX($B$6:$B$45,MATCH(MAX($L$6:$L$45),$L$6:$L$45,0)))', None, VERMILION),
        ("S15", "T15", "Worst asset ID", '=IF(MAX($L$6:$L$45)=0,"",INDEX($A$6:$A$45,MATCH(MAX($L$6:$L$45),$L$6:$L$45,0)))', "0", INK),
        ("S16", "T16", "Worst burn NPR/hr", "=MAX($L$6:$L$45)", NUM_FMT_0, VERMILION),
        ("S17", "T17", "Total burn NPR/hr", "=SUM($L$6:$L$45)", NUM_FMT_0, COBALT),
        ("S18", "T18", "Peak risk", "=MAX($I$6:$I$45)", NUM_FMT_1, VERMILION),
        ("S19", "T19", "Active load kW", "=SUMIF($H$6:$H$45,1,$G$6:$G$45)", NUM_FMT_1, INK),
        ("S20", "T20", "Highest-risk asset", '=IF(MAX($I$6:$I$45)=0,"-",INDEX($B$6:$B$45,MATCH(MAX($I$6:$I$45),$I$6:$I$45,0)))', None, INK),
        ("S21", "T21", "Triage playbook", '=IF($T$14="No active assets","-",INDEX($Q$6:$Q$45,MATCH(MAX($L$6:$L$45),$L$6:$L$45,0)))', None, FOREST),
        ("S22", "T22", "Compiled from", "", None, MUTED),
    ]
    for lref, vref, label, formula, fmt, val_color in summary:
        ws[lref] = label
        ws[lref].font = font(9, False, INK)
        ws[lref].fill = NOTE_FILL
        ws[lref].border = BORDER
        ws[lref].alignment = Alignment(vertical="center", indent=1)
        ws[vref] = formula
        ws[vref].font = font(10, bool(formula), val_color)
        ws[vref].border = BORDER
        ws[vref].alignment = Alignment(horizontal="left", vertical="center", indent=1, wrap_text=True)
        if fmt:
            ws[vref].number_format = fmt
        if vref == "T21":
            ws[vref].fill = TERMINAL_FILL
        elif formula:
            ws[vref].fill = SURFACE_FILL
        else:
            ws[vref].fill = WELL_FILL
    ws.row_dimensions[21].height = 28
    ws.row_dimensions[22].height = 22

    notes = [
        (24, "HOW TO READ THE ROW"),
        (25, "Risk blends load, scrap and temperature. Burn converts risk into lost NPR per hour."),
        (26, "Burn = energy + scrap loss + risk x downtime."),
        (27, "Rail T is 0-100 along the camera path. Step = ROUND(T/100*99), row = step + 2 on Path."),
        (28, "Press for the demo: raise Stress to 115 (peak rush) or drop to 70 (off-shift)."),
    ]
    for r, text in notes:
        c = ws.cell(row=r, column=19, value=text)
        c.font = font(9, r == 24, COBALT if r == 24 else MUTED)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        ws.merge_cells(start_row=r, start_column=19, end_row=r, end_column=20)
        ws.row_dimensions[r].height = 24 if r != 24 else 19

    # Conditional formatting:
    # 1) Mute inactive rows (Active = 0) across A6:Q45 so open slots recede cleanly.
    muted_fill = PatternFill("solid", bgColor="F4F0E8")
    muted_font = Font(color="9CA3AF")
    ws.conditional_formatting.add(
        "A6:Q45",
        FormulaRule(formula=["$H6=0"], fill=muted_fill, font=muted_font, stopIfTrue=True),
    )
    # 2) Risk heat (soft semantic ramp readable under carbon ink)
    ws.conditional_formatting.add(
        "I6:I45",
        ColorScaleRule(start_type="num", start_value=0, start_color="DCFCE7",
                       mid_type="num", mid_value=50, mid_color="FDE68A",
                       end_type="num", end_value=85, end_color="FCA5A5"),
    )
    # 3) Burn heat
    ws.conditional_formatting.add(
        "L6:L45",
        ColorScaleRule(start_type="num", start_value=0, start_color="FAF8F3",
                       end_type="max", end_color="FDBA74"),
    )

    # Data validation
    dv_active = DataValidation(type="list", formula1='"0,1"', allow_blank=False, showErrorMessage=True,
                               errorTitle="Active is 0 or 1", error="Use 1 for running, 0 for offline.")
    dv_load = DataValidation(type="decimal", operator="between", formula1="0", formula2="100", allow_blank=False,
                             showErrorMessage=True, errorTitle="Load 0-100", error="Load % must sit between 0 and 100.")
    dv_scrap = DataValidation(type="decimal", operator="between", formula1="0", formula2="100", allow_blank=False,
                              showErrorMessage=True, errorTitle="Scrap 0-100", error="Scrap % must sit between 0 and 100.")
    dv_temp = DataValidation(type="decimal", operator="between", formula1="-25", formula2="140", allow_blank=False,
                             showErrorMessage=True, errorTitle="Temp -25 to 140", error="Temperature must sit between -25 and 140 C.")
    dv_kw = DataValidation(type="decimal", operator="between", formula1="0", formula2="500", allow_blank=False,
                           showErrorMessage=True, errorTitle="Power 0-500 kW", error="Power must sit between 0 and 500 kW.")
    dv_stress = DataValidation(type="decimal", operator="between", formula1="50", formula2="140", allow_blank=False,
                               showErrorMessage=True, errorTitle="Stress 50-140", error="Try a stress index between 50 and 140.")
    for dv in (dv_active, dv_load, dv_scrap, dv_temp, dv_kw, dv_stress):
        ws.add_data_validation(dv)
    dv_active.add("H6:H45")
    dv_load.add("D6:D45")
    dv_scrap.add("F6:F45")
    dv_temp.add("E6:E45")
    dv_kw.add("G6:G45")
    dv_stress.add("T10")

    # Freeze the five-row masthead and the ID/Machine columns so the apply-fix
    # mirror (U:AE) can be scrolled without losing row context.
    ws.freeze_panes = "C6"
    ws.sheet_view.zoomScale = 90
    ws.print_title_rows = "5:5"
    ws.print_area = "A1:T45"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


# ---------------------------------------------------------------------------
# Map
# ---------------------------------------------------------------------------

def build_map(ws):
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = MUTED
    for x in range(1, 19):
        ws.column_dimensions[get_column_letter(x)].width = 3.8
    ws.column_dimensions["S"].width = 3
    ws.column_dimensions["T"].width = 36
    tile_border = Border(
        left=Side(style="thin", color="D7D0C3"),
        right=Side(style="thin", color="D7D0C3"),
        top=Side(style="thin", color="D7D0C3"),
        bottom=Side(style="thin", color="D7D0C3"),
    )
    for y in range(1, 19):
        ws.row_dimensions[y].height = 22
        for x in range(1, 19):
            c = ws.cell(row=y, column=x, value=99 if (x in (1, 18) or y in (1, 18)) else 0)
            c.font = font(8, False, MUTED)
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.border = tile_border
            c.number_format = "0"

    # openpyxl trims trailing empty rows in the XML; make sure all 18 rows are always serialized.
    for r in range(1, 19):
        edge = ws.cell(row=r, column=18)
        if edge.value is None:
            edge.value = 99
        if ws.cell(row=18, column=r).value is None:
            ws.cell(row=18, column=r, value=99)

    # Excel 2007-safe single-sheet conditional formatting matching the maquette slab:
    # 99 = basalt cutaway wall (#2A2E36), 1-40 = cobalt machine (#1D4ED8), 0 = honed concrete floor (#EAE4D8)
    rng = "A1:R18"
    ws.conditional_formatting.add(rng, FormulaRule(formula=["A1=99"], fill=PatternFill("solid", bgColor="2A2E36"),
                                                   font=Font(color="FAF8F3", bold=True), stopIfTrue=True))
    ws.conditional_formatting.add(rng, FormulaRule(formula=["AND(ISNUMBER(A1),A1>=1,A1<=40)"],
                                                   fill=PatternFill("solid", bgColor=COBALT),
                                                   font=Font(color="FFFFFF", bold=True), stopIfTrue=True))
    ws.conditional_formatting.add(rng, FormulaRule(formula=["A1=0"], fill=PatternFill("solid", bgColor="EAE4D8"),
                                                   font=Font(color="9CA3AF"), stopIfTrue=True))

    ws["T1"] = "MAP  ·  18 x 18 TILES"
    ws["T1"].font = font(12, True, INK)
    ws["T2"] = "0 = walkable concrete floor"
    ws["T3"] = "99 = basalt wall / fixture"
    ws["T4"] = "1-40 = machine ID (see Data)"
    ws["T5"] = "Outer border is locked to 99."
    ws["T6"] = "A1:R18 is the exact map the web twin and camera rail use."
    ws["T6"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.row_dimensions[6].height = 32
    for ref in ("T2", "T3", "T4", "T5"):
        ws[ref].font = font(9, False, INK)
    ws["T6"].font = font(9, False, MUTED)
    ws["T8"] = "COLOUR KEY"
    ws["T8"].font = font(9, True, COBALT)
    key = [
        ("T9", "floor 0", "EAE4D8", MUTED),
        ("T10", "wall 99", "2A2E36", "FAF8F3"),
        ("T11", "machine 1-40", COBALT, "FFFFFF"),
    ]
    for ref, label, bg, fg in key:
        ws[ref] = label
        ws[ref].fill = PatternFill("solid", fgColor=bg)
        ws[ref].font = font(9, True, fg)
        ws[ref].alignment = Alignment(horizontal="center", vertical="center")
        ws[ref].border = BORDER
    ws["T13"] = "EDITING"
    ws["T13"].font = font(9, True, COBALT)
    ws["T14"] = "Type 99 over a floor cell to add a wall, or 0 to open a wall. Machine IDs 1-40 must exist on Data; row 6 is ID 1."
    ws["T14"].alignment = Alignment(wrap_text=True, vertical="top")
    ws["T14"].font = font(9, False, MUTED)
    ws.row_dimensions[14].height = 46

    ws.print_area = "A1:T18"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True


# ---------------------------------------------------------------------------
# Path
# ---------------------------------------------------------------------------

def build_path(ws):
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = FOREST
    widths = {"A": 12, "B": 12, "C": 15, "D": 13, "E": 14, "F": 3, "G": 3, "H": 68}
    for col, w in widths.items():
        ws.column_dimensions[col].width = w
    headers = [("A", "X (map18)"), ("B", "Y (map18)"), ("C", "Base Yaw (rad)"), ("D", "Path T 0-100"), ("E", "Heading deg")]
    for col, label in headers:
        c = ws[f"{col}1"]
        c.value = label
        c.font = font(10, True, TEXT)
        c.fill = HEADER_FILL
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = BORDER_STRONG
    ws.row_dimensions[1].height = 28
    for i in range(100):
        r = i + 2
        ws.row_dimensions[r].height = 17
        ws[f"A{r}"] = 8.5
        ws[f"B{r}"] = 8.5
        ws[f"C{r}"] = 0.0
        ws[f"D{r}"] = f"=ROUND((ROW()-2)/99*100,1)"
        ws[f"E{r}"] = f"=ROUND(DEGREES(C{r}),1)"
        for col in ("A", "B", "C"):
            c = ws[f"{col}{r}"]
            c.font = font(10, False, INK)
            c.fill = SURFACE_FILL
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.number_format = "0.0000"
            c.border = BOTTOM
        for col in ("D", "E"):
            c = ws[f"{col}{r}"]
            c.font = font(9, False, COBALT)
            c.fill = FORMULA_FILL
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.number_format = "0.0"
            c.border = BOTTOM

    notes = [
        ("H1", "CAMERA RAIL  ·  100 STEPS", True),
        ("H2", "A2:C101 hold X, Y and base yaw in map18 coordinates (1.35 to 16.65).", False),
        ("H3", "Step index = ROW() - 2. Path T 0-100 maps to step ROUND(T/100*99).", False),
        ("H4", "yaw 0 faces +X; +yaw turns toward +Y. Rail is built offline by the compiler.", False),
        ("H5", "Invariants checked before export:", True),
        ("H6", "· every point lies on a walkable tile and keeps >= 0.35 clearance", False),
        ("H7", "· Catmull-Rom curve, string-pulled around corners, resampled evenly", False),
        ("H8", "· yaw = travel tangent blended 35% toward a visible machine", False),
        ("H10", "EDITING", True),
        ("H11", "Values in A:C are patched on export. You can nudge X/Y in Excel for a what-if tour, but keep points on tile 0 of Map.", False),
    ]
    for ref, text, bold in notes:
        c = ws[ref]
        c.value = text
        c.font = font(11 if ref == "H1" else 9, bold, INK if ref == "H1" else (COBALT if bold else MUTED))
        c.alignment = Alignment(wrap_text=True, vertical="center" if ref == "H1" else "top")
    ws.row_dimensions[2].height = 20
    ws.row_dimensions[3].height = 20
    ws.row_dimensions[4].height = 20
    ws.row_dimensions[6].height = 20
    ws.row_dimensions[7].height = 20
    ws.row_dimensions[8].height = 20
    ws.row_dimensions[11].height = 36

    ws.freeze_panes = "A2"
    ws.print_area = "A1:E101"
    ws.page_setup.orientation = "portrait"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


# ---------------------------------------------------------------------------
# Dashboard  ·  6 live KPI cards + 3 native charts + burn split helper table
# ---------------------------------------------------------------------------

def build_dashboard(ws, wb):
    data = wb["Data"]
    ws.sheet_view.showGridLines = False
    ws.sheet_view.zoomScale = 85
    # Keep the banner and the "live from Data" promise on screen while the
    # judge scrolls down to the charts and the 3D stills.
    ws.freeze_panes = "A3"
    ws.sheet_properties.tabColor = COBALT

    ws.column_dimensions["A"].width = 2
    for col in "BCDEFGHIJKLM":
        ws.column_dimensions[col].width = 13
    ws.column_dimensions["N"].width = 2
    ws.column_dimensions["O"].width = 18
    ws.column_dimensions["P"].width = 14
    ws.column_dimensions["Q"].width = 12

    row_heights = {1: 44, 2: 24, 3: 20, 4: 20, 5: 36, 6: 20, 7: 21, 8: 10}
    for r, h in row_heights.items():
        ws.row_dimensions[r].height = h

    merge_put(ws, "A1:Q1", "SHIFT DASHBOARD  ·  LIVE FROM DATA", font_obj=font(22, True, TEXT),
              fill=TITLE_FILL, align=Alignment(horizontal="left", vertical="center", indent=1))
    merge_put(ws, "A2:Q2",
              "Every number and every chart recalculates from Data. Amber cells are inputs; this page is a read-only broadcast.",
              font_obj=font(10, False, INK), fill=WELL_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1), border=BOTTOM)

    # KPI cards across B..M (6 cards, 2 columns each, rows 4-6).
    cards = [
        ("TOTAL BURN / HR", "=Data!$T$17", "#,##0", "NPR per hour, live", 18, COBALT),
        ("PER 24 HOURS", "=Data!$T$17*24", "#,##0", "continuous run", 18, INK),
        ("PER 48H WEEK", "=Data!$T$17*48", "#,##0", "if nothing is fixed", 18, INK),
        ("WORST OFFENDER", "=Data!$T$14", None, '="NPR "&TEXT(Data!$T$16,"#,##0")&" / hr"', 11, VERMILION),
        ("PEAK RISK", "=Data!$T$18", "0.0", "0-100 scale", 18, VERMILION),
        ("ACTIVE ASSETS", "=Data!$T$11", "0", "of 40 rows", 18, FOREST),
    ]
    for i, (label, formula, fmt, sub, size, val_color) in enumerate(cards):
        c0 = get_column_letter(2 + i * 2)
        c1 = get_column_letter(3 + i * 2)
        merge_put(ws, f"{c0}4:{c1}4", label, font_obj=font(8, True, TEXT),
                  fill=SUBHEADER_FILL,
                  align=Alignment(horizontal="center", vertical="center"))
        merge_put(ws, f"{c0}5:{c1}5", formula,
                  font_obj=font(size, True, val_color), fill=SURFACE_FILL,
                  align=Alignment(horizontal="center", vertical="center", shrink_to_fit=True))
        if fmt:
            ws[f"{c0}5"].number_format = fmt
        merge_put(ws, f"{c0}6:{c1}6", sub, font_obj=font(8, False, MUTED),
                  fill=NOTE_FILL,
                  align=Alignment(horizontal="center", vertical="center", shrink_to_fit=True))
        for row in range(4, 7):
            for col in range(2 + i * 2, 4 + i * 2):
                ws.cell(row=row, column=col).border = BORDER

    # Burn split helper table O3:Q7 (also feeds the doughnut chart).
    merge_put(ws, "O3:Q3", "BURN SPLIT  ·  NPR/HR", font_obj=font(9, True, TEXT), fill=HEADER_FILL,
              align=Alignment(horizontal="center", vertical="center"), border=BORDER_STRONG)
    split_rows = [
        ("Energy", "=SUM(Data!$N$6:$N$45)"),
        ("Scrap loss", "=SUM(Data!$O$6:$O$45)"),
        ("Risk cost", "=SUM(Data!$P$6:$P$45)"),
    ]
    for j, (label, formula) in enumerate(split_rows):
        r = 4 + j
        ws[f"O{r}"] = label
        ws[f"P{r}"] = formula
        ws[f"Q{r}"] = f"=IF($P$7=0,0,P{r}/$P$7)"
        ws[f"O{r}"].font = font(9, False, INK)
        ws[f"P{r}"].font = font(9, True, INK)
        ws[f"Q{r}"].font = font(9, False, MUTED)
        ws[f"P{r}"].number_format = NUM_FMT_0
        ws[f"Q{r}"].number_format = "0%"
        for col in ("O", "P", "Q"):
            ws[f"{col}{r}"].fill = SURFACE_FILL
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = Alignment(horizontal="center" if col != "O" else "left",
                                                  vertical="center", indent=1 if col == "O" else 0)
    ws["O7"] = "TOTAL"
    ws["P7"] = "=SUM(P4:P6)"
    ws["Q7"] = "=IF($P$7=0,0,SUM(Q4:Q6))"
    for col in ("O", "P", "Q"):
        ws[f"{col}7"].font = font(9, True, FOREST)
        ws[f"{col}7"].fill = TERMINAL_FILL
        ws[f"{col}7"].border = BORDER
        ws[f"{col}7"].alignment = Alignment(horizontal="center" if col != "O" else "left",
                                            vertical="center", indent=1 if col == "O" else 0)
    ws["P7"].number_format = NUM_FMT_0
    ws["Q7"].number_format = "0%"

    # "If every row gets its fix" block O9:Q15 — live formulas off Data!U:AE.
    merge_put(ws, "O9:Q9", "IF EVERY ROW GETS ITS FIX", font_obj=font(9, True, TEXT), fill=HEADER_FILL,
              align=Alignment(horizontal="center", vertical="center"), border=BORDER_STRONG)
    ws.row_dimensions[9].height = 22
    fix_rows = [
        ("Burn now /hr", "=Data!$T$17", "NPR", "#,##0"),
        ("After fix /hr", "=SUM(Data!$AE$6:$AE$45)", "all rows", "#,##0"),
        ("Saved /hr", "=MAX(0,P10-P11)", "NPR", "#,##0"),
        ("Saved /yr", "=P12*2496", "48h x 52", "#,##0"),
        ("Peak risk now", "=Data!$T$18", "0-100", NUM_FMT_1),
        ("Peak risk after", "=MAX(Data!$AA$6:$AA$45)", "0-100", NUM_FMT_1),
    ]
    for j, (label, formula, note, fmt) in enumerate(fix_rows):
        r = 10 + j
        ws[f"O{r}"] = label
        ws[f"P{r}"] = formula
        ws[f"Q{r}"] = note
        ws[f"O{r}"].font = font(9, False, INK)
        ws[f"P{r}"].font = font(10, True, FOREST if j in (2, 3) else INK)
        ws[f"Q{r}"].font = font(8, False, MUTED)
        ws[f"P{r}"].number_format = fmt
        for col in ("O", "P", "Q"):
            ws[f"{col}{r}"].fill = TERMINAL_FILL if j in (2, 3) else SURFACE_FILL
            ws[f"{col}{r}"].border = BORDER
            ws[f"{col}{r}"].alignment = Alignment(horizontal="center" if col != "O" else "left",
                                                  vertical="center", indent=1 if col == "O" else 0)

    # Six machine slots (rows 6-11) keep charts readable for every preset (4-6 assets).
    cats = Reference(data, min_col=2, min_row=6, max_row=11)
    series_colors = (COBALT, AMBER, VERMILION)

    # Chart 1: stacked columns — burn split per machine.
    c1 = BarChart()
    c1.type = "col"
    c1.grouping = "stacked"
    c1.overlap = 100
    c1.gapWidth = 55
    c1.title = "Burn by machine · NPR/hr (energy + scrap + risk)"
    c1.y_axis.title = "NPR / hr"
    c1.y_axis.numFmt = "#,##0"
    c1.y_axis.scaling.min = 0
    c1.y_axis.delete = False
    c1.y_axis.tickLblPos = "low"
    c1.y_axis.crosses = "min"
    c1.y_axis.majorGridlines = gridline_props()
    c1.x_axis.majorGridlines = None
    c1.x_axis.delete = False
    c1.x_axis.tickLblPos = "low"
    c1.height = 10.2
    c1.width = 16.8
    for col in (14, 15, 16):
        c1.add_data(Reference(data, min_col=col, min_row=5, max_row=11), titles_from_data=True)
    c1.set_categories(cats)
    for ser, color in zip(c1.series, series_colors):
        ser.graphicalProperties = GraphicalProperties(solidFill=color)
        ser.graphicalProperties.line.solidFill = color
    c1.legend.position = "r"
    c1.layout = Layout(manualLayout=ManualLayout(x=0.10, y=0.12, w=0.61, h=0.71))
    ws.add_chart(c1, "B9")

    # Chart 2: doughnut — where the burn goes (helper totals O4:P6).
    c2 = DoughnutChart()
    c2.title = "Where the burn goes"
    c2.height = 9.5
    c2.width = 12.6
    c2.holeSize = 56
    c2.add_data(Reference(ws, min_col=16, min_row=4, max_row=6), titles_from_data=False)
    c2.set_categories(Reference(ws, min_col=15, min_row=4, max_row=6))
    for idx, color in enumerate(series_colors):
        dp = DataPoint(idx=idx)
        dp.graphicalProperties = GraphicalProperties(solidFill=color)
        c2.series[0].data_points.append(dp)
    c2.dataLabels = DataLabelList()
    c2.dataLabels.showPercent = True
    c2.dataLabels.showVal = False
    c2.dataLabels.showCatName = False
    c2.dataLabels.showSerName = False
    c2.dataLabels.showLeaderLines = True
    c2.legend.position = "b"
    ws.add_chart(c2, "J9")

    # Chart 3: horizontal bars — risk index per machine.
    c3 = BarChart()
    c3.type = "bar"
    c3.title = "Risk index by machine · 0-100"
    c3.y_axis.scaling.min = 0
    c3.y_axis.scaling.max = 100
    c3.y_axis.majorUnit = 25
    c3.y_axis.numFmt = "0"
    c3.y_axis.delete = False
    c3.y_axis.tickLblPos = "low"
    c3.y_axis.crosses = "min"
    c3.y_axis.majorGridlines = gridline_props()
    c3.x_axis.majorGridlines = None
    c3.x_axis.delete = False
    c3.x_axis.tickLblPos = "low"
    c3.height = 9.6
    c3.width = 16.8
    c3.add_data(Reference(data, min_col=9, min_row=5, max_row=11), titles_from_data=True)
    c3.set_categories(cats)
    c3.series[0].graphicalProperties = GraphicalProperties(solidFill=VERMILION)
    c3.series[0].graphicalProperties.line.solidFill = VERMILION
    c3.legend = None
    c3.dataLabels = DataLabelList()
    c3.dataLabels.showVal = True
    c3.dataLabels.showSerName = False
    c3.dataLabels.showCatName = False
    c3.dataLabels.showLegendKey = False
    c3.dataLabels.numFmt = "0.0"
    ws.add_chart(c3, "B29")

    # CFO callout next to chart 3.
    merge_put(ws, "J28:P28", "READ IT LIKE A CFO", font_obj=font(10, True, TEXT), fill=HEADER_FILL,
              align=Alignment(horizontal="left", vertical="center", indent=1), border=BORDER_STRONG)
    ws.row_dimensions[28].height = 23
    lines = [
        "1 · Total burn/hr is the real cost of this shift; the 48h figure assumes nothing gets fixed.",
        "2 · Risk = 40% load + 30% scrap + 30% temperature. Cooling and queue fixes move the top bar.",
        "3 · Edit amber cells on Data, or raise the stress index at Data!T10 — every chart moves.",
        "4 · Hand the file to a supervisor: the model keeps recalculating offline in Excel 2007+.",
    ]
    for j, text in enumerate(lines):
        r = 29 + j
        ws.row_dimensions[r].height = 28
        fill = SURFACE_FILL if j % 2 == 0 else NOTE_FILL
        merge_put(ws, f"J{r}:P{r}", text, font_obj=font(9, False, INK), fill=fill,
                  align=Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1), border=BORDER)
    merge_put(ws, "J34:P34", "NPR = Nepalese rupees. Live formulas only — no macros, no add-ins, no links.",
              font_obj=font(8, False, MUTED), fill=PatternFill("solid", fgColor="FFFFFF"),
              align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[34].height = 19

    ws.print_area = "A1:Q48"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    wb = Workbook()
    ws0 = wb.active
    ws0.title = "Read Me"
    build_readme(ws0)
    build_data(wb.create_sheet("Data"))
    build_map(wb.create_sheet("Map"))
    build_path(wb.create_sheet("Path"))
    build_dashboard(wb.create_sheet("Dashboard", 1), wb)

    # Workbook-scoped names for the five amber parameter cells. The formula bar
    # shows e.g. Tariff_NPR_kWh when Data!T7 is selected; formulas stay as raw
    # absolute references so the Excel-2007 formula audit + cached values are
    # unchanged. These sit in <definedNames> before <calcPr>, so export.ts's
    # calcPr replacement leaves them intact.
    for name, ref in (
        ("Downtime_NPR_hr", "Data!$T$6"),
        ("Tariff_NPR_kWh", "Data!$T$7"),
        ("Units_per_hr", "Data!$T$8"),
        ("Margin_NPR_unit", "Data!$T$9"),
        ("Stress_pct", "Data!$T$10"),
    ):
        wb.defined_names.add(DefinedName(name, attr_text=ref))

    # Open on the Dashboard tab (index 1). activeTab alone is ambiguous in some
    # readers; an explicit tabSelected flag makes the landing sheet unambiguous.
    wb.active = 1
    for index, sheet in enumerate(wb.worksheets):
        sheet.sheet_view.tabSelected = index == 1

    # Deterministic metadata
    wb.properties.title = "Paper Twin — Sheet-Engine v2"
    wb.properties.subject = "Sketch-to-twin cartridge: data, map, camera rail, dashboard"
    wb.properties.creator = "Paper Twin (Sheet-Engine v2)"
    wb.properties.description = "Golden template. Values are patched offline by the Paper Twin Studio exporter."
    wb.properties.keywords = "paper twin, sheet engine, offline, excel 2007, dda, dashboard, charts"
    wb.calculation.calcMode = "auto"
    wb.calculation.fullCalcOnLoad = True
    wb.save(OUT)
    pin_template_metadata(OUT)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
