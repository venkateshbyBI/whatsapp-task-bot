/**
 * Excel export and Excel / CSV reading, done in the browser.
 * The libraries are loaded only when someone exports or imports (they are large).
 */
export interface Col<T> { header: string; width?: number; value: (row: T) => string | number | null | undefined }

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportExcel<T>(filename: string, sheet: string, cols: Col<T>[], rows: T[], title?: string) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Foresight Consulting Task Manager";
  wb.created = new Date();
  const ws = wb.addWorksheet(sheet.slice(0, 31), { views: [{ state: "frozen", ySplit: title ? 3 : 1 }] });
  let headerRow = 1;
  if (title) {
    ws.addRow([title]).font = { bold: true, size: 14, color: { argb: "FF0B1220" } };
    ws.addRow([`Exported ${new Date().toLocaleString("en-IN")}`]).font = { italic: true, size: 9, color: { argb: "FF64748B" } };
    headerRow = 3;
  }
  const hr = ws.addRow(cols.map((c) => c.header));
  hr.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B2A4A" } };
    cell.alignment = { vertical: "middle" };
    cell.border = { bottom: { style: "thin", color: { argb: "FFF15A24" } } };
  });
  for (const r of rows) {
    // Values are written as plain text / numbers, never as formulas.
    ws.addRow(cols.map((c) => { const v = c.value(r); return v === null || v === undefined ? "" : v; }));
  }
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.width ?? Math.min(40, Math.max(10, c.header.length + 4)); });
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: cols.length } };
  const buf = await wb.xlsx.writeBuffer();
  save(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** First worksheet as rows of trimmed strings (.xlsx or .csv). */
export async function readSheet(file: File): Promise<string[][]> {
  if (file.size > 5 * 1024 * 1024) throw new Error("The file is larger than 5 MB.");
  if (/\.csv$/i.test(file.name)) {
    return parseCsv((await file.text()).replace(/^\uFEFF/, "")).map((r) => r.map((c) => c.trim()));
  }
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Choose an .xlsx or .csv file.");
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const out: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= Math.max(row.cellCount, ws.columnCount); c++) {
      const v = row.getCell(c).value as unknown;
      let s = "";
      if (v === null || v === undefined) s = "";
      else if (typeof v === "object" && v !== null && "text" in (v as object)) s = String((v as { text: unknown }).text);
      else if (typeof v === "object" && v !== null && "result" in (v as object)) s = String((v as { result: unknown }).result ?? "");
      else if (v instanceof Date) s = v.toISOString();
      else s = String(v);
      cells.push(s.trim());
    }
    out.push(cells);
  });
  return out;
}

export function minutesLabel(m: number | null | undefined): string {
  if (m === null || m === undefined) return "—";
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return h ? `${h}h ${String(mm).padStart(2, "0")}m` : `${mm}m`;
}
