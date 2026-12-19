import openpyxl
wb = openpyxl.load_workbook('templates/golden-template.xlsx', data_only=False)
print('sheets:', wb.sheetnames)
ws = wb['Data']
print('dims', ws.dimensions)
for r in (4, 5, 6):
    for c in ws[r]:
        if c.value is not None:
            print(c.coordinate, repr(c.value))
    print('---')
for name in wb.sheetnames:
    s = wb[name]
    print(name, s.dimensions, 'merged', len(s.merged_cells.ranges), 'cols', s.column_dimensions.__len__())
