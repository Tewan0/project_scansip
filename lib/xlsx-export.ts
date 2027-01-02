import { toBangkokDate } from "@/lib/bangkok-time";
import { centsToBahtNumber } from "@/lib/money";
import { formatBangkokTimestamp, type SalesReportExportInput } from "@/lib/report-export";

// --- Pure-TS UTF-8 Encoder (realm-independent, zero dependencies) ---

function encodeUtf8(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd;
    }

    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

// --- IEEE 802.3 CRC-32 ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// --- PKZIP 2.0 Stored Archive Writer ---

type ZipEntry = { name: string; data: Uint8Array };

function toDosDateTime(isoOrDate?: string): { dosTime: number; dosDate: number } {
  const bkk = isoOrDate ? toBangkokDate(isoOrDate) : toBangkokDate("2026-01-01T00:00:00Z");
  const valid = !Number.isNaN(bkk.getTime());
  const year = valid ? Math.max(bkk.getUTCFullYear(), 1980) : 2026;
  const month = valid ? bkk.getUTCMonth() + 1 : 1;
  const day = valid ? bkk.getUTCDate() : 1;
  const hours = valid ? bkk.getUTCHours() : 0;
  const minutes = valid ? bkk.getUTCMinutes() : 0;
  const seconds = valid ? bkk.getUTCSeconds() : 0;

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (Math.floor(seconds / 2) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function buildStoredZip(entries: ZipEntry[], dosTime: number, dosDate: number): Uint8Array {
  const prepared = entries.map((entry) => {
    const nameBytes = encodeUtf8(entry.name);
    const checksum = crc32(entry.data);
    return { nameBytes, data: entry.data, checksum, offset: 0 };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    item.offset = localTotal;
    localTotal += 30 + item.nameBytes.length + item.data.length;
    centralTotal += 46 + item.nameBytes.length;
  }

  const totalSize = localTotal + centralTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  let cursor = 0;

  // Local file headers + stored payloads
  for (const item of prepared) {
    view.setUint32(cursor, 0x04034b50, true);
    view.setUint16(cursor + 4, 20, true); // version needed 2.0
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, 0, true); // method 0 = STORE
    view.setUint16(cursor + 10, dosTime, true);
    view.setUint16(cursor + 12, dosDate, true);
    view.setUint32(cursor + 14, item.checksum, true);
    view.setUint32(cursor + 18, item.data.length, true);
    view.setUint32(cursor + 22, item.data.length, true);
    view.setUint16(cursor + 26, item.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true);
    cursor += 30;
    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.length;
    out.set(item.data, cursor);
    cursor += item.data.length;
  }

  const centralOffset = cursor;

  // Central directory headers
  for (const item of prepared) {
    view.setUint32(cursor, 0x02014b50, true);
    view.setUint16(cursor + 4, 20, true); // version made by
    view.setUint16(cursor + 6, 20, true); // version needed
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 10, 0, true); // method 0 = STORE
    view.setUint16(cursor + 12, dosTime, true);
    view.setUint16(cursor + 14, dosDate, true);
    view.setUint32(cursor + 16, item.checksum, true);
    view.setUint32(cursor + 20, item.data.length, true);
    view.setUint32(cursor + 24, item.data.length, true);
    view.setUint16(cursor + 28, item.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // extra length
    view.setUint16(cursor + 32, 0, true); // comment length
    view.setUint16(cursor + 34, 0, true); // disk start
    view.setUint16(cursor + 36, 0, true); // internal attrs
    view.setUint32(cursor + 38, 0, true); // external attrs
    view.setUint32(cursor + 42, item.offset, true);
    cursor += 46;
    out.set(item.nameBytes, cursor);
    cursor += item.nameBytes.length;
  }

  // End of Central Directory (EOCD)
  view.setUint32(cursor, 0x06054b50, true);
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, prepared.length, true);
  view.setUint16(cursor + 10, prepared.length, true);
  view.setUint32(cursor + 12, centralTotal, true);
  view.setUint32(cursor + 16, centralOffset, true);
  view.setUint16(cursor + 20, 0, true);

  return out;
}

// --- OOXML SpreadsheetML Helpers ---

const STYLE = {
  NORMAL: 0,
  TITLE: 1,
  SECTION: 2,
  HEADER: 3,
  CURRENCY: 4,
  INTEGER: 5,
  PERCENT: 6,
  TOTAL_TEXT: 7,
  TOTAL_CURRENCY: 8,
  TOTAL_INTEGER: 9,
  NOTE: 10,
  TOTAL_PERCENT: 11,
} as const;

type StyleId = (typeof STYLE)[keyof typeof STYLE];

type CellSpec =
  | { kind: "s"; v: string; s?: StyleId }
  | { kind: "n"; v: number; s?: StyleId }
  | { kind: "e"; s?: StyleId };

type RowSpec = {
  cells: CellSpec[];
  height?: number;
  merged?: boolean;
};

type MergeRange = { startRow: number; startCol: number; endRow: number; endCol: number };

type SheetModel = {
  name: string;
  rows: RowSpec[];
  merges: MergeRange[];
  freezeRow?: number;
  autoFilter?: { endCol: number; endRow: number };
  tabSelected?: boolean;
  minColWidths?: number[];
};

function sanitizeXmlText(text: string): string {
  // Strip XML 1.0 illegal control characters while keeping \t, \n, \r.
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

function escapeXml(text: string): string {
  return sanitizeXmlText(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeExcelString(value: string): string {
  const cleaned = sanitizeXmlText(value);
  if (/^[\s]*[=+@-]/.test(cleaned)) return `'${cleaned}`;
  return cleaned;
}

function colLetter(index0: number): string {
  let n = index0 + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function sCell(value: string | null | undefined, style: StyleId = STYLE.NORMAL): CellSpec {
  if (value === null || value === undefined || value === "") return { kind: "e", s: style };
  return { kind: "s", v: value, s: style };
}

function nCell(value: number, style: StyleId = STYLE.INTEGER): CellSpec {
  const safe = Number.isFinite(value) ? value : 0;
  return { kind: "n", v: safe, s: style };
}

function eCell(style: StyleId = STYLE.NORMAL): CellSpec {
  return { kind: "e", s: style };
}

function estimateTextWidth(text: string): number {
  let maxLine = 0;
  for (const line of text.split(/\r?\n/)) {
    let width = 0;
    for (let i = 0; i < line.length; i++) {
      const code = line.charCodeAt(i);
      // Thai combining vowels & tone marks add zero horizontal width.
      if (
        code === 0x0e31 ||
        (code >= 0x0e34 && code <= 0x0e3a) ||
        (code >= 0x0e47 && code <= 0x0e4e)
      ) {
        continue;
      }
      // Thai base characters and wide CJK need slightly more horizontal space in Excel.
      width += code >= 0x0e00 && code <= 0x0e7f ? 1.18 : code > 0xff ? 1.5 : 1.0;
    }
    if (width > maxLine) maxLine = width;
  }
  return maxLine;
}

function estimateCellWidth(cell: CellSpec): number {
  if (cell.kind === "e") return 0;
  if (cell.kind === "s") return estimateTextWidth(safeExcelString(cell.v));
  const style = cell.s ?? STYLE.INTEGER;
  if (style === STYLE.CURRENCY || style === STYLE.TOTAL_CURRENCY) {
    return Math.max(12, Math.abs(cell.v).toFixed(2).length + Math.floor(Math.abs(cell.v).toFixed(0).length / 3) + 2);
  }
  if (style === STYLE.PERCENT || style === STYLE.TOTAL_PERCENT) {
    return 9;
  }
  return Math.max(8, String(Math.round(cell.v)).length + 3);
}

class SharedStringTable {
  private readonly map = new Map<string, number>();
  private readonly list: string[] = [];
  private refCount = 0;

  add(raw: string): number {
    const safe = safeExcelString(raw);
    this.refCount++;
    const existing = this.map.get(safe);
    if (existing !== undefined) return existing;
    const idx = this.list.length;
    this.list.push(safe);
    this.map.set(safe, idx);
    return idx;
  }

  toXml(): string {
    const items = this.list
      .map((str) => `<si><t xml:space="preserve">${escapeXml(str)}</t></si>`)
      .join("");
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.refCount}" uniqueCount="${this.list.length}">${items}</sst>`
    );
  }
}

function buildStylesXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="3">` +
    `<numFmt numFmtId="164" formatCode="#,##0.00"/>` +
    `<numFmt numFmtId="165" formatCode="#,##0"/>` +
    `<numFmt numFmtId="166" formatCode="0.0%"/>` +
    `</numFmts>` +
    `<fonts count="6">` +
    `<font><sz val="10"/><color rgb="FF1F2937"/><name val="Tahoma"/></font>` +
    `<font><b/><sz val="14"/><color rgb="FF3E2723"/><name val="Tahoma"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FF3E2723"/><name val="Tahoma"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF3E2723"/><name val="Tahoma"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FF1F2937"/><name val="Tahoma"/></font>` +
    `<font><i/><sz val="9"/><color rgb="FF6B7280"/><name val="Tahoma"/></font>` +
    `</fonts>` +
    `<fills count="5">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF5EFE6"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFEFE6DA"/><bgColor indexed="64"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFFAF6F0"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="4">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left/><right/><top/><bottom style="thin"><color rgb="FFD6C7B2"/></bottom><diagonal/></border>` +
    `<border><left style="thin"><color rgb="FFD6C7B2"/></left><right style="thin"><color rgb="FFD6C7B2"/></right><top style="thin"><color rgb="FFD6C7B2"/></top><bottom style="thin"><color rgb="FFD6C7B2"/></bottom><diagonal/></border>` +
    `<border><left/><right/><top style="thin"><color rgb="FFB8A48B"/></top><bottom style="double"><color rgb="FF3E2723"/></bottom><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="12">` +
    // 0: Normal text
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 1: Report Title (14pt bold #3E2723)
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 2: Section Header (11pt bold #3E2723, #F5EFE6 fill, bottom border)
    `<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 3: Table Column Header (10pt bold, #EFE6DA fill, thin #D6C7B2 border)
    `<xf numFmtId="0" fontId="3" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
    // 4: Currency #,##0.00 (right-aligned)
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    // 5: Integer #,##0 (right-aligned)
    `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    // 6: Percentage 0.0% (right-aligned)
    `<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    // 7: Total Row Text (bold, top thin + bottom double, #FAF6F0 fill)
    `<xf numFmtId="0" fontId="4" fillId="4" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 8: Total Row Currency #,##0.00
    `<xf numFmtId="164" fontId="4" fillId="4" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    // 9: Total Row Integer #,##0
    `<xf numFmtId="165" fontId="4" fillId="4" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    // 10: Muted Note / Subtitle (9pt italic #6B7280)
    `<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
    // 11: Total Row Percentage 0.0%
    `<xf numFmtId="166" fontId="4" fillId="4" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

function buildWorksheetXml(sheet: SheetModel, sst: SharedStringTable): string {
  let maxCols = sheet.minColWidths?.length ?? 0;
  for (const row of sheet.rows) {
    if (row.cells.length > maxCols) maxCols = row.cells.length;
  }
  maxCols = Math.max(maxCols, 1);

  const colWidths = new Array<number>(maxCols).fill(10);
  if (sheet.minColWidths) {
    for (let c = 0; c < sheet.minColWidths.length; c++) {
      colWidths[c] = Math.max(colWidths[c], sheet.minColWidths[c]);
    }
  }

  // Compute readable column widths without letting wide merged banner titles stretch column A.
  for (const row of sheet.rows) {
    if (row.merged) continue;
    for (let c = 0; c < row.cells.length; c++) {
      const est = estimateCellWidth(row.cells[c]) + 4;
      if (est > colWidths[c]) colWidths[c] = est;
    }
  }

  const colsXml = colWidths
    .map((w, idx) => {
      const clamped = Math.min(54, Math.max(10, Math.ceil(w)));
      return `<col min="${idx + 1}" max="${idx + 1}" width="${clamped}" customWidth="1"/>`;
    })
    .join("");

  const rowCount = Math.max(1, sheet.rows.length);
  const dimensionRef = `A1:${colLetter(maxCols - 1)}${rowCount}`;

  let sheetViewXml = `<sheetView${sheet.tabSelected ? ' tabSelected="1"' : ""} workbookViewId="0"`;
  if (sheet.freezeRow && sheet.freezeRow > 0) {
    const topLeft = `A${sheet.freezeRow + 1}`;
    sheetViewXml += `><pane ySplit="${sheet.freezeRow}" topLeftCell="${topLeft}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${topLeft}" sqref="${topLeft}"/></sheetView>`;
  } else {
    sheetViewXml += `/>`;
  }

  const rowsXmlParts: string[] = [];
  for (let r = 0; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    const rowNum = r + 1;
    const heightAttr = row.height ? ` ht="${row.height}" customHeight="1"` : "";
    if (row.cells.length === 0) {
      rowsXmlParts.push(`<row r="${rowNum}"${heightAttr}/>`);
      continue;
    }
    const cellParts: string[] = [];
    for (let c = 0; c < row.cells.length; c++) {
      const cell = row.cells[c];
      const ref = `${colLetter(c)}${rowNum}`;
      const styleAttr = cell.s !== undefined && cell.s !== 0 ? ` s="${cell.s}"` : "";
      if (cell.kind === "e") {
        if (styleAttr) cellParts.push(`<c r="${ref}"${styleAttr}/>`);
      } else if (cell.kind === "n") {
        cellParts.push(`<c r="${ref}"${styleAttr}><v>${cell.v}</v></c>`);
      } else {
        const sstIndex = sst.add(cell.v);
        cellParts.push(`<c r="${ref}" t="s"${styleAttr}><v>${sstIndex}</v></c>`);
      }
    }
    rowsXmlParts.push(`<row r="${rowNum}"${heightAttr}>${cellParts.join("")}</row>`);
  }

  // Strict ECMA-376 element order: dimension -> sheetViews -> sheetFormatPr -> cols -> sheetData -> autoFilter -> mergeCells
  const autoFilterXml = sheet.autoFilter
    ? `<autoFilter ref="A1:${colLetter(sheet.autoFilter.endCol - 1)}${Math.max(1, sheet.autoFilter.endRow)}"/>`
    : "";

  const mergeCellsXml =
    sheet.merges.length > 0
      ? `<mergeCells count="${sheet.merges.length}">` +
        sheet.merges
          .map(
            (m) =>
              `<mergeCell ref="${colLetter(m.startCol)}${m.startRow}:${colLetter(m.endCol)}${m.endRow}"/>`
          )
          .join("") +
        `</mergeCells>`
      : "";

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="${dimensionRef}"/>` +
    `<sheetViews>${sheetViewXml}</sheetViews>` +
    `<sheetFormatPr defaultRowHeight="20"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXmlParts.join("")}</sheetData>` +
    `${autoFilterXml}` +
    `${mergeCellsXml}` +
    `</worksheet>`
  );
}

// --- Sheet Builders ---

function buildOverviewSheet(data: SalesReportExportInput, storeName: string, periodLabel: string, exportedAt: string): SheetModel {
  const rows: RowSpec[] = [];
  const merges: MergeRange[] = [];

  const addMergedBanner = (text: string, style: StyleId, cols: number, height?: number) => {
    const rowNum = rows.length + 1;
    const cells: CellSpec[] = [sCell(text, style)];
    for (let i = 1; i < cols; i++) cells.push(eCell(style));
    rows.push({ cells, height, merged: true });
    merges.push({ startRow: rowNum, startCol: 0, endRow: rowNum, endCol: cols - 1 });
  };

  const monthly = data.period?.monthly ?? (data.range === "3m" || data.range === "12m");
  const totalRevenueCents =
    data.summary?.totalRevenueCents ??
    data.totalRevenueCents ??
    Math.round((data.totalRevenue ?? 0) * 100);
  const totalOrdersCount = data.summary?.totalOrdersCount ?? data.totalOrdersCount ?? 0;
  const totalItemQty =
    data.summary?.totalItemQty ??
    data.dailySales.reduce((acc, d) => acc + (d.itemQty ?? 0), 0);
  const averageOrderCents =
    data.summary?.averageOrderCents ??
    (totalOrdersCount > 0 ? Math.round(totalRevenueCents / totalOrdersCount) : 0);
  const unpaidOrdersCount = data.summary?.unpaidOrdersCount ?? 0;
  const unpaidAmountCents = data.summary?.unpaidAmountCents ?? 0;
  const cancelledOrdersCount = data.summary?.cancelledOrdersCount ?? 0;
  const cancelledAmountCents = data.summary?.cancelledAmountCents ?? 0;

  const receiptsTotalCents = data.receipts?.totalCents ?? 0;
  const cashCents = data.receipts?.cashCents ?? 0;
  const transferCents = data.receipts?.transferCents ?? 0;
  const paymentCount = data.receipts?.paymentCount ?? 0;
  const cashFraction = receiptsTotalCents > 0 ? cashCents / receiptsTotalCents : 0;
  const transferFraction = receiptsTotalCents > 0 ? transferCents / receiptsTotalCents : 0;

  addMergedBanner(`รายงานยอดขายและการรับเงิน — ${storeName}`, STYLE.TITLE, 4, 28);
  addMergedBanner(
    `ช่วงรายงาน: ${periodLabel} · สกุลเงิน: THB (บาท)${exportedAt ? ` · ส่งออกเมื่อ: ${exportedAt}` : ""}`,
    STYLE.NOTE,
    4,
    18
  );

  if (data.truncated) {
    addMergedBanner(
      "คำเตือน: ข้อมูลในช่วงเวลานี้เกิน 20,000 ออเดอร์ รายงานแสดงเฉพาะ 20,000 รายการล่าสุด",
      STYLE.NOTE,
      4,
      18
    );
  }
  if (data.orderDetailsTruncated) {
    addMergedBanner(
      "หมายเหตุ: ชีต 'รายการออเดอร์' แสดงรายละเอียดสูงสุด 5,000 ออเดอร์ล่าสุด",
      STYLE.NOTE,
      4,
      18
    );
  }

  rows.push({ cells: [] });
  addMergedBanner("ข้อมูลร้านค้าและช่วงเวลา", STYLE.SECTION, 4, 24);
  rows.push({ cells: [sCell("ชื่อร้าน"), sCell(storeName), eCell(), eCell()] });
  if (data.store?.slug) {
    rows.push({ cells: [sCell("ลิงก์ร้าน (Slug)"), sCell(data.store.slug), eCell(), eCell()] });
  }
  rows.push({ cells: [sCell("ช่วงวันที่"), sCell(periodLabel), eCell(), eCell()] });
  rows.push({ cells: [sCell("รูปแบบการสรุป"), sCell(monthly ? "รายเดือน" : "รายวัน"), eCell(), eCell()] });
  if (exportedAt) {
    rows.push({ cells: [sCell("เวลาที่ส่งออก (เวลาไทย)"), sCell(exportedAt), eCell(), eCell()] });
  }

  rows.push({ cells: [] });
  addMergedBanner("สรุปภาพรวมยอดขายและการรับเงิน (KPI)", STYLE.SECTION, 4, 24);
  rows.push({
    height: 24,
    cells: [
      sCell("ตัวชี้วัด", STYLE.HEADER),
      sCell("จำนวนเงิน (บาท)", STYLE.HEADER),
      sCell("จำนวน / สัดส่วน", STYLE.HEADER),
      sCell("หมายเหตุ", STYLE.HEADER),
    ],
  });

  rows.push({
    cells: [
      sCell("ยอดขายตามวันที่สั่ง"),
      nCell(centsToBahtNumber(totalRevenueCents), STYLE.CURRENCY),
      nCell(totalOrdersCount, STYLE.INTEGER),
      sCell("รวมออเดอร์ที่ยังไม่ชำระ ไม่นับออเดอร์ยกเลิก"),
    ],
  });
  rows.push({
    cells: [
      sCell("จำนวนรายการสินค้าที่ขาย"),
      eCell(),
      nCell(totalItemQty, STYLE.INTEGER),
      sCell("ชิ้น / รายการ"),
    ],
  });
  rows.push({
    cells: [
      sCell("ยอดขายเฉลี่ยต่อออเดอร์ (AOV)"),
      nCell(centsToBahtNumber(averageOrderCents), STYLE.CURRENCY),
      eCell(),
      sCell("บาท / ออเดอร์"),
    ],
  });
  rows.push({
    cells: [
      sCell("ยอดรับเงินจริงรวม"),
      nCell(centsToBahtNumber(receiptsTotalCents), STYLE.CURRENCY),
      nCell(paymentCount, STYLE.INTEGER),
      sCell("รายการรับเงินตามวันที่รับเงิน (เวลาไทย)"),
    ],
  });
  rows.push({
    cells: [
      sCell("  เงินสด (หลังหักเงินทอน)"),
      nCell(centsToBahtNumber(cashCents), STYLE.CURRENCY),
      nCell(cashFraction, STYLE.PERCENT),
      sCell("สัดส่วนจากยอดรับเงินจริง"),
    ],
  });
  rows.push({
    cells: [
      sCell("  เงินโอน"),
      nCell(centsToBahtNumber(transferCents), STYLE.CURRENCY),
      nCell(transferFraction, STYLE.PERCENT),
      sCell("สัดส่วนจากยอดรับเงินจริง"),
    ],
  });
  rows.push({
    cells: [
      sCell("ออเดอร์ค้างชำระ"),
      nCell(centsToBahtNumber(unpaidAmountCents), STYLE.CURRENCY),
      nCell(unpaidOrdersCount, STYLE.INTEGER),
      sCell("ออเดอร์ที่ยังไม่บันทึกการรับเงิน"),
    ],
  });
  rows.push({
    cells: [
      sCell("ออเดอร์ยกเลิก"),
      nCell(centsToBahtNumber(cancelledAmountCents), STYLE.CURRENCY),
      nCell(cancelledOrdersCount, STYLE.INTEGER),
      sCell("ไม่รวมในยอดขายตามวันที่สั่ง"),
    ],
  });

  rows.push({ cells: [] });
  addMergedBanner(
    "อ้างอิงเวลาไทย (Asia/Bangkok, UTC+7) · ยอดรับเงินจริงอ้างอิงประวัติรับเงินในระบบ ไม่รวมออเดอร์เก่าที่ไม่มีประวัติรับเงิน",
    STYLE.NOTE,
    4,
    18
  );

  return {
    name: "สรุปภาพรวม",
    rows,
    merges,
    tabSelected: true,
    minColWidths: [30, 18, 18, 42],
  };
}

function buildPeriodSheet(data: SalesReportExportInput, storeName: string, periodLabel: string): SheetModel {
  const monthly = data.period?.monthly ?? (data.range === "3m" || data.range === "12m");
  const colCount = monthly ? 9 : 10;
  const rows: RowSpec[] = [];
  const merges: MergeRange[] = [];

  const addBanner = (text: string, style: StyleId, height?: number) => {
    const rowNum = rows.length + 1;
    const cells: CellSpec[] = [sCell(text, style)];
    for (let i = 1; i < colCount; i++) cells.push(eCell(style));
    rows.push({ cells, height, merged: true });
    merges.push({ startRow: rowNum, startCol: 0, endRow: rowNum, endCol: colCount - 1 });
  };

  addBanner(monthly ? "สรุปยอดขายและยอดรับเงินรายเดือน" : "สรุปยอดขายและยอดรับเงินรายวัน", STYLE.TITLE, 26);
  addBanner(`${storeName} · ช่วงวันที่ ${periodLabel} · เวลาไทย`, STYLE.NOTE, 18);
  rows.push({ cells: [] });

  const headerRowNum = rows.length + 1;
  rows.push({
    height: 28,
    cells: monthly
      ? [
          sCell("เดือน", STYLE.HEADER),
          sCell("จำนวนออเดอร์", STYLE.HEADER),
          sCell("จำนวนชิ้น", STYLE.HEADER),
          sCell("ยอดขายตามวันที่สั่ง (บาท)", STYLE.HEADER),
          sCell("เฉลี่ย/ออเดอร์ (บาท)", STYLE.HEADER),
          sCell("รับเงินสด (บาท)", STYLE.HEADER),
          sCell("รับเงินโอน (บาท)", STYLE.HEADER),
          sCell("รับเงินรวม (บาท)", STYLE.HEADER),
          sCell("รายการรับเงิน", STYLE.HEADER),
        ]
      : [
          sCell("วันที่", STYLE.HEADER),
          sCell("วัน", STYLE.HEADER),
          sCell("จำนวนออเดอร์", STYLE.HEADER),
          sCell("จำนวนชิ้น", STYLE.HEADER),
          sCell("ยอดขายตามวันที่สั่ง (บาท)", STYLE.HEADER),
          sCell("เฉลี่ย/ออเดอร์ (บาท)", STYLE.HEADER),
          sCell("รับเงินสด (บาท)", STYLE.HEADER),
          sCell("รับเงินโอน (บาท)", STYLE.HEADER),
          sCell("รับเงินรวม (บาท)", STYLE.HEADER),
          sCell("รายการรับเงิน", STYLE.HEADER),
        ],
  });

  const receiptByDate = new Map((data.receipts?.periods ?? []).map((p) => [p.dateStr, p]));

  let sumOrders = 0;
  let sumQty = 0;
  let sumSalesCents = 0;
  let sumCashCents = 0;
  let sumTransferCents = 0;
  let sumReceiptCents = 0;
  let sumPayments = 0;

  for (const d of data.dailySales) {
    const salesCents = typeof d.amountCents === "number" ? d.amountCents : Math.round((Number(d.rawAmount) || 0) * 100);
    const orderCount = d.orderCount ?? 0;
    const itemQty = d.itemQty ?? 0;
    const avgCents = orderCount > 0 ? Math.round(salesCents / orderCount) : 0;
    const receipt = receiptByDate.get(d.dateStr);
    const cashCents = receipt?.cashCents ?? 0;
    const transferCents = receipt?.transferCents ?? 0;
    const totalReceiptCents = receipt?.totalCents ?? 0;
    const paymentCount = receipt?.paymentCount ?? 0;

    sumOrders += orderCount;
    sumQty += itemQty;
    sumSalesCents += salesCents;
    sumCashCents += cashCents;
    sumTransferCents += transferCents;
    sumReceiptCents += totalReceiptCents;
    sumPayments += paymentCount;

    const metrics: CellSpec[] = [
      nCell(orderCount, STYLE.INTEGER),
      nCell(itemQty, STYLE.INTEGER),
      nCell(centsToBahtNumber(salesCents), STYLE.CURRENCY),
      nCell(centsToBahtNumber(avgCents), STYLE.CURRENCY),
      nCell(centsToBahtNumber(cashCents), STYLE.CURRENCY),
      nCell(centsToBahtNumber(transferCents), STYLE.CURRENCY),
      nCell(centsToBahtNumber(totalReceiptCents), STYLE.CURRENCY),
      nCell(paymentCount, STYLE.INTEGER),
    ];

    rows.push({
      cells: monthly ? [sCell(d.dateStr), ...metrics] : [sCell(d.dateStr), sCell(d.day), ...metrics],
    });
  }

  const totalAvgCents = sumOrders > 0 ? Math.round(sumSalesCents / sumOrders) : 0;
  const totalMetrics: CellSpec[] = [
    nCell(sumOrders, STYLE.TOTAL_INTEGER),
    nCell(sumQty, STYLE.TOTAL_INTEGER),
    nCell(centsToBahtNumber(sumSalesCents), STYLE.TOTAL_CURRENCY),
    nCell(centsToBahtNumber(totalAvgCents), STYLE.TOTAL_CURRENCY),
    nCell(centsToBahtNumber(sumCashCents), STYLE.TOTAL_CURRENCY),
    nCell(centsToBahtNumber(sumTransferCents), STYLE.TOTAL_CURRENCY),
    nCell(centsToBahtNumber(sumReceiptCents), STYLE.TOTAL_CURRENCY),
    nCell(sumPayments, STYLE.TOTAL_INTEGER),
  ];

  rows.push({
    height: 24,
    cells: monthly
      ? [sCell("รวมทั้งหมด", STYLE.TOTAL_TEXT), ...totalMetrics]
      : [sCell("รวมทั้งหมด", STYLE.TOTAL_TEXT), eCell(STYLE.TOTAL_TEXT), ...totalMetrics],
  });

  return {
    name: monthly ? "รายเดือน" : "รายวัน",
    rows,
    merges,
    freezeRow: headerRowNum,
    minColWidths: monthly
      ? [18, 14, 12, 22, 18, 16, 16, 16, 14]
      : [14, 8, 14, 12, 22, 18, 16, 16, 16, 14],
  };
}

function buildCategoryAndMenuSheet(data: SalesReportExportInput, storeName: string, periodLabel: string): SheetModel {
  const rows: RowSpec[] = [];
  const merges: MergeRange[] = [];
  const maxCols = 7;

  const addBanner = (text: string, style: StyleId, cols: number, height?: number) => {
    const rowNum = rows.length + 1;
    const cells: CellSpec[] = [sCell(text, style)];
    for (let i = 1; i < cols; i++) cells.push(eCell(style));
    rows.push({ cells, height, merged: true });
    merges.push({ startRow: rowNum, startCol: 0, endRow: rowNum, endCol: cols - 1 });
  };

  addBanner("สรุปยอดขายตามหมวดหมู่และรายเมนูทั้งหมด", STYLE.TITLE, maxCols, 26);
  addBanner(`${storeName} · ช่วงวันที่ ${periodLabel}`, STYLE.NOTE, maxCols, 18);
  rows.push({ cells: [] });

  // Part 1: Category Breakdown
  const categories = data.categoryBreakdown ?? [];
  addBanner("ส่วนที่ 1: ยอดขายแยกตามหมวดหมู่", STYLE.SECTION, 4, 24);
  rows.push({
    height: 24,
    cells: [
      sCell("หมวดหมู่", STYLE.HEADER),
      sCell("จำนวนขายได้ (ชิ้น)", STYLE.HEADER),
      sCell("ยอดขายรวม (บาท)", STYLE.HEADER),
      sCell("สัดส่วน (%)", STYLE.HEADER),
    ],
  });

  if (categories.length === 0) {
    rows.push({ cells: [sCell("ยังไม่มีข้อมูลหมวดหมู่ในช่วงเวลานี้", STYLE.NOTE)] });
  } else {
    let catQty = 0;
    let catRevCents = 0;
    for (const c of categories) {
      catQty += c.qty;
      catRevCents += c.revenueCents;
      rows.push({
        cells: [
          sCell(c.name),
          nCell(c.qty, STYLE.INTEGER),
          nCell(centsToBahtNumber(c.revenueCents), STYLE.CURRENCY),
          nCell(c.sharePct / 100, STYLE.PERCENT),
        ],
      });
    }
    rows.push({
      height: 24,
      cells: [
        sCell("รวมทั้งหมด", STYLE.TOTAL_TEXT),
        nCell(catQty, STYLE.TOTAL_INTEGER),
        nCell(centsToBahtNumber(catRevCents), STYLE.TOTAL_CURRENCY),
        nCell(catRevCents > 0 ? 1 : 0, STYLE.TOTAL_PERCENT),
      ],
    });
  }

  rows.push({ cells: [] });

  // Part 2: All Menu Items (fallback to topItems when allMenuItems absent)
  const menuItems =
    data.allMenuItems && data.allMenuItems.length > 0
      ? data.allMenuItems
      : (() => {
          const parsed = data.topItems.map((it) => {
            const revCents =
              typeof it.revenueCents === "number"
                ? it.revenueCents
                : Math.round((Number(it.revenue.replace(/[฿,]/g, "")) || 0) * 100);
            return { name: it.name, qty: it.qty, revenueCents: revCents };
          });
          const totalRev = parsed.reduce((acc, item) => acc + item.revenueCents, 0);
          return parsed.map((it, idx) => ({
            rank: idx + 1,
            name: it.name,
            categoryName: "ไม่ระบุหมวดหมู่",
            qty: it.qty,
            avgUnitPriceCents: it.qty > 0 ? Math.round(it.revenueCents / it.qty) : 0,
            revenueCents: it.revenueCents,
            sharePct: totalRev > 0 ? Number(((it.revenueCents / totalRev) * 100).toFixed(1)) : 0,
          }));
        })();

  addBanner(`ส่วนที่ 2: สรุปยอดขายรายเมนูทั้งหมด (${menuItems.length} เมนู)`, STYLE.SECTION, maxCols, 24);
  rows.push({
    height: 24,
    cells: [
      sCell("อันดับ", STYLE.HEADER),
      sCell("ชื่อเมนู", STYLE.HEADER),
      sCell("หมวดหมู่", STYLE.HEADER),
      sCell("จำนวนขายได้ (ชิ้น)", STYLE.HEADER),
      sCell("ราคาเฉลี่ย/หน่วย (บาท)", STYLE.HEADER),
      sCell("ยอดขายรวม (บาท)", STYLE.HEADER),
      sCell("สัดส่วน (%)", STYLE.HEADER),
    ],
  });

  if (menuItems.length === 0) {
    rows.push({ cells: [sCell("ยังไม่มีรายการสินค้าที่ขายในช่วงเวลานี้", STYLE.NOTE)] });
  } else {
    let totalQty = 0;
    let totalRevCents = 0;
    for (const item of menuItems) {
      totalQty += item.qty;
      totalRevCents += item.revenueCents;
      rows.push({
        cells: [
          nCell(item.rank, STYLE.INTEGER),
          sCell(item.name),
          sCell(item.categoryName),
          nCell(item.qty, STYLE.INTEGER),
          nCell(centsToBahtNumber(item.avgUnitPriceCents), STYLE.CURRENCY),
          nCell(centsToBahtNumber(item.revenueCents), STYLE.CURRENCY),
          nCell(item.sharePct / 100, STYLE.PERCENT),
        ],
      });
    }
    rows.push({
      height: 24,
      cells: [
        sCell("รวมทั้งหมด", STYLE.TOTAL_TEXT),
        sCell(`${menuItems.length} เมนู`, STYLE.TOTAL_TEXT),
        eCell(STYLE.TOTAL_TEXT),
        nCell(totalQty, STYLE.TOTAL_INTEGER),
        eCell(STYLE.TOTAL_TEXT),
        nCell(centsToBahtNumber(totalRevCents), STYLE.TOTAL_CURRENCY),
        nCell(totalRevCents > 0 ? 1 : 0, STYLE.TOTAL_PERCENT),
      ],
    });
  }

  return {
    name: "หมวดหมู่และเมนู",
    rows,
    merges,
    minColWidths: [10, 28, 20, 16, 20, 18, 12],
  };
}

function buildOrdersSheet(data: SalesReportExportInput): SheetModel {
  const rows: RowSpec[] = [
    {
      height: 26,
      cells: [
        sCell("วันที่สั่ง", STYLE.HEADER),
        sCell("เวลา (ไทย)", STYLE.HEADER),
        sCell("เลขออเดอร์", STYLE.HEADER),
        sCell("โต๊ะ", STYLE.HEADER),
        sCell("สถานะออเดอร์", STYLE.HEADER),
        sCell("สถานะชำระเงิน", STYLE.HEADER),
        sCell("ช่องทางรับเงิน", STYLE.HEADER),
        sCell("เลขอ้างอิงสลิป", STYLE.HEADER),
        sCell("จำนวนชิ้น", STYLE.HEADER),
        sCell("รายการที่สั่ง", STYLE.HEADER),
        sCell("ยอดรวม (บาท)", STYLE.HEADER),
        sCell("หมายเหตุลูกค้า", STYLE.HEADER),
        sCell("เหตุผลยกเลิก", STYLE.HEADER),
      ],
    },
  ];

  for (const order of data.orderDetails ?? []) {
    rows.push({
      cells: [
        sCell(order.dateStr),
        sCell(order.timeStr),
        sCell(order.orderNumber),
        order.channel === "takeaway"
          ? sCell(`กลับบ้าน (${order.queueLabel || "-"})`)
          : typeof order.tableNumber === "number"
            ? nCell(order.tableNumber, STYLE.INTEGER)
            : eCell(),
        sCell(order.statusLabel),
        sCell(order.paymentStatusLabel),
        sCell(order.paymentMethodLabel),
        sCell(order.transferRef),
        nCell(order.itemCount, STYLE.INTEGER),
        sCell(order.itemsSummary),
        nCell(centsToBahtNumber(order.totalAmountCents), STYLE.CURRENCY),
        sCell(order.customerNote),
        sCell(order.cancellationReason),
      ],
    });
  }

  return {
    name: "รายการออเดอร์",
    rows,
    merges: [],
    freezeRow: 1,
    autoFilter: { endCol: 13, endRow: rows.length },
    minColWidths: [13, 12, 14, 14, 14, 14, 14, 18, 11, 36, 15, 22, 22],
  };
}

// --- Public Builder ---

export function buildSalesReportXlsx(data: SalesReportExportInput): Uint8Array {
  const storeName = data.store?.name || data.store?.slug || "ScanSip";
  const periodLabel =
    data.period?.startDate && data.period?.endDate
      ? data.period.startDate === data.period.endDate
        ? data.period.startDate
        : `${data.period.startDate} ถึง ${data.period.endDate}`
      : data.range;
  const exportedAt = data.period?.generatedAt ? formatBangkokTimestamp(data.period.generatedAt) : "";

  const sheets: SheetModel[] = [
    buildOverviewSheet(data, storeName, periodLabel, exportedAt),
    buildPeriodSheet(data, storeName, periodLabel),
    buildCategoryAndMenuSheet(data, storeName, periodLabel),
    buildOrdersSheet(data),
  ];

  const sst = new SharedStringTable();
  const sheetXmlFiles = sheets.map((sheet, idx) => ({
    name: `xl/worksheets/sheet${idx + 1}.xml`,
    xml: buildWorksheetXml(sheet, sst),
  }));

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    sheets
      .map(
        (_, idx) =>
          `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join("") +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.sharedStrings+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    sheets
      .map(
        (sheet, idx) =>
          `<sheet name="${escapeXml(sheet.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
      )
      .join("") +
    `</sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets
      .map(
        (_, idx) =>
          `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
      )
      .join("") +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;

  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: encodeUtf8(contentTypesXml) },
    { name: "_rels/.rels", data: encodeUtf8(rootRelsXml) },
    { name: "xl/workbook.xml", data: encodeUtf8(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: encodeUtf8(workbookRelsXml) },
    { name: "xl/styles.xml", data: encodeUtf8(buildStylesXml()) },
    { name: "xl/sharedStrings.xml", data: encodeUtf8(sst.toXml()) },
    ...sheetXmlFiles.map((file) => ({ name: file.name, data: encodeUtf8(file.xml) })),
  ];

  const { dosTime, dosDate } = toDosDateTime(data.period?.generatedAt);
  return buildStoredZip(entries, dosTime, dosDate);
}
