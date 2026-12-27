import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import PptxGenJS from 'pptxgenjs';
import type {
  CellInput,
  ChartSpec,
  DocSection,
  DocumentSpec,
  FileBlueprint,
  GeneratedFileFormat,
  PresentationSpec,
  RawFileSpec,
  SlideItem,
  SpreadsheetChartSpec,
  SpreadsheetSheet,
  SpreadsheetSpec,
} from './fileTypes.ts';
import {
  PDF_FONT_BOLD,
  PDF_FONT_MONO,
  PDF_FONT_REGULAR,
  getPresentationStylePreset,
  getThemePalette,
  inferMotifFromText,
  renderAccentPanelPng,
  renderChartPng,
  renderCornerAccentCoverPng,
  renderHeroVisualPng,
  shiftPaletteHue,
  type ThemePalette,
} from './fileVisuals.ts';

export interface BuildFileResult {
  buffer: Buffer;
  pageCount: number;
  hasCharts: boolean;
  hasImages: boolean;
}

function escapeXml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseInlineBold(text: string): Array<{ text: string; bold: boolean }> {
  const str = String(text ?? '');
  const parts: Array<{ text: string; bold: boolean }> = [];
  const regex = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(str)) !== null) {
    if (m.index > last) {
      parts.push({ text: str.slice(last, m.index), bold: false });
    }
    parts.push({ text: m[1], bold: true });
    last = regex.lastIndex;
  }
  if (last < str.length) {
    parts.push({ text: str.slice(last), bold: false });
  }
  return parts.length > 0 ? parts : [{ text: str, bold: false }];
}

function stripInlineMarkdown(text: string): string {
  return String(text ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function colIndexToLetter(zeroBased: number): string {
  let n = zeroBased + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function extractNumericVal(cell: CellInput): number | null {
  if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
  if (cell && typeof cell === 'object' && 'cached' in cell && typeof cell.cached === 'number') {
    return Number.isFinite(cell.cached) ? cell.cached : null;
  }
  if (typeof cell === 'string') {
    const cleaned = cell.replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, '');
    if (cleaned && /^-?\d+(\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function normalizeExcelFormula(raw: string): string {
  return String(raw ?? '').trim().replace(/^=+/, '');
}

function convertExcelFormulaToOpenFormula(raw: string): string {
  let f = normalizeExcelFormula(raw);
  if (!f) return '';
  // Convert A1:B10 ranges and standalone cell refs like B2 to [.B2] / [.A1:.B10]
  // Carefully skip string literals and function names followed by (
  const tokens: string[] = [];
  let inString = false;
  let buf = '';
  for (let i = 0; i < f.length; i++) {
    const ch = f[i];
    if (ch === '"') {
      if (inString) {
        buf += ch;
        tokens.push(buf);
        buf = '';
        inString = false;
      } else {
        if (buf) tokens.push(buf);
        buf = ch;
        inString = true;
      }
    } else {
      buf += ch;
    }
  }
  if (buf) tokens.push(buf);

  const converted = tokens
    .map((tok) => {
      if (tok.startsWith('"')) return tok;
      return tok
        .replace(
          /(\$?[A-Z]{1,3}\$?\d+):(\$?[A-Z]{1,3}\$?\d+)/g,
          (_m, a: string, b: string) => `[.${a}:.${b}]`,
        )
        .replace(
          /(?<![.\w$])(\$?[A-Z]{1,3}\$?\d+)(?![\w(])/g,
          (_m, ref: string) => `[.${ref}]`,
        )
        .replace(/,/g, ';');
    })
    .join('');

  return `of:=${converted}`;
}

function getPlainCellValue(cell: CellInput): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'object' && 'formula' in cell) {
    if (cell.cached !== undefined && cell.cached !== null) {
      return String(cell.cached);
    }
    return `=${normalizeExcelFormula(cell.formula)}`;
  }
  if (typeof cell === 'boolean') return cell ? 'Да' : 'Нет';
  return String(cell);
}

// ---------- DOCX BUILDER ----------
async function buildDocx(spec: DocumentSpec): Promise<BuildFileResult> {
  const theme = getThemePalette(spec.theme);
  const motif = spec.visualMotif || inferMotifFromText(`${spec.title} ${spec.subtitle || ''}`);
  const includeHero = spec.includeHeroImage !== false;
  let hasCharts = false;
  let hasImages = false;

  const children: Array<Paragraph | Table> = [];

  if (includeHero) {
    const heroPng = renderHeroVisualPng(theme, motif, spec.title, 960, 290);
    hasImages = true;
    children.push(
      new Paragraph({
        spacing: { after: 200 },
        children: [
          new ImageRun({
            data: heroPng,
            type: 'png',
            transformation: { width: 600, height: 181 },
          }),
        ],
      }),
    );
  }

  // Title banner
  children.push(
    new Paragraph({
      spacing: { before: includeHero ? 40 : 120, after: 100 },
      border: {
        bottom: { color: theme.accent, size: 18, style: BorderStyle.SINGLE, space: 8 },
      },
      children: [
        new TextRun({
          text: spec.title,
          bold: true,
          size: 44,
          color: theme.primaryDark,
          font: 'Calibri',
        }),
      ],
    }),
  );

  if (spec.subtitle) {
    children.push(
      new Paragraph({
        spacing: { before: 80, after: 120 },
        children: [
          new TextRun({
            text: spec.subtitle,
            size: 24,
            color: theme.textMuted,
            italics: true,
            font: 'Calibri',
          }),
        ],
      }),
    );
  }

  const metaParts: string[] = [];
  if (spec.author) metaParts.push(spec.author);
  if (spec.date) metaParts.push(spec.date);
  if (metaParts.length > 0) {
    children.push(
      new Paragraph({
        spacing: { after: 240 },
        children: [
          new TextRun({
            text: metaParts.join('  •  '),
            size: 19,
            color: theme.secondary,
            font: 'Calibri',
          }),
        ],
      }),
    );
  }

  for (const section of spec.sections || []) {
    if (section.pageBreakBefore) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    const level = section.level ?? 1;
    children.push(
      new Paragraph({
        heading:
          level === 1
            ? HeadingLevel.HEADING_1
            : level === 2
              ? HeadingLevel.HEADING_2
              : HeadingLevel.HEADING_3,
        spacing: { before: level === 1 ? 260 : 180, after: 100 },
        border:
          level === 1
            ? { bottom: { color: theme.border, size: 6, style: BorderStyle.SINGLE, space: 4 } }
            : undefined,
        children: [
          new TextRun({
            text: section.heading,
            bold: true,
            size: level === 1 ? 30 : level === 2 ? 25 : 22,
            color: level === 1 ? theme.primary : theme.primaryDark,
            font: 'Calibri',
          }),
        ],
      }),
    );

    for (const para of section.paragraphs || []) {
      const runs = parseInlineBold(para).map(
        (part) =>
          new TextRun({
            text: part.text,
            bold: part.bold,
            size: 22,
            color: theme.textDark,
            font: 'Calibri',
          }),
      );
      children.push(
        new Paragraph({
          spacing: { after: 110, line: 276 },
          children: runs,
        }),
      );
    }

    for (const item of section.bullets || []) {
      const runs = parseInlineBold(item).map(
        (part) =>
          new TextRun({
            text: part.text,
            bold: part.bold,
            size: 21,
            color: theme.textDark,
            font: 'Calibri',
          }),
      );
      children.push(
        new Paragraph({
          spacing: { after: 70, line: 260 },
          indent: { left: 360, hanging: 180 },
          children: [
            new TextRun({ text: '•  ', bold: true, color: theme.secondary, size: 22 }),
            ...runs,
          ],
        }),
      );
    }

    (section.numberedList || []).forEach((item, idx) => {
      const runs = parseInlineBold(item).map(
        (part) =>
          new TextRun({
            text: part.text,
            bold: part.bold,
            size: 21,
            color: theme.textDark,
            font: 'Calibri',
          }),
      );
      children.push(
        new Paragraph({
          spacing: { after: 75, line: 260 },
          indent: { left: 400, hanging: 220 },
          children: [
            new TextRun({ text: `${idx + 1}. `, bold: true, color: theme.primary, size: 21 }),
            ...runs,
          ],
        }),
      );
    });

    for (const check of section.checklist || []) {
      children.push(
        new Paragraph({
          spacing: { after: 70, line: 260 },
          indent: { left: 360, hanging: 200 },
          children: [
            new TextRun({
              text: check.done ? '☑  ' : '☐  ',
              color: check.done ? '059669' : theme.secondary,
              size: 22,
            }),
            new TextRun({
              text: stripInlineMarkdown(check.text),
              size: 21,
              color: theme.textDark,
              font: 'Calibri',
            }),
          ],
        }),
      );
    }

    if (section.callout) {
      const toneBorder =
        section.callout.tone === 'warning'
          ? 'D97706'
          : section.callout.tone === 'success'
            ? '059669'
            : section.callout.tone === 'tip'
              ? '7C3AED'
              : theme.secondary;
      const toneFill =
        section.callout.tone === 'warning'
          ? 'FEF3C7'
          : section.callout.tone === 'success'
            ? 'D1FAE5'
            : section.callout.tone === 'tip'
              ? 'EDE9FE'
              : theme.accentSoft;
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  shading: { fill: toneFill, type: ShadingType.CLEAR },
                  margins: { top: 140, bottom: 140, left: 220, right: 200 },
                  borders: {
                    left: { color: toneBorder, size: 24, style: BorderStyle.SINGLE },
                    top: { color: toneFill, size: 0, style: BorderStyle.NONE },
                    right: { color: toneFill, size: 0, style: BorderStyle.NONE },
                    bottom: { color: toneFill, size: 0, style: BorderStyle.NONE },
                  },
                  children: [
                    ...(section.callout.title
                      ? [
                          new Paragraph({
                            spacing: { after: 60 },
                            children: [
                              new TextRun({
                                text: section.callout.title,
                                bold: true,
                                size: 21,
                                color: theme.primaryDark,
                                font: 'Calibri',
                              }),
                            ],
                          }),
                        ]
                      : []),
                    new Paragraph({
                      children: [
                        new TextRun({
                          text: stripInlineMarkdown(section.callout.text),
                          size: 20,
                          color: theme.textDark,
                          font: 'Calibri',
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      );
      children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
    }

    if (section.quote) {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 120 },
          indent: { left: 420 },
          border: {
            left: { color: theme.accent, size: 18, style: BorderStyle.SINGLE, space: 12 },
          },
          children: [
            new TextRun({
              text: `«${section.quote.text}»`,
              italics: true,
              size: 22,
              color: theme.textMuted,
              font: 'Calibri',
            }),
            ...(section.quote.author
              ? [
                  new TextRun({
                    text: `  — ${section.quote.author}`,
                    bold: true,
                    size: 20,
                    color: theme.primary,
                    font: 'Calibri',
                  }),
                ]
              : []),
          ],
        }),
      );
    }

    if (section.codeBlock?.code) {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  shading: { fill: '0F172A', type: ShadingType.CLEAR },
                  margins: { top: 120, bottom: 120, left: 180, right: 180 },
                  borders: {
                    top: { color: '334155', size: 4, style: BorderStyle.SINGLE },
                    bottom: { color: '334155', size: 4, style: BorderStyle.SINGLE },
                    left: { color: theme.accent, size: 12, style: BorderStyle.SINGLE },
                    right: { color: '334155', size: 4, style: BorderStyle.SINGLE },
                  },
                  children: section.codeBlock.code.split('\n').map(
                    (line) =>
                      new Paragraph({
                        spacing: { after: 20 },
                        children: [
                          new TextRun({
                            text: line || ' ',
                            font: 'Consolas',
                            size: 18,
                            color: 'E2E8F0',
                          }),
                        ],
                      }),
                  ),
                }),
              ],
            }),
          ],
        }),
      );
      children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
    }

    if (section.table && section.table.headers.length > 0) {
      if (section.table.caption) {
        children.push(
          new Paragraph({
            spacing: { before: 80, after: 60 },
            children: [
              new TextRun({
                text: section.table.caption,
                bold: true,
                size: 19,
                color: theme.textMuted,
              }),
            ],
          }),
        );
      }
      const headerRow = new TableRow({
        tableHeader: true,
        children: section.table.headers.map(
          (h) =>
            new TableCell({
              shading: { fill: theme.primary, type: ShadingType.CLEAR },
              margins: { top: 100, bottom: 100, left: 120, right: 120 },
              borders: {
                top: { color: theme.primary, size: 4, style: BorderStyle.SINGLE },
                bottom: { color: theme.primaryDark, size: 8, style: BorderStyle.SINGLE },
                left: { color: theme.primary, size: 2, style: BorderStyle.SINGLE },
                right: { color: theme.primary, size: 2, style: BorderStyle.SINGLE },
              },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: String(h),
                      bold: true,
                      size: 19,
                      color: 'FFFFFF',
                      font: 'Calibri',
                    }),
                  ],
                }),
              ],
            }),
        ),
      });

      const bodyRows = section.table.rows.map((row, rIdx) => {
        const isLast =
          section.table!.highlightLastRow && rIdx === section.table!.rows.length - 1;
        const fill = isLast ? theme.accentSoft : rIdx % 2 === 1 ? theme.surfaceAlt : 'FFFFFF';
        return new TableRow({
          children: section.table!.headers.map(
            (_, cIdx) =>
              new TableCell({
                shading: { fill, type: ShadingType.CLEAR },
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                borders: {
                  top: { color: theme.border, size: 4, style: BorderStyle.SINGLE },
                  bottom: { color: theme.border, size: 4, style: BorderStyle.SINGLE },
                  left: { color: theme.border, size: 2, style: BorderStyle.SINGLE },
                  right: { color: theme.border, size: 2, style: BorderStyle.SINGLE },
                },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: String(row[cIdx] ?? ''),
                        bold: isLast,
                        size: 19,
                        color: theme.textDark,
                        font: 'Calibri',
                      }),
                    ],
                  }),
                ],
              }),
          ),
        });
      });

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [headerRow, ...bodyRows],
        }),
      );
      children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
    }

    if (section.chart && section.chart.labels.length > 0 && section.chart.series.length > 0) {
      const chartPng = renderChartPng(section.chart, theme, 900, 440);
      hasCharts = true;
      hasImages = true;
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 100, after: 140 },
          children: [
            new ImageRun({
              data: chartPng,
              type: 'png',
              transformation: { width: 560, height: 274 },
            }),
          ],
        }),
      );
    }
  }

  const doc = new Document({
    creator: spec.author || 'Codex AI',
    title: spec.title,
    description: spec.subtitle || spec.title,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 900 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: spec.title.slice(0, 70),
                    size: 16,
                    color: theme.textMuted,
                    font: 'Calibri',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${spec.footer || 'Создано в Codex AI'}   •   Стр. `,
                    size: 16,
                    color: theme.textMuted,
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 16,
                    color: theme.textMuted,
                  }),
                  new TextRun({
                    text: ' из ',
                    size: 16,
                    color: theme.textMuted,
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 16,
                    color: theme.textMuted,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  const estPages = Math.max(1, Math.ceil((spec.sections?.length || 1) / 2.2));
  return { buffer: Buffer.from(buffer), pageCount: estPages, hasCharts, hasImages };
}

// ---------- PDF HELPERS ----------
function registerPdfFonts(doc: PDFKit.PDFDocument): {
  regular: string;
  bold: string;
  mono: string;
} {
  let regular = 'Helvetica';
  let bold = 'Helvetica-Bold';
  let mono = 'Courier';
  if (PDF_FONT_REGULAR) {
    doc.registerFont('CodexSans', PDF_FONT_REGULAR);
    regular = 'CodexSans';
  }
  if (PDF_FONT_BOLD) {
    doc.registerFont('CodexSansBold', PDF_FONT_BOLD);
    bold = 'CodexSansBold';
  } else {
    bold = regular;
  }
  if (PDF_FONT_MONO) {
    doc.registerFont('CodexMono', PDF_FONT_MONO);
    mono = 'CodexMono';
  } else {
    mono = regular;
  }
  return { regular, bold, mono };
}

function collectPdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

// ---------- PDF DOCUMENT BUILDER ----------
async function buildPdfDocument(spec: DocumentSpec): Promise<BuildFileResult> {
  const theme = getThemePalette(spec.theme);
  const motif = spec.visualMotif || inferMotifFromText(`${spec.title} ${spec.subtitle || ''}`);
  const includeHero = spec.includeHeroImage !== false;
  let hasCharts = false;
  let hasImages = false;

  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    bufferPages: true,
    info: {
      Title: spec.title,
      Author: spec.author || 'Codex AI',
      Subject: spec.subtitle || spec.title,
    },
  });
  const fonts = registerPdfFonts(doc);
  const bufferPromise = collectPdfBuffer(doc);
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const contentW = pageW - 96;

  const ensureSpace = (needed: number) => {
    if (doc.y + needed > pageH - 64) {
      doc.addPage();
    }
  };

  if (includeHero) {
    const heroPng = renderHeroVisualPng(theme, motif, spec.title, 960, 290);
    hasImages = true;
    doc.image(heroPng, 48, 42, { width: contentW });
    doc.y = 42 + Math.round((contentW * 290) / 960) + 18;
  } else {
    doc.rect(0, 0, pageW, 10).fill(`#${theme.secondary}`);
    doc.y = 52;
  }

  // Title & subtitle
  doc.font(fonts.bold).fontSize(24).fillColor(`#${theme.primaryDark}`).text(spec.title, 48, doc.y, { width: contentW });
  doc.moveDown(0.35);
  if (spec.subtitle) {
    doc.font(fonts.regular).fontSize(12).fillColor(`#${theme.textMuted}`).text(spec.subtitle, { width: contentW });
    doc.moveDown(0.3);
  }
  const metaParts: string[] = [];
  if (spec.author) metaParts.push(spec.author);
  if (spec.date) metaParts.push(spec.date);
  if (metaParts.length > 0) {
    doc.font(fonts.regular).fontSize(9.5).fillColor(`#${theme.secondary}`).text(metaParts.join('   •   '));
    doc.moveDown(0.3);
  }
  doc
    .moveTo(48, doc.y + 2)
    .lineTo(48 + contentW, doc.y + 2)
    .lineWidth(2)
    .strokeColor(`#${theme.accent}`)
    .stroke();
  doc.moveDown(0.9);

  for (const section of spec.sections || []) {
    if (section.pageBreakBefore) {
      doc.addPage();
    }
    const level = section.level ?? 1;
    ensureSpace(level === 1 ? 68 : 48);

    if (level === 1) {
      const hy = doc.y;
      doc.rect(48, hy + 2, 4, 18).fill(`#${theme.accent}`);
      doc
        .font(fonts.bold)
        .fontSize(15.5)
        .fillColor(`#${theme.primary}`)
        .text(section.heading, 60, hy, { width: contentW - 12 });
      doc.moveDown(0.35);
    } else {
      doc
        .font(fonts.bold)
        .fontSize(level === 2 ? 12.5 : 11)
        .fillColor(`#${theme.primaryDark}`)
        .text(section.heading, 48, doc.y, { width: contentW });
      doc.moveDown(0.25);
    }

    for (const para of section.paragraphs || []) {
      const text = stripInlineMarkdown(para);
      ensureSpace(26);
      doc
        .font(fonts.regular)
        .fontSize(10.2)
        .fillColor(`#${theme.textDark}`)
        .text(text, 48, doc.y, { width: contentW, lineGap: 3 });
      doc.moveDown(0.42);
    }

    for (const bullet of section.bullets || []) {
      const text = stripInlineMarkdown(bullet);
      ensureSpace(22);
      const by = doc.y;
      doc.font(fonts.bold).fontSize(10.5).fillColor(`#${theme.secondary}`).text('•', 52, by);
      doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(`#${theme.textDark}`)
        .text(text, 66, by, { width: contentW - 18, lineGap: 2.5 });
      doc.moveDown(0.26);
    }

    (section.numberedList || []).forEach((item, idx) => {
      const text = stripInlineMarkdown(item);
      ensureSpace(22);
      const by = doc.y;
      doc.font(fonts.bold).fontSize(10).fillColor(`#${theme.primary}`).text(`${idx + 1}.`, 50, by);
      doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(`#${theme.textDark}`)
        .text(text, 68, by, { width: contentW - 20, lineGap: 2.5 });
      doc.moveDown(0.26);
    });

    for (const check of section.checklist || []) {
      ensureSpace(22);
      const by = doc.y;
      doc
        .font(fonts.bold)
        .fontSize(10.5)
        .fillColor(check.done ? '#059669' : `#${theme.secondary}`)
        .text(check.done ? '☑' : '☐', 52, by);
      doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(`#${theme.textDark}`)
        .text(stripInlineMarkdown(check.text), 68, by, { width: contentW - 20, lineGap: 2.5 });
      doc.moveDown(0.26);
    }

    if (section.callout) {
      const boxText = stripInlineMarkdown(section.callout.text);
      const titleH = section.callout.title ? 16 : 0;
      doc.font(fonts.regular).fontSize(9.6);
      const textH = doc.heightOfString(boxText, { width: contentW - 32 });
      const boxH = titleH + textH + 22;
      ensureSpace(boxH + 12);
      const toneBorder =
        section.callout.tone === 'warning'
          ? '#D97706'
          : section.callout.tone === 'success'
            ? '#059669'
            : section.callout.tone === 'tip'
              ? '#7C3AED'
              : `#${theme.secondary}`;
      const toneFill =
        section.callout.tone === 'warning'
          ? '#FEF3C7'
          : section.callout.tone === 'success'
            ? '#D1FAE5'
            : section.callout.tone === 'tip'
              ? '#EDE9FE'
              : `#${theme.accentSoft}`;
      const cy = doc.y;
      doc.roundedRect(48, cy, contentW, boxH, 6).fill(toneFill);
      doc.rect(48, cy, 4, boxH).fill(toneBorder);
      let ty = cy + 10;
      if (section.callout.title) {
        doc
          .font(fonts.bold)
          .fontSize(10)
          .fillColor(`#${theme.primaryDark}`)
          .text(section.callout.title, 62, ty, { width: contentW - 28 });
        ty += 16;
      }
      doc
        .font(fonts.regular)
        .fontSize(9.6)
        .fillColor(`#${theme.textDark}`)
        .text(boxText, 62, ty, { width: contentW - 28, lineGap: 2 });
      doc.y = cy + boxH + 12;
    }

    if (section.quote) {
      const qt = `«${section.quote.text}»${section.quote.author ? ` — ${section.quote.author}` : ''}`;
      doc.font(fonts.regular).fontSize(10);
      const qh = doc.heightOfString(qt, { width: contentW - 28 }) + 12;
      ensureSpace(qh + 10);
      const qy = doc.y;
      doc.rect(54, qy, 3, qh - 4).fill(`#${theme.accent}`);
      doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(`#${theme.textMuted}`)
        .text(qt, 66, qy + 2, { width: contentW - 28, lineGap: 2.5 });
      doc.y = qy + qh + 8;
    }

    if (section.codeBlock?.code) {
      const codeLines = section.codeBlock.code.slice(0, 3500);
      doc.font(fonts.mono).fontSize(8.3);
      const ch = Math.min(340, doc.heightOfString(codeLines, { width: contentW - 24 }) + 20);
      ensureSpace(Math.min(ch + 12, 160));
      const cy = doc.y;
      doc.roundedRect(48, cy, contentW, ch, 6).fill('#0F172A');
      doc
        .font(fonts.mono)
        .fontSize(8.3)
        .fillColor('#E2E8F0')
        .text(codeLines, 60, cy + 10, { width: contentW - 24, height: ch - 18 });
      doc.y = cy + ch + 12;
    }

    if (section.table && section.table.headers.length > 0) {
      if (section.table.caption) {
        ensureSpace(24);
        doc
          .font(fonts.bold)
          .fontSize(9.5)
          .fillColor(`#${theme.textMuted}`)
          .text(section.table.caption, 48, doc.y);
        doc.moveDown(0.3);
      }
      const cols = section.table.headers.length;
      const colW = contentW / cols;
      const drawRow = (cells: Array<string | number>, isHeader: boolean, isHighlight: boolean, rowIdx: number) => {
        doc.font(isHeader || isHighlight ? fonts.bold : fonts.regular).fontSize(8.6);
        let maxH = 22;
        for (let c = 0; c < cols; c++) {
          const h = doc.heightOfString(String(cells[c] ?? ''), { width: colW - 10 }) + 10;
          if (h > maxH) maxH = h;
        }
        maxH = Math.min(maxH, 80);
        if (doc.y + maxH > pageH - 64) {
          doc.addPage();
          if (!isHeader) {
            drawRow(section.table!.headers, true, false, -1);
          }
        }
        const ry = doc.y;
        const fill = isHeader
          ? `#${theme.primary}`
          : isHighlight
            ? `#${theme.accentSoft}`
            : rowIdx % 2 === 1
              ? `#${theme.surfaceAlt}`
              : '#FFFFFF';
        doc.rect(48, ry, contentW, maxH).fill(fill);
        doc
          .rect(48, ry, contentW, maxH)
          .lineWidth(0.5)
          .strokeColor(`#${theme.border}`)
          .stroke();
        for (let c = 0; c < cols; c++) {
          doc
            .font(isHeader || isHighlight ? fonts.bold : fonts.regular)
            .fontSize(8.6)
            .fillColor(isHeader ? '#FFFFFF' : `#${theme.textDark}`)
            .text(String(cells[c] ?? ''), 48 + c * colW + 5, ry + 5, {
              width: colW - 10,
              height: maxH - 8,
            });
        }
        doc.y = ry + maxH;
      };

      drawRow(section.table.headers, true, false, -1);
      section.table.rows.forEach((row, rIdx) => {
        const isLast =
          Boolean(section.table!.highlightLastRow) && rIdx === section.table!.rows.length - 1;
        drawRow(row, false, isLast, rIdx);
      });
      doc.moveDown(0.7);
    }

    if (section.chart && section.chart.labels.length > 0 && section.chart.series.length > 0) {
      const chartPng = renderChartPng(section.chart, theme, 900, 440);
      const drawW = contentW;
      const drawH = Math.round((drawW * 440) / 900);
      ensureSpace(drawH + 16);
      hasCharts = true;
      hasImages = true;
      doc.image(chartPng, 48, doc.y, { width: drawW });
      doc.y += drawH + 14;
    }

    doc.moveDown(0.35);
  }

  // Add page numbers & footer to all pages
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc
      .moveTo(48, pageH - 42)
      .lineTo(pageW - 48, pageH - 42)
      .lineWidth(0.5)
      .strokeColor(`#${theme.border}`)
      .stroke();
    doc
      .font(fonts.regular)
      .fontSize(8)
      .fillColor(`#${theme.textMuted}`)
      .text(
        `${spec.footer || 'Создано в Codex AI'}   •   Стр. ${i + 1} из ${range.count}`,
        48,
        pageH - 34,
        { width: contentW, align: 'center', lineBreak: false },
      );
  }

  doc.end();
  const buffer = await bufferPromise;
  return { buffer, pageCount: range.count, hasCharts, hasImages };
}

// ---------- PRESENTATION TYPOGRAPHY, DESIGN PRESETS & OPENXML ANIMATION HELPERS ----------
function resolvePresentationFonts(
  theme: ThemePalette,
  fontStyle?: PresentationSpec['fontStyle'],
): { display: string; body: string } {
  switch (fontStyle) {
    case 'editorial':
      return { display: 'Georgia', body: 'Segoe UI' };
    case 'geometric':
      return { display: 'Trebuchet MS', body: 'Segoe UI' };
    case 'executive':
      return { display: 'Cambria', body: 'Tahoma' };
    case 'classic':
      return { display: 'Palatino Linotype', body: 'Calibri' };
    case 'clean_sans':
      return { display: 'Arial', body: 'Calibri' };
    case 'humanist':
      return { display: 'Verdana', body: 'Tahoma' };
    case 'refined':
      return { display: 'Book Antiqua', body: 'Segoe UI' };
    case 'modern':
      return { display: 'Segoe UI', body: 'Calibri' };
    default:
      return { display: theme.displayFont, body: theme.bodyFont };
  }
}

interface EffectivePresentationDesign {
  theme: ThemePalette;
  designStyle: NonNullable<PresentationSpec['designStyle']>;
  coverStyle: NonNullable<PresentationSpec['coverStyle']>;
  bulletStyle: NonNullable<PresentationSpec['bulletStyle']>;
  fontStyle: NonNullable<PresentationSpec['fontStyle']>;
  transitionStyle: NonNullable<PresentationSpec['transitionStyle']>;
  animationStyle: NonNullable<PresentationSpec['animationStyle']>;
  fonts: { display: string; body: string };
}

function resolveEffectivePresentationDesign(spec: PresentationSpec): EffectivePresentationDesign {
  const preset =
    typeof spec.styleId === 'number' && Number.isFinite(spec.styleId) && spec.styleId > 0
      ? getPresentationStylePreset(spec.styleId)
      : null;

  let baseTheme = spec.theme ? getThemePalette(spec.theme) : preset?.palette || getThemePalette();
  if (spec.theme && typeof spec.accentHueShift === 'number' && spec.accentHueShift !== 0) {
    baseTheme = shiftPaletteHue(baseTheme, spec.accentHueShift);
  } else if (!spec.theme && preset) {
    baseTheme = preset.palette;
  }

  const designStyle = spec.designStyle || preset?.designStyle || (baseTheme.isDarkSlides ? 'dark_studio' : 'modern_clean');
  const coverStyle = spec.coverStyle || preset?.coverStyle || 'left_fade';
  const bulletStyle = spec.bulletStyle || preset?.bulletStyle || 'dot';
  const fontStyle = spec.fontStyle || preset?.fontStyle || baseTheme.fontStyle;
  const transitionStyle = spec.transitionStyle || preset?.transitionStyle || baseTheme.defaultTransition;
  const animationStyle = spec.animationStyle || preset?.animationStyle || baseTheme.defaultAnimation;

  // Apply full dark studio palette cleanly when requested on a light base palette
  const theme: ThemePalette =
    designStyle === 'dark_studio' && !baseTheme.isDarkSlides
      ? {
          ...baseTheme,
          bgLight: baseTheme.bgDark,
          surface: '1B1D24',
          surfaceAlt: '242731',
          border: '353947',
          textDark: 'F4F4F5',
          textMuted: 'A1A1AA',
          textLight: 'FAFAFA',
          isDarkSlides: true,
        }
      : baseTheme;

  return {
    theme,
    designStyle,
    coverStyle,
    bulletStyle,
    fontStyle,
    transitionStyle,
    animationStyle,
    fonts: resolvePresentationFonts(theme, fontStyle),
  };
}

const STATIC_SLIDE_OBJECT_NAMES = new Set([
  'codex-bg',
  'codex-scrim',
  'codex-side',
  'codex-topbar',
  'codex-footer',
  'codex-pagenum',
  'codex-decor',
]);

interface AnimatedShapeRef {
  id: number;
  name: string;
  tag: 'sp' | 'pic' | 'graphicFrame';
}

function extractSlideShapes(slideXml: string): AnimatedShapeRef[] {
  const results: AnimatedShapeRef[] = [];
  const blockRe = /<p:(sp|pic|graphicFrame)(?:\s[^>]*)?>([\s\S]*?)<\/p:\1>/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(slideXml)) !== null) {
    const tag = m[1] as 'sp' | 'pic' | 'graphicFrame';
    const body = m[2];
    const cNvPrMatch = /<p:cNvPr\s+([^>]+?)\/?\s*>/.exec(body);
    if (!cNvPrMatch) continue;
    const attrs = cNvPrMatch[1];
    const idMatch = /\bid="(\d+)"/.exec(attrs);
    const nameMatch = /\bname="([^"]*)"/.exec(attrs);
    if (!idMatch) continue;
    const id = Number(idMatch[1]);
    if (!Number.isFinite(id) || id <= 0) continue;
    const name = nameMatch ? nameMatch[1] : '';
    results.push({ id, name, tag });
  }
  return results;
}

function getTransitionInnerXml(
  style: NonNullable<PresentationSpec['transitionStyle']>,
  slideIndex: number,
  isCoverOrClosing: boolean,
): string {
  if (isCoverOrClosing && style !== 'minimal') {
    return slideIndex === 0 ? '<p:fade thruBlk="0"/>' : '<p:cover dir="l"/>';
  }
  switch (style) {
    case 'dynamic': {
      const cycle = [
        '<p:push dir="l"/>',
        '<p:split orient="vert" dir="out"/>',
        '<p:wipe dir="l"/>',
        '<p:cover dir="l"/>',
      ];
      return cycle[slideIndex % cycle.length];
    }
    case 'editorial': {
      const cycle = [
        '<p:fade thruBlk="0"/>',
        '<p:wipe dir="l"/>',
        '<p:split orient="horz" dir="out"/>',
      ];
      return cycle[slideIndex % cycle.length];
    }
    case 'energetic': {
      const cycle = [
        '<p:push dir="u"/>',
        '<p:cover dir="l"/>',
        '<p:randomBar orient="horz"/>',
        '<p:wipe dir="r"/>',
      ];
      return cycle[slideIndex % cycle.length];
    }
    case 'minimal':
      return '<p:fade thruBlk="0"/>';
    case 'smooth':
    default: {
      const cycle = [
        '<p:fade thruBlk="0"/>',
        '<p:wipe dir="l"/>',
        '<p:cover dir="l"/>',
      ];
      return cycle[slideIndex % cycle.length];
    }
  }
}

function getAnimationEffect(
  style: NonNullable<PresentationSpec['animationStyle']>,
  shapeName: string,
  animIdx: number,
): { filter: string; presetId: number; presetSubtype: number; dur: number } {
  if (shapeName === 'codex-divider') {
    return { filter: 'wipe(right)', presetId: 22, presetSubtype: 8, dur: 420 };
  }
  if (shapeName === 'codex-timeline-line') {
    return { filter: 'wipe(right)', presetId: 22, presetSubtype: 8, dur: 520 };
  }
  if (shapeName === 'codex-badge') {
    return { filter: 'fade', presetId: 10, presetSubtype: 0, dur: 320 };
  }
  if (shapeName === 'codex-chart' || shapeName === 'codex-table') {
    return style === 'zoom'
      ? { filter: 'box(out)', presetId: 16, presetSubtype: 0, dur: 540 }
      : { filter: 'wipe(up)', presetId: 22, presetSubtype: 4, dur: 540 };
  }
  switch (style) {
    case 'subtle':
      return { filter: 'fade', presetId: 10, presetSubtype: 0, dur: 420 };
    case 'zoom':
      return animIdx % 2 === 0
        ? { filter: 'box(out)', presetId: 16, presetSubtype: 0, dur: 440 }
        : { filter: 'fade', presetId: 10, presetSubtype: 0, dur: 400 };
    case 'slide':
      return shapeName.startsWith('codex-card-') || shapeName.startsWith('codex-stat-') || shapeName.startsWith('codex-step-')
        ? { filter: 'wipe(up)', presetId: 22, presetSubtype: 4, dur: 460 }
        : { filter: 'wipe(right)', presetId: 22, presetSubtype: 8, dur: 440 };
    case 'cascade':
    default: {
      if (shapeName === 'codex-title') {
        return { filter: 'wipe(right)', presetId: 22, presetSubtype: 8, dur: 460 };
      }
      if (shapeName.startsWith('codex-stat-') || shapeName.startsWith('codex-card-') || shapeName.startsWith('codex-step-')) {
        return { filter: 'wipe(up)', presetId: 22, presetSubtype: 4, dur: 440 };
      }
      return { filter: 'fade', presetId: 10, presetSubtype: 0, dur: 420 };
    }
  }
}

function getAnimationRoleRank(name: string): number {
  if (name === 'codex-badge') return 1;
  if (name === 'codex-title') return 2;
  if (name === 'codex-divider') return 3;
  if (name === 'codex-subtitle') return 4;
  if (name === 'codex-timeline-line') return 4;
  if (name === 'codex-quote-mark') return 4;
  if (name === 'codex-body' || name === 'codex-quote' || name === 'codex-chart' || name === 'codex-table') return 5;
  if (name.startsWith('codex-card-') || name.startsWith('codex-stat-') || name.startsWith('codex-step-')) {
    const num = Number(name.split('-')[2]);
    return 10 + (Number.isFinite(num) ? num : 0);
  }
  if (name === 'codex-quote-author') return 25;
  if (name === 'codex-meta') return 30;
  return 20;
}

function buildTimingXml(
  shapes: AnimatedShapeRef[],
  animationStyle: NonNullable<PresentationSpec['animationStyle']>,
): string {
  const foreground = shapes
    .filter((s) => !STATIC_SLIDE_OBJECT_NAMES.has(s.name))
    .map((s, originalIdx) => ({ s, originalIdx, rank: getAnimationRoleRank(s.name) }))
    .sort((a, b) => a.rank - b.rank || a.originalIdx - b.originalIdx)
    .map((x) => x.s);

  if (foreground.length === 0) return '';

  let nextId = 4;
  const stepDelay = animationStyle === 'subtle' ? 95 : 115;
  const effectPars: string[] = [];
  const bldEntries: string[] = [];

  // Group shapes with identical codex-card-N / codex-stat-N / codex-step-N prefix so each card animates together
  const groupDelayMap = new Map<string, number>();
  let currentStep = 0;

  foreground.forEach((shape, idx) => {
    const groupMatch = /^(codex-(?:card|stat|step)-\d+)$/.exec(shape.name);
    let delay: number;
    if (groupMatch) {
      const key = groupMatch[1];
      if (groupDelayMap.has(key)) {
        delay = groupDelayMap.get(key)!;
      } else {
        delay = currentStep * stepDelay;
        groupDelayMap.set(key, delay);
        currentStep += 1;
      }
    } else {
      delay = currentStep * stepDelay;
      currentStep += 1;
    }
    // Cap total intro cascade so slides feel crisp and responsive
    const clampedDelay = Math.min(delay, 1600);

    const eff = getAnimationEffect(animationStyle, shape.name, idx);
    const parId = nextId++;
    const setId = nextId++;
    const animId = nextId++;
    const nodeType = idx === 0 ? 'afterEffect' : 'withEffect';

    effectPars.push(`<p:par><p:cTn id="${parId}" presetID="${eff.presetId}" presetClass="entr" presetSubtype="${eff.presetSubtype}" fill="hold" grpId="0" nodeType="${nodeType}"><p:stCondLst><p:cond delay="${clampedDelay}"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${setId}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${shape.id}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:animEffect transition="in" filter="${eff.filter}"><p:cBhvr><p:cTn id="${animId}" dur="${eff.dur}"/><p:tgtEl><p:spTgt spid="${shape.id}"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>`);

    if (shape.tag === 'sp') {
      bldEntries.push(`<p:bldP spid="${shape.id}" grpId="0"/>`);
    }
  });

  const bldLstXml = bldEntries.length > 0 ? `<p:bldLst>${bldEntries.join('')}</p:bldLst>` : '';

  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effectPars.join('')}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${bldLstXml}</p:timing>`;
}

async function injectPptxTransitionsAndAnimations(
  rawBuffer: Buffer,
  slides: SlideItem[],
  theme: ThemePalette,
  spec: PresentationSpec,
): Promise<Buffer> {
  const zip = await JSZip.loadAsync(rawBuffer);
  const transitionStyle = spec.transitionStyle || theme.defaultTransition;
  const animationStyle = spec.animationStyle || theme.defaultAnimation;

  for (let i = 0; i < slides.length; i++) {
    const slidePath = `ppt/slides/slide${i + 1}.xml`;
    const file = zip.file(slidePath);
    if (!file) continue;

    let xml = await file.async('string');

    // Fix spellcheck language for Russian decks on text run properties
    xml = xml.replace(/(<a:(?:rPr|endParaRPr|defRPr)\b[^>]*?\blang=")en-US(")/g, '$1ru-RU$2');

    const slideSpec = slides[i];
    const isCoverOrClosing = slideSpec.layout === 'title' || slideSpec.layout === 'closing';
    const transitionSpeed =
      transitionStyle === 'energetic' ? 'fast' : transitionStyle === 'editorial' ? 'slow' : 'med';
    const transitionXml = `<p:transition spd="${transitionSpeed}" advClick="1">${getTransitionInnerXml(
      transitionStyle,
      i,
      isCoverOrClosing,
    )}</p:transition>`;

    const shapes = extractSlideShapes(xml);
    const timingXml = buildTimingXml(shapes, animationStyle);

    // Strip any pre-existing top-level transition/timing tags and insert strictly in ECMA-376 CT_Slide order:
    // cSld -> clrMapOvr -> transition -> timing -> extLst
    const sldEndIdx = xml.lastIndexOf('</p:sld>');
    if (sldEndIdx !== -1) {
      const clrClose = '</p:clrMapOvr>';
      const clrCloseIdx = xml.lastIndexOf(clrClose);
      const clrSelfMatch = /<p:clrMapOvr\b[^>]*\/>/.exec(xml.slice(Math.max(0, sldEndIdx - 200)));
      const tailStart =
        clrCloseIdx !== -1
          ? clrCloseIdx + clrClose.length
          : clrSelfMatch
            ? Math.max(0, sldEndIdx - 200) + clrSelfMatch.index + clrSelfMatch[0].length
            : sldEndIdx;

      const head = xml.slice(0, tailStart);
      let tail = xml.slice(tailStart, sldEndIdx);
      tail = tail.replace(/<p:transition\b[^>]*?(?:\/>|>[\s\S]*?<\/p:transition>)/g, '');
      tail = tail.replace(/<p:timing\b[^>]*>[\s\S]*?<\/p:timing>/g, '');

      const injection = `${transitionXml}${timingXml}`;
      const extIdx = tail.indexOf('<p:extLst');
      tail = extIdx !== -1 ? `${tail.slice(0, extIdx)}${injection}${tail.slice(extIdx)}` : `${tail}${injection}`;
      xml = `${head}${tail}${xml.slice(sldEndIdx)}`;
    }

    zip.file(slidePath, xml);
  }

  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}

// ---------- PDF PRESENTATION (16:9 SLIDE DECK, ZERO DARK SCRIM BOXES) ----------
async function buildPdfPresentation(spec: PresentationSpec): Promise<BuildFileResult> {
  const design = resolveEffectivePresentationDesign(spec);
  const { theme, designStyle, coverStyle, bulletStyle } = design;
  const deckMotif = spec.visualMotif || inferMotifFromText(`${spec.title} ${spec.subtitle || ''}`);
  const slides = spec.slides?.length
    ? spec.slides
    : [{ layout: 'title' as const, title: spec.title, subtitle: spec.subtitle }];
  let hasCharts = false;
  let hasImages = false;

  const W = 960;
  const H = 540;
  const doc = new PDFDocument({
    size: [W, H],
    margin: 0,
    bufferPages: true,
    info: {
      Title: spec.title,
      Author: spec.author || 'Codex AI',
      Subject: spec.subtitle || spec.title,
    },
  });
  const fonts = registerPdfFonts(doc);
  const bufferPromise = collectPdfBuffer(doc);

  slides.forEach((slide, idx) => {
    if (idx > 0) doc.addPage({ size: [W, H], margin: 0 });
    const isCover = slide.layout === 'title' || slide.layout === 'closing';
    const motif = slide.visualMotif || deckMotif;

    if (isCover) {
      hasImages = true;
      const meta = [spec.author, spec.date].filter(Boolean).join('  •  ') || spec.footer || 'Codex AI';
      const isLightCover = coverStyle === 'split_right' || (coverStyle === 'corner_accent' && !theme.isDarkSlides);
      const titleColor = isLightCover ? `#${theme.primaryDark}` : '#FFFFFF';
      const subColor = isLightCover ? `#${theme.textMuted}` : '#EAEFF5';
      const metaColor = isLightCover ? `#${theme.textMuted}` : '#D4DCE6';

      if (coverStyle === 'split_right') {
        doc.rect(0, 0, W, H).fill(`#${theme.bgLight}`);
        const sidePng = renderHeroVisualPng(theme, motif, `${spec.title}_${idx}_split`, 370, H, 'none');
        doc.image(sidePng, W - 370, 0, { width: 370, height: H });
        doc.rect(0, 0, 10, H).fill(`#${theme.primary}`);
      } else if (coverStyle === 'corner_accent') {
        const bgPng = renderCornerAccentCoverPng(theme, `${spec.title}_${idx}`, Boolean(theme.isDarkSlides), W, H);
        doc.image(bgPng, 0, 0, { width: W, height: H });
      } else {
        const fadeMode =
          coverStyle === 'editorial_bottom'
            ? 'bottom'
            : coverStyle === 'centered_minimal'
              ? 'center'
              : coverStyle === 'diagonal_sweep'
                ? 'diagonal'
                : 'left';
        const bgPng = renderHeroVisualPng(theme, motif, `${spec.title}_${idx}`, W, H, fadeMode);
        doc.image(bgPng, 0, 0, { width: W, height: H });
        doc.rect(0, 0, 8, H).fill(`#${theme.accent}`);
      }

      if (coverStyle === 'centered_minimal') {
        if (slide.badge) {
          const bw = Math.min(270, slide.badge.length * 8.4 + 36);
          doc.roundedRect((W - bw) / 2, 134, bw, 28, 14).fill(`#${theme.accent}`);
          doc
            .font(fonts.bold)
            .fontSize(10.5)
            .fillColor(`#${theme.primaryDark}`)
            .text(slide.badge.toUpperCase(), (W - bw) / 2, 142, { width: bw, align: 'center', lineBreak: false });
        }
        doc
          .font(fonts.bold)
          .fontSize(40)
          .fillColor(titleColor)
          .text(slide.title, 110, slide.badge ? 184 : 164, { width: W - 220, align: 'center', lineGap: 4 });
        doc.rect((W - 88) / 2, doc.y + 12, 88, 4).fill(`#${theme.accent}`);
        if (slide.subtitle) {
          doc
            .font(fonts.regular)
            .fontSize(17.5)
            .fillColor(subColor)
            .text(slide.subtitle, 150, doc.y + 24, { width: W - 300, align: 'center', lineGap: 4 });
        }
        doc
          .font(fonts.regular)
          .fontSize(12)
          .fillColor(metaColor)
          .text(meta, 100, H - 56, { width: W - 200, align: 'center', lineBreak: false });
        return;
      }

      const tx = 60;
      const tw = coverStyle === 'split_right' ? 485 : coverStyle === 'editorial_bottom' ? 760 : 575;
      const badgeY = coverStyle === 'editorial_bottom' ? 210 : 122;

      if (slide.badge) {
        const bw = Math.min(270, slide.badge.length * 8.2 + 30);
        doc.roundedRect(tx, badgeY, bw, 28, 14).fill(`#${isLightCover ? theme.primary : theme.accent}`);
        doc
          .font(fonts.bold)
          .fontSize(10.5)
          .fillColor(isLightCover ? '#FFFFFF' : `#${theme.primaryDark}`)
          .text(slide.badge.toUpperCase(), tx + 14, badgeY + 8, { lineBreak: false });
      }
      doc
        .font(fonts.bold)
        .fontSize(slide.layout === 'title' ? 38 : 34)
        .fillColor(titleColor)
        .text(slide.title, tx, slide.badge ? badgeY + 46 : badgeY + 26, { width: tw, lineGap: 4 });
      doc.rect(tx, doc.y + 10, 76, 4).fill(`#${theme.accent}`);
      if (slide.subtitle) {
        doc
          .font(fonts.regular)
          .fontSize(17)
          .fillColor(subColor)
          .text(slide.subtitle, tx, doc.y + 22, { width: Math.min(tw, 560), lineGap: 4 });
      }
      doc
        .font(fonts.regular)
        .fontSize(12)
        .fillColor(metaColor)
        .text(meta, tx, H - 54, { width: 520, lineBreak: false });
      return;
    }

    const isDarkSlide = Boolean(theme.isDarkSlides || slide.accentStyle === 'dark');
    const slideBg = theme.isDarkSlides ? theme.bgLight : isDarkSlide ? theme.bgDark : theme.bgLight;
    const cardBg = isDarkSlide ? (theme.isDarkSlides ? theme.surface : '1E2028') : '#FFFFFF';
    const cardBorder = isDarkSlide ? (theme.isDarkSlides ? theme.border : '323642') : theme.border;
    const headingColor = isDarkSlide ? theme.textLight : theme.primaryDark;
    const bodyColor = isDarkSlide ? 'E4E4E7' : theme.textDark;
    const mutedColor = isDarkSlide ? 'A1A1AA' : theme.textMuted;
    const rowAltBg = isDarkSlide ? (theme.isDarkSlides ? theme.surfaceAlt : '262934') : theme.surfaceAlt;
    const tableLastBg = isDarkSlide ? (theme.isDarkSlides ? theme.accentSoft : '2F3340') : theme.accentSoft;
    const badgeColor = isDarkSlide ? theme.accent : theme.secondary;

    doc.rect(0, 0, W, H).fill(`#${slideBg}`);

    const useExecBand = designStyle === 'executive' && !isDarkSlide;
    if (useExecBand) {
      doc.rect(0, 0, W, 86).fill(`#${theme.primary}`);
      doc.rect(0, 86, W, 4).fill(`#${theme.accent}`);
    } else if (designStyle === 'bold_geometric') {
      doc.rect(0, 0, W, 12).fill(`#${theme.primary}`);
      doc.rect(0, 12, 180, 4).fill(`#${theme.accent}`);
    } else if (designStyle === 'ribbon_classic') {
      doc.rect(0, 0, W, 6).fill(`#${theme.primary}`);
      doc.rect(0, 9, W, 2).fill(`#${theme.accent}`);
    } else {
      doc.rect(0, 0, W, 6).fill(`#${isDarkSlide ? theme.accent : theme.secondary}`);
    }

    const showSidePanel =
      (slide.layout === 'bullets' || slide.layout === 'quote') &&
      designStyle !== 'minimalist' &&
      designStyle !== 'executive';
    if (showSidePanel) {
      const sidePng = renderAccentPanelPng(theme, motif, `${slide.title}_${idx}`, 196, H - 6);
      hasImages = true;
      doc.image(sidePng, W - 196, 6, { width: 196, height: H - 6 });
    }

    const contentRightLimit = showSidePanel ? W - 230 : W - 52;
    const contentW = contentRightLimit - 52;

    if (useExecBand) {
      if (slide.badge) {
        doc.font(fonts.bold).fontSize(9.5).fillColor(`#${theme.accent}`).text(slide.badge.toUpperCase(), 52, 18, { lineBreak: false });
      }
      doc
        .font(fonts.bold)
        .fontSize(24)
        .fillColor('#FFFFFF')
        .text(slide.title, 52, slide.badge ? 34 : 26, { width: contentW, lineBreak: false });
    } else {
      if (designStyle === 'bold_geometric') {
        doc.rect(52, 34, 6, 48).fill(`#${theme.accent}`);
      }
      const hx = designStyle === 'bold_geometric' ? 68 : 52;
      if (slide.badge) {
        doc.font(fonts.bold).fontSize(10).fillColor(`#${badgeColor}`).text(slide.badge.toUpperCase(), hx, 28, { lineBreak: false });
      }
      doc
        .font(fonts.bold)
        .fontSize(26)
        .fillColor(`#${headingColor}`)
        .text(slide.title, hx, slide.badge ? 46 : 32, { width: contentW - (hx - 52), lineBreak: true });
      doc.rect(hx, doc.y + 6, designStyle === 'minimalist' ? 42 : 68, designStyle === 'minimalist' ? 2 : 4).fill(`#${theme.accent}`);
    }
    const bodyTop = useExecBand ? 114 : Math.max(112, doc.y + 24);

    if (slide.layout === 'bullets') {
      let y = bodyTop;
      (slide.bullets || []).slice(0, 7).forEach((b, bIdx) => {
        const markerColor = theme.chartColors[bIdx % theme.chartColors.length];
        if (bulletStyle === 'number') {
          doc.circle(64, y + 11, 11).fill(`#${isDarkSlide ? theme.secondary : theme.primary}`);
          doc.font(fonts.bold).fontSize(10.5).fillColor('#FFFFFF').text(String(bIdx + 1), 54, y + 6, { width: 20, align: 'center', lineBreak: false });
        } else if (bulletStyle === 'bar') {
          doc.rect(54, y + 2, 4, 22).fill(`#${markerColor}`);
        } else if (bulletStyle === 'square') {
          doc.rect(58, y + 6, 9, 9).fill(`#${markerColor}`);
        } else if (bulletStyle === 'pill') {
          doc.roundedRect(54, y + 7, 16, 7, 3.5).fill(`#${markerColor}`);
        } else {
          doc.circle(62, y + 10, 4.5).fill(`#${theme.accent}`);
        }
        doc
          .font(fonts.regular)
          .fontSize(15.5)
          .fillColor(`#${bodyColor}`)
          .text(stripInlineMarkdown(b), bulletStyle === 'number' ? 86 : 78, y, {
            width: contentW - 36,
            lineGap: 3,
          });
        y = doc.y + 18;
      });
    } else if (slide.layout === 'two_column' || slide.layout === 'comparison') {
      const gap = 28;
      const colW = (contentW - gap) / 2;
      const cardH = H - bodyTop - 64;
      const drawCol = (x: number, title: string, bullets: string[], accentHex: string) => {
        doc.roundedRect(x, bodyTop, colW, cardH, 12).fill(cardBg.startsWith('#') ? cardBg : `#${cardBg}`);
        doc.roundedRect(x, bodyTop, colW, cardH, 12).lineWidth(1).strokeColor(`#${cardBorder}`).stroke();
        doc.rect(x + 12, bodyTop, colW - 24, 5).fill(accentHex);
        doc
          .font(fonts.bold)
          .fontSize(17)
          .fillColor(`#${headingColor}`)
          .text(title, x + 22, bodyTop + 20, { width: colW - 44 });
        let y = doc.y + 14;
        for (const item of bullets.slice(0, 6)) {
          doc.circle(x + 28, y + 7, 3.5).fill(accentHex);
          doc
            .font(fonts.regular)
            .fontSize(13.5)
            .fillColor(`#${bodyColor}`)
            .text(stripInlineMarkdown(item), x + 40, y, { width: colW - 58, lineGap: 2.5 });
          y = doc.y + 12;
          if (y > bodyTop + cardH - 28) break;
        }
      };
      drawCol(52, slide.leftTitle || 'Ключевое', slide.leftBullets || [], `#${isDarkSlide ? theme.secondary : theme.primary}`);
      drawCol(52 + colW + gap, slide.rightTitle || 'Детали', slide.rightBullets || [], `#${theme.accent}`);
    } else if (slide.layout === 'stats') {
      const stats = (slide.stats || []).slice(0, 4);
      const count = Math.max(1, stats.length);
      const gap = 22;
      const cardW = (contentW - gap * (count - 1)) / count;
      const cardH = 224;
      const cardY = bodyTop + 30;
      stats.forEach((st, sIdx) => {
        const x = 52 + sIdx * (cardW + gap);
        const accentColor = theme.chartColors[sIdx % theme.chartColors.length];
        doc.roundedRect(x, cardY, cardW, cardH, 14).fill(cardBg.startsWith('#') ? cardBg : `#${cardBg}`);
        doc.roundedRect(x, cardY, cardW, cardH, 14).lineWidth(1).strokeColor(`#${cardBorder}`).stroke();
        doc.rect(x + 14, cardY, cardW - 28, 6).fill(`#${accentColor}`);
        doc
          .font(fonts.bold)
          .fontSize(count >= 4 ? 28 : 34)
          .fillColor(`#${isDarkSlide ? accentColor : theme.primary}`)
          .text(st.value, x + 18, cardY + 38, { width: cardW - 36, align: 'center' });
        doc
          .font(fonts.bold)
          .fontSize(14)
          .fillColor(`#${bodyColor}`)
          .text(st.label, x + 18, cardY + 106, { width: cardW - 36, align: 'center' });
        if (st.detail) {
          doc
            .font(fonts.regular)
            .fontSize(11.5)
            .fillColor(`#${mutedColor}`)
            .text(st.detail, x + 16, cardY + 146, { width: cardW - 32, align: 'center', lineGap: 2 });
        }
      });
      if (slide.subtitle) {
        doc.font(fonts.regular).fontSize(14).fillColor(`#${mutedColor}`).text(slide.subtitle, 52, cardY + cardH + 28, { width: contentW, align: 'center' });
      }
    } else if (slide.layout === 'timeline') {
      const items = (slide.timeline || []).slice(0, 5);
      const count = Math.max(1, items.length);
      const stepW = contentW / count;
      const lineY = bodyTop + 74;
      doc.moveTo(52 + stepW / 2, lineY).lineTo(52 + contentW - stepW / 2, lineY).lineWidth(3).strokeColor(`#${theme.accent}`).stroke();
      items.forEach((it, i) => {
        const cx = 52 + i * stepW + stepW / 2;
        doc.circle(cx, lineY, 24).fill(`#${isDarkSlide ? theme.secondary : theme.primary}`);
        doc.font(fonts.bold).fontSize(14).fillColor('#FFFFFF').text(it.step || String(i + 1), cx - 20, lineY - 8, { width: 40, align: 'center' });
        const boxX = 52 + i * stepW + 8;
        const boxW = stepW - 16;
        doc.roundedRect(boxX, lineY + 42, boxW, 210, 10).fill(cardBg.startsWith('#') ? cardBg : `#${cardBg}`);
        doc.roundedRect(boxX, lineY + 42, boxW, 210, 10).lineWidth(1).strokeColor(`#${cardBorder}`).stroke();
        doc.font(fonts.bold).fontSize(13.5).fillColor(`#${headingColor}`).text(it.title, boxX + 12, lineY + 58, { width: boxW - 24, align: 'center' });
        doc.font(fonts.regular).fontSize(11.5).fillColor(`#${mutedColor}`).text(it.description, boxX + 12, doc.y + 10, { width: boxW - 24, align: 'center', lineGap: 2 });
      });
    } else if (slide.layout === 'table' && slide.table && slide.table.headers.length > 0) {
      const cols = slide.table.headers.length;
      const colW = contentW / cols;
      let y = bodyTop + 10;
      const rowH = Math.min(44, Math.max(30, Math.floor((H - bodyTop - 90) / (slide.table.rows.length + 1))));
      doc.rect(52, y, contentW, rowH).fill(`#${isDarkSlide ? theme.secondary : theme.primary}`);
      slide.table.headers.forEach((h, c) => {
        doc.font(fonts.bold).fontSize(12.5).fillColor('#FFFFFF').text(String(h), 52 + c * colW + 10, y + rowH / 2 - 7, { width: colW - 20, lineBreak: false });
      });
      y += rowH;
      slide.table.rows.slice(0, 8).forEach((row, rIdx) => {
        const isLast = Boolean(slide.table!.highlightLastRow) && rIdx === slide.table!.rows.length - 1;
        const fillHex = isLast ? `#${tableLastBg}` : rIdx % 2 === 1 ? `#${rowAltBg}` : cardBg.startsWith('#') ? cardBg : `#${cardBg}`;
        doc.rect(52, y, contentW, rowH).fill(fillHex);
        doc.rect(52, y, contentW, rowH).lineWidth(0.5).strokeColor(`#${cardBorder}`).stroke();
        slide.table!.headers.forEach((_, c) => {
          doc.font(isLast ? fonts.bold : fonts.regular).fontSize(11.5).fillColor(`#${bodyColor}`).text(String(row[c] ?? ''), 52 + c * colW + 10, y + rowH / 2 - 6, { width: colW - 20, height: rowH - 8 });
        });
        y += rowH;
      });
    } else if (slide.layout === 'chart' && slide.chart) {
      const chartPng = renderChartPng(slide.chart, theme, 860, 356, isDarkSlide);
      hasCharts = true;
      hasImages = true;
      doc.image(chartPng, 52, bodyTop + 4, { width: contentW, height: Math.min(360, H - bodyTop - 62) });
    } else if (slide.layout === 'quote') {
      doc.font(fonts.bold).fontSize(72).fillColor(`#${theme.accent}`).text('«', 52, bodyTop + 10, { lineBreak: false });
      doc.font(fonts.regular).fontSize(23).fillColor(`#${headingColor}`).text(slide.quoteText || slide.subtitle || slide.title, 76, bodyTop + 68, { width: contentW - 36, lineGap: 6 });
      if (slide.quoteAuthor) {
        doc.font(fonts.bold).fontSize(15).fillColor(`#${badgeColor}`).text(`— ${slide.quoteAuthor}`, 76, doc.y + 24, { width: contentW - 36 });
      }
    }

    doc.font(fonts.regular).fontSize(10).fillColor(`#${mutedColor}`).text(spec.footer || spec.title.slice(0, 60), 52, H - 30, { width: 600, lineBreak: false });
    doc.font(fonts.bold).fontSize(10).fillColor(`#${isDarkSlide ? theme.accent : theme.primary}`).text(`${idx + 1} / ${slides.length}`, W - 120, H - 30, { width: 72, align: 'right', lineBreak: false });
  });

  doc.end();
  const buffer = await bufferPromise;
  return { buffer, pageCount: slides.length, hasCharts, hasImages };
}

// ---------- PPTX BUILDER (44+ PALETTES, 1,200+ STYLES, ZERO ALPHA/DARK BOXES, TRANSITIONS & ANIMATIONS) ----------
async function buildPptx(spec: PresentationSpec): Promise<BuildFileResult> {
  const design = resolveEffectivePresentationDesign(spec);
  const { theme, designStyle, coverStyle, bulletStyle, fonts: deckFonts } = design;
  const deckMotif = spec.visualMotif || inferMotifFromText(`${spec.title} ${spec.subtitle || ''}`);
  const slides = spec.slides?.length
    ? spec.slides
    : [{ layout: 'title' as const, title: spec.title, subtitle: spec.subtitle }];
  let hasCharts = false;
  let hasImages = false;

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9'; // 10 x 5.625 in
  pptx.author = spec.author || 'Codex AI';
  pptx.title = spec.title;
  pptx.subject = spec.subtitle || spec.title;

  const noLine = { type: 'none' as const };
  const toDataUri = (png: Buffer) => `image/png;base64,${png.toString('base64')}`;

  slides.forEach((slideSpec: SlideItem, idx: number) => {
    const slide = pptx.addSlide();
    const isCover = slideSpec.layout === 'title' || slideSpec.layout === 'closing';
    const motif = slideSpec.visualMotif || deckMotif;

    if (slideSpec.notes) {
      slide.addNotes(slideSpec.notes);
    }

    if (isCover) {
      hasImages = true;
      const meta = [spec.author, spec.date].filter(Boolean).join('  •  ') || spec.footer || 'Codex AI';
      const isLightCover = coverStyle === 'split_right' || (coverStyle === 'corner_accent' && !theme.isDarkSlides);
      const titleColor = isLightCover ? theme.primaryDark : 'FFFFFF';
      const subColor = isLightCover ? theme.textMuted : 'EAEFF5';
      const metaColor = isLightCover ? theme.textMuted : 'D4DCE6';

      // ZERO translucent overlay rectangles! Every readability fade is smoothly baked into the PNG.
      if (coverStyle === 'split_right') {
        slide.background = { color: theme.bgLight };
        const rightArt = renderHeroVisualPng(theme, motif, `${spec.title}_${idx}_split`, 420, 540, 'none');
        slide.addImage({ data: toDataUri(rightArt), x: 6.15, y: 0, w: 3.85, h: 5.625, objectName: 'codex-bg' });
        slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.11, h: 5.625, fill: { color: theme.primary }, line: noLine, objectName: 'codex-decor' });
      } else if (coverStyle === 'corner_accent') {
        const cornerPng = renderCornerAccentCoverPng(theme, `${spec.title}_${idx}`, Boolean(theme.isDarkSlides), 960, 540);
        slide.addImage({ data: toDataUri(cornerPng), x: 0, y: 0, w: 10, h: 5.625, objectName: 'codex-bg' });
      } else {
        const fadeMode =
          coverStyle === 'editorial_bottom'
            ? 'bottom'
            : coverStyle === 'centered_minimal'
              ? 'center'
              : coverStyle === 'diagonal_sweep'
                ? 'diagonal'
                : 'left';
        const heroPng = renderHeroVisualPng(theme, motif, `${spec.title}_${idx}`, 960, 540, fadeMode);
        slide.addImage({ data: toDataUri(heroPng), x: 0, y: 0, w: 10, h: 5.625, objectName: 'codex-bg' });
        slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.08, h: 5.625, fill: { color: theme.accent }, line: noLine, objectName: 'codex-decor' });
      }

      if (coverStyle === 'centered_minimal') {
        if (slideSpec.badge) {
          const bw = Math.min(3.6, slideSpec.badge.length * 0.115 + 0.6);
          slide.addShape(pptx.ShapeType.roundRect, { x: (10 - bw) / 2, y: 1.32, w: bw, h: 0.34, fill: { color: theme.accent }, line: noLine, rectRadius: 0.17, objectName: 'codex-badge' });
          slide.addText(slideSpec.badge.toUpperCase(), { x: (10 - bw) / 2, y: 1.32, w: bw, h: 0.34, fontSize: 9.5, bold: true, charSpacing: 1.4, color: theme.primaryDark, fontFace: deckFonts.body, align: 'center', valign: 'middle', lang: 'ru-RU', objectName: 'codex-badge' });
        }
        slide.addText(slideSpec.title, { x: 1.0, y: slideSpec.badge ? 1.88 : 1.62, w: 8.0, h: 1.55, fontSize: 39, bold: true, color: titleColor, fontFace: deckFonts.display, align: 'center', valign: 'middle', lineSpacingMultiple: 1.08, lang: 'ru-RU', objectName: 'codex-title' });
        slide.addShape(pptx.ShapeType.rect, { x: 4.48, y: 3.5, w: 1.04, h: 0.06, fill: { color: theme.accent }, line: noLine, objectName: 'codex-divider' });
        if (slideSpec.subtitle) {
          slide.addText(slideSpec.subtitle, { x: 1.5, y: 3.74, w: 7.0, h: 0.9, fontSize: 16.5, color: subColor, fontFace: deckFonts.body, align: 'center', lineSpacingMultiple: 1.2, lang: 'ru-RU', objectName: 'codex-subtitle' });
        }
        slide.addText(meta, { x: 1.5, y: 4.94, w: 7.0, h: 0.34, fontSize: 11, color: metaColor, fontFace: deckFonts.body, align: 'center', lang: 'ru-RU', objectName: 'codex-meta' });
        return;
      }

      const tx = 0.64;
      const tw = coverStyle === 'split_right' ? 5.1 : coverStyle === 'editorial_bottom' ? 8.2 : 6.0;
      const badgeY = coverStyle === 'editorial_bottom' ? 2.15 : 1.2;

      if (slideSpec.badge) {
        const badgeW = Math.min(3.5, slideSpec.badge.length * 0.115 + 0.56);
        slide.addShape(pptx.ShapeType.roundRect, { x: tx, y: badgeY, w: badgeW, h: 0.34, fill: { color: isLightCover ? theme.primary : theme.accent }, line: noLine, rectRadius: 0.17, objectName: 'codex-badge' });
        slide.addText(slideSpec.badge.toUpperCase(), { x: tx, y: badgeY, w: badgeW, h: 0.34, fontSize: 9.5, bold: true, charSpacing: 1.2, color: isLightCover ? 'FFFFFF' : theme.primaryDark, fontFace: deckFonts.body, align: 'center', valign: 'middle', lang: 'ru-RU', objectName: 'codex-badge' });
      }
      slide.addText(slideSpec.title, {
        x: tx,
        y: slideSpec.badge ? badgeY + 0.52 : badgeY + 0.25,
        w: tw,
        h: 1.65,
        fontSize: slideSpec.layout === 'title' ? 37 : 33,
        bold: true,
        color: titleColor,
        fontFace: deckFonts.display,
        valign: 'top',
        lineSpacingMultiple: 1.08,
        lang: 'ru-RU',
        objectName: 'codex-title',
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: tx,
        y: slideSpec.badge ? badgeY + 2.22 : badgeY + 1.98,
        w: 0.94,
        h: 0.06,
        fill: { color: theme.accent },
        line: noLine,
        objectName: 'codex-divider',
      });
      if (slideSpec.subtitle) {
        slide.addText(slideSpec.subtitle, {
          x: tx,
          y: slideSpec.badge ? badgeY + 2.42 : badgeY + 2.18,
          w: Math.min(tw, 5.8),
          h: 1.0,
          fontSize: 16,
          color: subColor,
          fontFace: deckFonts.body,
          lineSpacingMultiple: 1.2,
          lang: 'ru-RU',
          objectName: 'codex-subtitle',
        });
      }
      slide.addText(meta, { x: tx, y: 4.96, w: 5.4, h: 0.34, fontSize: 11, color: metaColor, fontFace: deckFonts.body, lang: 'ru-RU', objectName: 'codex-meta' });
      return;
    }

    // Content slide (NO translucent shapes or alpha shadows anywhere — crisp on iOS QuickLook & PowerPoint!)
    const isDarkSlide = Boolean(theme.isDarkSlides || slideSpec.accentStyle === 'dark');
    const bgColor = theme.isDarkSlides ? theme.bgLight : isDarkSlide ? theme.bgDark : theme.bgLight;
    const cardBg = isDarkSlide ? (theme.isDarkSlides ? theme.surface : '1E2028') : 'FFFFFF';
    const cardBorder = isDarkSlide ? (theme.isDarkSlides ? theme.border : '323642') : theme.border;
    const headingColor = isDarkSlide ? theme.textLight : theme.primaryDark;
    const bodyColor = isDarkSlide ? 'E4E4E7' : theme.textDark;
    const mutedColor = isDarkSlide ? 'A1A1AA' : theme.textMuted;
    const tableRowAlt = isDarkSlide ? (theme.isDarkSlides ? theme.surfaceAlt : '262934') : theme.surfaceAlt;
    const tableLastRowBg = isDarkSlide ? (theme.isDarkSlides ? theme.accentSoft : '2F3340') : theme.accentSoft;
    const badgeColor = isDarkSlide ? theme.accent : theme.secondary;

    slide.background = { color: bgColor };

    const useExecBand = designStyle === 'executive' && !isDarkSlide;
    if (useExecBand) {
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.9, fill: { color: theme.primary }, line: noLine, objectName: 'codex-topbar' });
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0.9, w: 10, h: 0.05, fill: { color: theme.accent }, line: noLine, objectName: 'codex-topbar' });
    } else if (designStyle === 'bold_geometric') {
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.14, fill: { color: theme.primary }, line: noLine, objectName: 'codex-topbar' });
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0.14, w: 2.1, h: 0.05, fill: { color: theme.accent }, line: noLine, objectName: 'codex-topbar' });
    } else if (designStyle === 'ribbon_classic') {
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.07, fill: { color: theme.primary }, line: noLine, objectName: 'codex-topbar' });
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0.11, w: 10, h: 0.025, fill: { color: theme.accent }, line: noLine, objectName: 'codex-topbar' });
    } else {
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.08, fill: { color: isDarkSlide ? theme.accent : theme.secondary }, line: noLine, objectName: 'codex-topbar' });
    }

    const showSidePanel =
      (slideSpec.layout === 'bullets' || slideSpec.layout === 'quote') &&
      designStyle !== 'minimalist' &&
      designStyle !== 'executive';
    if (showSidePanel) {
      const sidePng = renderAccentPanelPng(theme, motif, `${slideSpec.title}_${idx}`, 260, 530);
      hasImages = true;
      slide.addImage({ data: toDataUri(sidePng), x: 7.9, y: 0.08, w: 2.1, h: 5.545, objectName: 'codex-side' });
    }

    const contentW = showSidePanel ? 6.95 : 8.92;
    if (useExecBand) {
      if (slideSpec.badge) {
        slide.addText(slideSpec.badge.toUpperCase(), { x: 0.54, y: 0.15, w: contentW, h: 0.22, fontSize: 9, bold: true, charSpacing: 1.5, color: theme.accent, fontFace: deckFonts.body, lang: 'ru-RU', objectName: 'codex-badge' });
      }
      slide.addText(slideSpec.title, { x: 0.54, y: slideSpec.badge ? 0.34 : 0.2, w: contentW, h: 0.5, fontSize: 22.5, bold: true, color: 'FFFFFF', fontFace: deckFonts.display, valign: 'middle', lang: 'ru-RU', objectName: 'codex-title' });
    } else {
      const hx = designStyle === 'bold_geometric' ? 0.72 : 0.54;
      if (designStyle === 'bold_geometric') {
        slide.addShape(pptx.ShapeType.rect, { x: 0.54, y: 0.35, w: 0.08, h: 0.64, fill: { color: theme.accent }, line: noLine, objectName: 'codex-decor' });
      }
      if (slideSpec.badge) {
        slide.addText(slideSpec.badge.toUpperCase(), { x: hx, y: 0.25, w: contentW - (hx - 0.54), h: 0.24, fontSize: 9.5, bold: true, charSpacing: 1.5, color: badgeColor, fontFace: deckFonts.body, lang: 'ru-RU', objectName: 'codex-badge' });
      }
      slide.addText(slideSpec.title, { x: hx, y: slideSpec.badge ? 0.48 : 0.3, w: contentW - (hx - 0.54), h: 0.62, fontSize: 24, bold: true, color: headingColor, fontFace: deckFonts.display, lang: 'ru-RU', objectName: 'codex-title' });
      slide.addShape(pptx.ShapeType.rect, { x: hx, y: slideSpec.badge ? 1.15 : 0.99, w: designStyle === 'minimalist' ? 0.5 : 0.82, h: designStyle === 'minimalist' ? 0.035 : 0.055, fill: { color: theme.accent }, line: noLine, objectName: 'codex-divider' });
    }

    const bodyStartY = useExecBand ? 1.24 : 1.44;

    if (slideSpec.layout === 'bullets') {
      const items = (slideSpec.bullets || []).slice(0, 6);
      const count = Math.max(1, items.length);
      const slotH = Math.min(0.68, Math.max(0.5, 3.5 / count));
      items.forEach((b, bIdx) => {
        const y = bodyStartY + bIdx * slotH;
        const markerColor = theme.chartColors[bIdx % theme.chartColors.length];
        const objName = `codex-card-${bIdx}`;
        if (bulletStyle === 'number') {
          slide.addShape(pptx.ShapeType.ellipse, { x: 0.54, y: y + 0.04, w: 0.32, h: 0.32, fill: { color: isDarkSlide ? theme.secondary : theme.primary }, line: noLine, objectName: objName });
          slide.addText(String(bIdx + 1), { x: 0.54, y: y + 0.04, w: 0.32, h: 0.32, fontSize: 11, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', fontFace: deckFonts.display, objectName: objName });
        } else if (bulletStyle === 'bar') {
          slide.addShape(pptx.ShapeType.rect, { x: 0.54, y: y + 0.04, w: 0.06, h: Math.max(0.32, slotH - 0.2), fill: { color: markerColor }, line: noLine, objectName: objName });
        } else if (bulletStyle === 'square') {
          slide.addShape(pptx.ShapeType.rect, { x: 0.58, y: y + 0.13, w: 0.12, h: 0.12, fill: { color: markerColor }, line: noLine, objectName: objName });
        } else if (bulletStyle === 'pill') {
          slide.addShape(pptx.ShapeType.roundRect, { x: 0.54, y: y + 0.15, w: 0.22, h: 0.09, fill: { color: markerColor }, line: noLine, rectRadius: 0.045, objectName: objName });
        } else {
          slide.addShape(pptx.ShapeType.ellipse, { x: 0.58, y: y + 0.13, w: 0.12, h: 0.12, fill: { color: theme.accent }, line: noLine, objectName: objName });
        }
        const tx = bulletStyle === 'number' ? 0.98 : bulletStyle === 'pill' ? 0.88 : 0.82;
        slide.addText(stripInlineMarkdown(b), {
          x: tx,
          y,
          w: contentW - (tx - 0.54),
          h: slotH - 0.04,
          fontSize: 14.5,
          color: bodyColor,
          fontFace: deckFonts.body,
          valign: 'top',
          lineSpacingMultiple: 1.15,
          lang: 'ru-RU',
          objectName: objName,
        });
      });
    } else if (slideSpec.layout === 'two_column' || slideSpec.layout === 'comparison') {
      const gap = 0.34;
      const colW = (contentW - gap) / 2;
      const addCard = (cardIdx: number, x: number, title: string, items: string[], accent: string) => {
        const objName = `codex-card-${cardIdx}`;
        slide.addShape(pptx.ShapeType.roundRect, { x, y: bodyStartY, w: colW, h: 3.5, fill: { color: cardBg }, line: { color: cardBorder, width: 1 }, rectRadius: 0.12, objectName: objName });
        slide.addShape(pptx.ShapeType.rect, { x: x + 0.1, y: bodyStartY, w: colW - 0.2, h: 0.075, fill: { color: accent }, line: noLine, objectName: objName });
        slide.addText(title, { x: x + 0.26, y: bodyStartY + 0.22, w: colW - 0.52, h: 0.44, fontSize: 16.5, bold: true, color: headingColor, fontFace: deckFonts.display, lang: 'ru-RU', objectName: objName });
        items.slice(0, 5).forEach((item, ii) => {
          const iy = bodyStartY + 0.78 + ii * 0.5;
          slide.addShape(pptx.ShapeType.ellipse, { x: x + 0.26, y: iy + 0.09, w: 0.09, h: 0.09, fill: { color: accent }, line: noLine, objectName: objName });
          slide.addText(stripInlineMarkdown(item), { x: x + 0.44, y: iy, w: colW - 0.66, h: 0.46, fontSize: 12.5, color: bodyColor, fontFace: deckFonts.body, valign: 'top', lang: 'ru-RU', objectName: objName });
        });
      };
      addCard(0, 0.54, slideSpec.leftTitle || 'Ключевое', slideSpec.leftBullets || [], isDarkSlide ? theme.secondary : theme.primary);
      addCard(1, 0.54 + colW + gap, slideSpec.rightTitle || 'Детали', slideSpec.rightBullets || [], theme.accent);
    } else if (slideSpec.layout === 'stats') {
      const stats = (slideSpec.stats || []).slice(0, 4);
      const count = Math.max(1, stats.length);
      const gap = 0.25;
      const cardW = (contentW - gap * (count - 1)) / count;
      stats.forEach((st, sIdx) => {
        const objName = `codex-stat-${sIdx}`;
        const x = 0.54 + sIdx * (cardW + gap);
        const color = theme.chartColors[sIdx % theme.chartColors.length];
        slide.addShape(pptx.ShapeType.roundRect, { x, y: bodyStartY + 0.24, w: cardW, h: 2.52, fill: { color: cardBg }, line: { color: cardBorder, width: 1 }, rectRadius: 0.14, objectName: objName });
        slide.addShape(pptx.ShapeType.rect, { x: x + 0.12, y: bodyStartY + 0.24, w: cardW - 0.24, h: 0.08, fill: { color }, line: noLine, objectName: objName });
        slide.addText(st.value, { x: x + 0.14, y: bodyStartY + 0.62, w: cardW - 0.28, h: 0.76, fontSize: count >= 4 ? 26 : 32, bold: true, color: isDarkSlide ? color : theme.primary, align: 'center', fontFace: deckFonts.display, lang: 'ru-RU', objectName: objName });
        slide.addText(st.label, { x: x + 0.14, y: bodyStartY + 1.42, w: cardW - 0.28, h: 0.46, fontSize: 13.5, bold: true, color: bodyColor, align: 'center', fontFace: deckFonts.body, lang: 'ru-RU', objectName: objName });
        if (st.detail) {
          slide.addText(st.detail, { x: x + 0.14, y: bodyStartY + 1.92, w: cardW - 0.28, h: 0.64, fontSize: 11, color: mutedColor, align: 'center', fontFace: deckFonts.body, lang: 'ru-RU', objectName: objName });
        }
      });
      if (slideSpec.subtitle) {
        slide.addText(slideSpec.subtitle, { x: 0.54, y: bodyStartY + 3.04, w: contentW, h: 0.4, fontSize: 12.5, color: mutedColor, align: 'center', fontFace: deckFonts.body, lang: 'ru-RU', objectName: 'codex-subtitle' });
      }
    } else if (slideSpec.layout === 'timeline') {
      const items = (slideSpec.timeline || []).slice(0, 5);
      const count = Math.max(1, items.length);
      const stepW = contentW / count;
      const lineY = bodyStartY + 0.58;
      slide.addShape(pptx.ShapeType.line, { x: 0.54 + stepW / 2, y: lineY, w: Math.max(0.1, contentW - stepW), h: 0, line: { color: theme.accent, width: 3 }, objectName: 'codex-timeline-line' });
      items.forEach((it, i) => {
        const objName = `codex-step-${i}`;
        const cx = 0.54 + i * stepW + stepW / 2;
        slide.addShape(pptx.ShapeType.ellipse, { x: cx - 0.29, y: lineY - 0.29, w: 0.58, h: 0.58, fill: { color: isDarkSlide ? theme.secondary : theme.primary }, line: noLine, objectName: objName });
        slide.addText(it.step || String(i + 1), { x: cx - 0.29, y: lineY - 0.29, w: 0.58, h: 0.58, fontSize: 13.5, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', fontFace: deckFonts.display, lang: 'ru-RU', objectName: objName });
        const bx = 0.54 + i * stepW + 0.08;
        const bw = stepW - 0.16;
        slide.addShape(pptx.ShapeType.roundRect, { x: bx, y: lineY + 0.48, w: bw, h: 2.28, fill: { color: cardBg }, line: { color: cardBorder, width: 1 }, rectRadius: 0.11, objectName: objName });
        slide.addShape(pptx.ShapeType.rect, { x: bx + 0.12, y: lineY + 0.48, w: bw - 0.24, h: 0.06, fill: { color: theme.chartColors[i % theme.chartColors.length] }, line: noLine, objectName: objName });
        slide.addText(it.title, { x: bx + 0.12, y: lineY + 0.64, w: bw - 0.24, h: 0.55, fontSize: 12.5, bold: true, color: headingColor, align: 'center', fontFace: deckFonts.display, lang: 'ru-RU', objectName: objName });
        slide.addText(it.description, { x: bx + 0.12, y: lineY + 1.22, w: bw - 0.24, h: 1.38, fontSize: 10.5, color: mutedColor, align: 'center', fontFace: deckFonts.body, lineSpacingMultiple: 1.15, lang: 'ru-RU', objectName: objName });
      });
    } else if (slideSpec.layout === 'table' && slideSpec.table && slideSpec.table.headers.length > 0) {
      const tableRows: PptxGenJS.TableRow[] = [
        slideSpec.table.headers.map((h) => ({
          text: String(h),
          options: { bold: true, color: 'FFFFFF', fill: { color: isDarkSlide ? theme.secondary : theme.primary }, fontSize: 12, fontFace: deckFonts.display, align: 'left' as const, valign: 'middle' as const, lang: 'ru-RU' },
        })),
        ...slideSpec.table.rows.slice(0, 9).map((row, rIdx) => {
          const isLast = Boolean(slideSpec.table!.highlightLastRow) && rIdx === slideSpec.table!.rows.length - 1;
          return slideSpec.table!.headers.map((_, cIdx) => ({
            text: String(row[cIdx] ?? ''),
            options: { bold: isLast, color: bodyColor, fill: { color: isLast ? tableLastRowBg : rIdx % 2 === 1 ? tableRowAlt : cardBg }, fontSize: 11, fontFace: deckFonts.body, valign: 'middle' as const, lang: 'ru-RU' },
          }));
        }),
      ];
      slide.addTable(tableRows, { x: 0.54, y: bodyStartY, w: contentW, border: { type: 'solid', color: cardBorder, pt: 0.75 }, rowH: 0.42, objectName: 'codex-table' });
    } else if (slideSpec.layout === 'chart' && slideSpec.chart && slideSpec.chart.labels.length > 0 && slideSpec.chart.series.length > 0) {
      hasCharts = true;
      const chartData = slideSpec.chart.series.map((s) => ({
        name: s.name || 'Значение',
        labels: slideSpec.chart!.labels,
        values: slideSpec.chart!.labels.map((_, i) => Number(s.values[i]) || 0),
      }));
      const pptxType =
        slideSpec.chart.type === 'pie'
          ? pptx.ChartType.doughnut
          : slideSpec.chart.type === 'line'
            ? pptx.ChartType.line
            : pptx.ChartType.bar;
      slide.addChart(pptxType, chartData, {
        x: 0.54,
        y: bodyStartY - 0.04,
        w: contentW,
        h: 3.64,
        barDir: slideSpec.chart.type === 'bar' ? 'bar' : 'col',
        chartColors: theme.chartColors,
        showTitle: Boolean(slideSpec.chart.title),
        title: slideSpec.chart.title,
        titleColor: headingColor,
        titleFontFace: deckFonts.display,
        titleFontSize: 13.5,
        showLegend: slideSpec.chart.series.length > 1 || slideSpec.chart.type === 'pie',
        legendPos: slideSpec.chart.type === 'pie' ? 'r' : 'b',
        legendColor: mutedColor,
        legendFontFace: deckFonts.body,
        catAxisLabelColor: bodyColor,
        catAxisLabelFontFace: deckFonts.body,
        valAxisLabelColor: mutedColor,
        valAxisLabelFontFace: deckFonts.body,
        valGridLine: { color: cardBorder, style: 'dash', size: 0.75 },
        showValue: slideSpec.chart.labels.length <= 10,
        dataLabelColor: isDarkSlide ? 'FFFFFF' : theme.textDark,
        dataLabelFontFace: deckFonts.body,
        dataLabelFontSize: 9,
        objectName: 'codex-chart',
      });
    } else if (slideSpec.layout === 'quote') {
      slide.addText('«', { x: 0.5, y: bodyStartY + 0.02, w: 0.8, h: 0.82, fontSize: 64, bold: true, color: theme.accent, fontFace: deckFonts.display, objectName: 'codex-quote-mark' });
      slide.addText(slideSpec.quoteText || slideSpec.subtitle || slideSpec.title, { x: 0.82, y: bodyStartY + 0.62, w: contentW - 0.52, h: 2.15, fontSize: 21.5, italic: true, color: headingColor, fontFace: deckFonts.display, lineSpacingMultiple: 1.24, lang: 'ru-RU', objectName: 'codex-quote' });
      if (slideSpec.quoteAuthor) {
        slide.addText(`— ${slideSpec.quoteAuthor}`, { x: 0.82, y: bodyStartY + 2.78, w: contentW - 0.52, h: 0.4, fontSize: 14, bold: true, color: badgeColor, fontFace: deckFonts.body, lang: 'ru-RU', objectName: 'codex-quote-author' });
      }
    }

    slide.addText(spec.footer || spec.title.slice(0, 65), { x: 0.54, y: 5.2, w: 6.5, h: 0.28, fontSize: 9.5, color: mutedColor, fontFace: deckFonts.body, lang: 'ru-RU', objectName: 'codex-footer' });
    if (!showSidePanel) {
      slide.addText(`${idx + 1} / ${slides.length}`, { x: 8.6, y: 5.2, w: 0.86, h: 0.28, fontSize: 9.5, bold: true, color: isDarkSlide ? theme.accent : theme.primary, align: 'right', fontFace: deckFonts.body, objectName: 'codex-pagenum' });
    }
  });

  const out = await pptx.write({ outputType: 'nodebuffer' });
  const rawBuffer = Buffer.isBuffer(out) ? out : Buffer.from(out as Uint8Array);
  const buffer = await injectPptxTransitionsAndAnimations(rawBuffer, slides, theme, {
    ...spec,
    transitionStyle: design.transitionStyle,
    animationStyle: design.animationStyle,
  });
  return { buffer, pageCount: slides.length, hasCharts, hasImages };
}

// ---------- XLSX NATIVE OOXML CHART INJECTOR ----------
function buildOoxmlChartXml(
  chart: SpreadsheetChartSpec,
  sheet: SpreadsheetSheet,
  headerRowExcel: number, // 1-based Excel row number of headers
  firstDataRowExcel: number,
  lastDataRowExcel: number,
  theme: ThemePalette,
): string {
  const safeSheetName = sheet.name.replace(/'/g, "''");
  const catCol = colIndexToLetter(Math.max(0, Math.min(sheet.columns.length - 1, chart.categoryCol || 0)));
  const catFormula = `'${safeSheetName}'!$${catCol}$${firstDataRowExcel}:$${catCol}$${lastDataRowExcel}`;
  const validValueCols = (chart.valueCols || [])
    .filter((c) => c >= 0 && c < sheet.columns.length)
    .slice(0, 5);
  if (validValueCols.length === 0) {
    // Fallback to column 1 if present
    validValueCols.push(sheet.columns.length > 1 ? 1 : 0);
  }

  const seriesXml = validValueCols
    .map((colIdx, sIdx) => {
      const colL = colIndexToLetter(colIdx);
      const valFormula = `'${safeSheetName}'!$${colL}$${firstDataRowExcel}:$${colL}$${lastDataRowExcel}`;
      const headerFormula = `'${safeSheetName}'!$${colL}$${headerRowExcel}`;
      const color = theme.chartColors[sIdx % theme.chartColors.length];
      return `
        <c:ser>
          <c:idx val="${sIdx}"/>
          <c:order val="${sIdx}"/>
          <c:tx><c:strRef><c:f>${escapeXml(headerFormula)}</c:f></c:strRef></c:tx>
          <c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>
          <c:cat><c:strRef><c:f>${escapeXml(catFormula)}</c:f></c:strRef></c:cat>
          <c:val><c:numRef><c:f>${escapeXml(valFormula)}</c:f></c:numRef></c:val>
        </c:ser>`;
    })
    .join('');

  let plotAreaInner = '';
  if (chart.type === 'pie') {
    plotAreaInner = `
      <c:pieChart>
        <c:varyColors val="1"/>
        ${seriesXml}
        <c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="1"/><c:showSerName val="0"/><c:showPercent val="1"/></c:dLbls>
      </c:pieChart>`;
  } else if (chart.type === 'line') {
    plotAreaInner = `
      <c:lineChart>
        <c:grouping val="standard"/>
        <c:varyColors val="0"/>
        ${seriesXml}
        <c:axId val="1001"/><c:axId val="1002"/>
      </c:lineChart>
      <c:catAx>
        <c:axId val="1001"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/><c:axPos val="b"/>
        <c:tickLblPos val="nextTo"/>
        <c:crossAx val="1002"/><c:crosses val="autoZero"/>
      </c:catAx>
      <c:valAx>
        <c:axId val="1002"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/><c:axPos val="l"/>
        <c:majorGridlines/>
        <c:tickLblPos val="nextTo"/>
        <c:crossAx val="1001"/><c:crosses val="autoZero"/>
      </c:valAx>`;
  } else {
    const dir = chart.type === 'bar' ? 'bar' : 'col';
    plotAreaInner = `
      <c:barChart>
        <c:barDir val="${dir}"/>
        <c:grouping val="clustered"/>
        <c:varyColors val="0"/>
        ${seriesXml}
        <c:gapWidth val="120"/>
        <c:axId val="1001"/><c:axId val="1002"/>
      </c:barChart>
      <c:catAx>
        <c:axId val="1001"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/><c:axPos val="${dir === 'bar' ? 'l' : 'b'}"/>
        <c:tickLblPos val="nextTo"/>
        <c:crossAx val="1002"/><c:crosses val="autoZero"/>
      </c:catAx>
      <c:valAx>
        <c:axId val="1002"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/><c:axPos val="${dir === 'bar' ? 'b' : 'l'}"/>
        <c:majorGridlines/>
        <c:tickLblPos val="nextTo"/>
        <c:crossAx val="1001"/><c:crosses val="autoZero"/>
      </c:valAx>`;
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
              xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
              xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:lang val="ru-RU"/>
  <c:roundedCorners val="1"/>
  <c:chart>
    <c:title>
      <c:tx>
        <c:rich>
          <a:bodyPr/><a:lstStyle/>
          <a:p><a:r><a:rPr lang="ru-RU" sz="1300" b="1"><a:solidFill><a:srgbClr val="${theme.primaryDark}"/></a:solidFill></a:rPr><a:t>${escapeXml(chart.title || 'Диаграмма')}</a:t></a:r></a:p>
        </c:rich>
      </c:tx>
      <c:overlay val="0"/>
    </c:title>
    <c:autoTitleDeleted val="0"/>
    <c:plotArea>
      <c:layout/>
      ${plotAreaInner}
    </c:plotArea>
    <c:legend>
      <c:legendPos val="${chart.type === 'pie' ? 'r' : 'b'}"/>
      <c:overlay val="0"/>
    </c:legend>
    <c:plotVisOnly val="1"/>
  </c:chart>
</c:chartSpace>`;
}

async function injectOoxmlChartsIntoXlsx(
  xlsxBuffer: Buffer,
  chartPlacements: Array<{
    sheetIndex: number; // 1-based worksheet XML index
    chart: SpreadsheetChartSpec;
    sheet: SpreadsheetSheet;
    headerRowExcel: number;
    firstDataRowExcel: number;
    lastDataRowExcel: number;
    fromCol: number;
    fromRow: number;
    toCol: number;
    toRow: number;
  }>,
  theme: ThemePalette,
): Promise<Buffer> {
  if (chartPlacements.length === 0) return xlsxBuffer;
  const zip = await JSZip.loadAsync(xlsxBuffer);
  const contentTypesFile = zip.file('[Content_Types].xml');
  if (!contentTypesFile) return xlsxBuffer;
  let contentTypesXml = await contentTypesFile.async('string');

  // Group charts by worksheet index
  const bySheet = new Map<number, typeof chartPlacements>();
  for (const p of chartPlacements) {
    const arr = bySheet.get(p.sheetIndex) ?? [];
    arr.push(p);
    bySheet.set(p.sheetIndex, arr);
  }

  let globalChartIdx = 1;
  let globalDrawingIdx = 1;

  for (const [sheetIdx, placements] of bySheet.entries()) {
    const sheetXmlPath = `xl/worksheets/sheet${sheetIdx}.xml`;
    const sheetXmlFile = zip.file(sheetXmlPath);
    if (!sheetXmlFile) continue;

    const drawingIdx = globalDrawingIdx++;
    const drawingPath = `xl/drawings/drawing${drawingIdx}.xml`;
    const drawingRelsPath = `xl/drawings/_rels/drawing${drawingIdx}.xml.rels`;
    const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetIdx}.xml.rels`;

    const drawingRelsEntries: string[] = [];
    const anchorXmls: string[] = [];

    for (const p of placements) {
      const chartIdx = globalChartIdx++;
      const chartPath = `xl/charts/chart${chartIdx}.xml`;
      const chartXml = buildOoxmlChartXml(
        p.chart,
        p.sheet,
        p.headerRowExcel,
        p.firstDataRowExcel,
        p.lastDataRowExcel,
        theme,
      );
      zip.file(chartPath, chartXml);
      contentTypesXml = contentTypesXml.replace(
        '</Types>',
        `<Override PartName="/${chartPath}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`,
      );

      const relId = `rIdChart${chartIdx}`;
      drawingRelsEntries.push(
        `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartIdx}.xml"/>`,
      );

      anchorXmls.push(`
        <xdr:twoCellAnchor>
          <xdr:from><xdr:col>${p.fromCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
          <xdr:to><xdr:col>${p.toCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
          <xdr:graphicFrame macro="">
            <xdr:nvGraphicFramePr>
              <xdr:cNvPr id="${chartIdx + 1}" name="Chart ${chartIdx}"/>
              <xdr:cNvGraphicFramePr/>
            </xdr:nvGraphicFramePr>
            <xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>
            <a:graphic>
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
                <c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/>
              </a:graphicData>
            </a:graphic>
          </xdr:graphicFrame>
          <xdr:clientData/>
        </xdr:twoCellAnchor>`);
    }

    const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
          xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  ${anchorXmls.join('')}
</xdr:wsDr>`;
    const drawingRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${drawingRelsEntries.join('')}
</Relationships>`;

    zip.file(drawingPath, drawingXml);
    zip.file(drawingRelsPath, drawingRelsXml);
    contentTypesXml = contentTypesXml.replace(
      '</Types>',
      `<Override PartName="/${drawingPath}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`,
    );

    const drawingRelId = `rIdDrawing${drawingIdx}`;
    const existingRelsFile = zip.file(sheetRelsPath);
    if (existingRelsFile) {
      let relsXml = await existingRelsFile.async('string');
      relsXml = relsXml.replace(
        '</Relationships>',
        `<Relationship Id="${drawingRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingIdx}.xml"/></Relationships>`,
      );
      zip.file(sheetRelsPath, relsXml);
    } else {
      zip.file(
        sheetRelsPath,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="${drawingRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingIdx}.xml"/>
</Relationships>`,
      );
    }

    let sheetXml = await sheetXmlFile.async('string');
    if (!sheetXml.includes(`r:id="${drawingRelId}"`)) {
      if (sheetXml.includes('</worksheet>')) {
        sheetXml = sheetXml.replace('</worksheet>', `<drawing r:id="${drawingRelId}"/></worksheet>`);
      }
      if (!sheetXml.includes('xmlns:r=')) {
        sheetXml = sheetXml.replace(
          '<worksheet ',
          '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ',
        );
      }
      zip.file(sheetXmlPath, sheetXml);
    }
  }

  zip.file('[Content_Types].xml', contentTypesXml);
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

function getExcelNumFmt(fmt: string | undefined, currencySymbol = '₽'): string | undefined {
  switch (fmt) {
    case 'currency':
      return `#,##0.00 "${currencySymbol.replace(/"/g, '')}"`;
    case 'percent':
      return '0.0%';
    case 'integer':
      return '#,##0';
    case 'decimal':
      return '#,##0.00';
    case 'date':
      return 'dd.mm.yyyy';
    default:
      return undefined;
  }
}

function sanitizeSheetName(raw: string, fallback: string): string {
  const cleaned = (raw || fallback).replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31);
  return cleaned || fallback;
}

// ---------- XLSX BUILDER ----------
async function buildXlsx(spec: SpreadsheetSpec): Promise<BuildFileResult> {
  const theme = getThemePalette(spec.theme);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Codex AI';
  wb.created = new Date();
  wb.title = spec.title;

  const sheets = spec.sheets?.length ? spec.sheets : [{ name: 'Лист 1', columns: [{ header: 'Данные' }], rows: [] }];
  const chartPlacements: Array<{
    sheetIndex: number;
    chart: SpreadsheetChartSpec;
    sheet: SpreadsheetSheet;
    headerRowExcel: number;
    firstDataRowExcel: number;
    lastDataRowExcel: number;
    fromCol: number;
    fromRow: number;
    toCol: number;
    toRow: number;
  }> = [];

  const usedNames = new Set<string>();
  sheets.forEach((sheetSpec, sIdx) => {
    let sheetName = sanitizeSheetName(sheetSpec.name, `Лист ${sIdx + 1}`);
    if (usedNames.has(sheetName)) {
      sheetName = sanitizeSheetName(`${sheetName.slice(0, 27)}_${sIdx + 1}`, `Лист ${sIdx + 1}`);
    }
    usedNames.add(sheetName);
    const ws = wb.addWorksheet(sheetName);
    const colCount = Math.max(1, sheetSpec.columns.length);

    let currentRow = 1;
    // Title row
    const titleText = sheetSpec.title || spec.title;
    ws.mergeCells(currentRow, 1, currentRow, colCount);
    const titleCell = ws.getCell(currentRow, 1);
    titleCell.value = titleText;
    titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${theme.primaryDark}` } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(currentRow).height = 30;
    currentRow += 1;

    if (sheetSpec.subtitle || spec.subtitle) {
      ws.mergeCells(currentRow, 1, currentRow, colCount);
      const subCell = ws.getCell(currentRow, 1);
      subCell.value = sheetSpec.subtitle || spec.subtitle || '';
      subCell.font = { name: 'Calibri', size: 10.5, italic: true, color: { argb: `FF${theme.textMuted}` } };
      subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${theme.accentSoft}` } };
      subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      ws.getRow(currentRow).height = 22;
      currentRow += 1;
    }

    // Blank spacer row
    ws.getRow(currentRow).height = 8;
    currentRow += 1;

    const headerRowExcel = currentRow;
    const headerRow = ws.getRow(headerRowExcel);
    headerRow.height = 26;
    sheetSpec.columns.forEach((col, cIdx) => {
      const cell = headerRow.getCell(cIdx + 1);
      cell.value = col.header;
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${theme.primary}` } };
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: `FF${theme.primaryDark}` } },
        bottom: { style: 'medium', color: { argb: `FF${theme.accent}` } },
        left: { style: 'thin', color: { argb: `FF${theme.primary}` } },
        right: { style: 'thin', color: { argb: `FF${theme.primary}` } },
      };
    });
    currentRow += 1;

    const firstDataRowExcel = currentRow;
    const colWidths = sheetSpec.columns.map((c) =>
      Math.max(12, Math.min(48, c.width || Math.max(12, c.header.length + 5))),
    );

    const assignCell = (excelCell: ExcelJS.Cell, input: CellInput, format?: string) => {
      if (input && typeof input === 'object' && 'formula' in input) {
        const formula = normalizeExcelFormula(input.formula);
        excelCell.value = {
          formula,
          ...(input.cached !== undefined ? { result: input.cached } : {}),
        };
      } else {
        excelCell.value = input as ExcelJS.CellValue;
      }
      const numFmt = getExcelNumFmt(format, spec.currencySymbol || '₽');
      if (numFmt && format !== 'text') {
        excelCell.numFmt = numFmt;
      }
    };

    sheetSpec.rows.forEach((rowVals, rIdx) => {
      const excelRow = ws.getRow(currentRow);
      excelRow.height = 21;
      const bg = rIdx % 2 === 1 ? `FF${theme.surfaceAlt}` : 'FFFFFFFF';
      sheetSpec.columns.forEach((col, cIdx) => {
        const val = rowVals[cIdx] ?? null;
        const cell = excelRow.getCell(cIdx + 1);
        assignCell(cell, val, col.format);
        cell.font = { name: 'Calibri', size: 10.5, color: { argb: `FF${theme.textDark}` } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = {
          top: { style: 'thin', color: { argb: `FF${theme.border}` } },
          bottom: { style: 'thin', color: { argb: `FF${theme.border}` } },
          left: { style: 'thin', color: { argb: `FF${theme.border}` } },
          right: { style: 'thin', color: { argb: `FF${theme.border}` } },
        };
        const isNum =
          typeof val === 'number' ||
          (val && typeof val === 'object' && 'formula' in val) ||
          col.format === 'currency' ||
          col.format === 'integer' ||
          col.format === 'decimal' ||
          col.format === 'percent';
        cell.alignment = { vertical: 'middle', horizontal: isNum ? 'right' : 'left', wrapText: true };

        const displayLen = getPlainCellValue(val).length + 3;
        if (displayLen > colWidths[cIdx]) {
          colWidths[cIdx] = Math.min(48, displayLen);
        }
      });
      currentRow += 1;
    });

    const lastDataRowExcel = Math.max(firstDataRowExcel, currentRow - 1);

    if (sheetSpec.summaryRow) {
      const excelRow = ws.getRow(currentRow);
      excelRow.height = 24;
      sheetSpec.columns.forEach((col, cIdx) => {
        const raw =
          cIdx === 0 && sheetSpec.summaryRow!.cells[0] === undefined
            ? sheetSpec.summaryRow!.label || 'Итого'
            : sheetSpec.summaryRow!.cells[cIdx] ?? null;
        const cell = excelRow.getCell(cIdx + 1);
        assignCell(cell, raw, col.format);
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: `FF${theme.primaryDark}` } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${theme.accentSoft}` } };
        cell.border = {
          top: { style: 'medium', color: { argb: `FF${theme.primary}` } },
          bottom: { style: 'double', color: { argb: `FF${theme.primaryDark}` } },
          left: { style: 'thin', color: { argb: `FF${theme.border}` } },
          right: { style: 'thin', color: { argb: `FF${theme.border}` } },
        };
        const isNum =
          cIdx > 0 &&
          (typeof raw === 'number' || (raw && typeof raw === 'object' && 'formula' in raw));
        cell.alignment = { vertical: 'middle', horizontal: isNum ? 'right' : 'left' };
      });
      currentRow += 1;
    }

    if (sheetSpec.notes) {
      currentRow += 1;
      ws.mergeCells(currentRow, 1, currentRow, colCount);
      const nCell = ws.getCell(currentRow, 1);
      nCell.value = sheetSpec.notes;
      nCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: `FF${theme.textMuted}` } };
      currentRow += 1;
    }

    colWidths.forEach((w, idx) => {
      ws.getColumn(idx + 1).width = w;
    });

    if (sheetSpec.freezeHeader !== false) {
      ws.views = [{ state: 'frozen', ySplit: headerRowExcel }];
    }

    // Queue native OOXML charts
    if (Array.isArray(sheetSpec.charts) && sheetSpec.rows.length >= 1) {
      sheetSpec.charts.slice(0, 3).forEach((ch, cIdx) => {
        const startOff = Math.max(0, ch.startDataRow ?? 0);
        const endOff = Math.min(sheetSpec.rows.length - 1, ch.endDataRow ?? sheetSpec.rows.length - 1);
        const fromCol = ch.anchorCol ?? (cIdx === 0 ? 0 : Math.min(colCount + 1, 7));
        const fromRow = ch.anchorRow ?? currentRow + 1 + cIdx * 16;
        const wCols = ch.widthCols ?? Math.max(5, Math.min(colCount, 7));
        const hRows = ch.heightRows ?? 15;
        chartPlacements.push({
          sheetIndex: sIdx + 1,
          chart: ch,
          sheet: { ...sheetSpec, name: sheetName },
          headerRowExcel,
          firstDataRowExcel: firstDataRowExcel + startOff,
          lastDataRowExcel: Math.max(firstDataRowExcel + startOff, firstDataRowExcel + endOff),
          fromCol,
          fromRow,
          toCol: fromCol + wCols,
          toRow: fromRow + hRows,
        });
      });
    }
  });

  const rawBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  const finalBuf = await injectOoxmlChartsIntoXlsx(rawBuf, chartPlacements, theme);
  return {
    buffer: finalBuf,
    pageCount: sheets.length,
    hasCharts: chartPlacements.length > 0,
    hasImages: false,
  };
}

// ---------- ODS BUILDER (WITH OPENFORMULA FORMULAS) ----------
async function buildOds(spec: SpreadsheetSpec): Promise<BuildFileResult> {
  const theme = getThemePalette(spec.theme);
  const zip = new JSZip();

  // ODF spec requires mimetype to be the first uncompressed entry
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', {
    compression: 'STORE',
  });

  const sheets = spec.sheets?.length ? spec.sheets : [{ name: 'Лист 1', columns: [{ header: 'Данные' }], rows: [] }];

  const tableXmls = sheets
    .map((sheet, sIdx) => {
      const sheetName = sanitizeSheetName(sheet.name, `Лист ${sIdx + 1}`);
      const rowsXml: string[] = [];

      // Title row (row 1)
      rowsXml.push(
        `<table:table-row><table:table-cell table:style-name="ceTitle" office:value-type="string" table:number-columns-spanned="${Math.max(1, sheet.columns.length)}"><text:p>${escapeXml(sheet.title || spec.title)}</text:p></table:table-cell></table:table-row>`,
      );

      // Optional subtitle row (row 2)
      if (sheet.subtitle || spec.subtitle) {
        rowsXml.push(
          `<table:table-row><table:table-cell table:style-name="ceAlt" office:value-type="string" table:number-columns-spanned="${Math.max(1, sheet.columns.length)}"><text:p>${escapeXml(sheet.subtitle || spec.subtitle || '')}</text:p></table:table-cell></table:table-row>`,
        );
      }

      // Blank spacer row (matches buildXlsx)
      rowsXml.push(`<table:table-row><table:table-cell/></table:table-row>`);

      // Header row
      const hCells = sheet.columns
        .map(
          (col) =>
            `<table:table-cell table:style-name="ceHeader" office:value-type="string"><text:p>${escapeXml(col.header)}</text:p></table:table-cell>`,
        )
        .join('');
      rowsXml.push(`<table:table-row>${hCells}</table:table-row>`);

      const serializeCell = (cell: CellInput, styleName: string): string => {
        if (cell === null || cell === undefined) {
          return `<table:table-cell table:style-name="${styleName}"/>`;
        }
        if (typeof cell === 'object' && 'formula' in cell) {
          const ofFormula = convertExcelFormulaToOpenFormula(cell.formula);
          const numCached =
            typeof cell.cached === 'number' && Number.isFinite(cell.cached) ? cell.cached : null;
          if (numCached !== null) {
            return `<table:table-cell table:style-name="${styleName}" table:formula="${escapeXml(ofFormula)}" office:value-type="float" office:value="${numCached}"><text:p>${numCached}</text:p></table:table-cell>`;
          }
          const txtCached = cell.cached !== undefined ? String(cell.cached) : '';
          return `<table:table-cell table:style-name="${styleName}" table:formula="${escapeXml(ofFormula)}" office:value-type="float" office:value="0"><text:p>${escapeXml(txtCached)}</text:p></table:table-cell>`;
        }
        if (typeof cell === 'number' && Number.isFinite(cell)) {
          return `<table:table-cell table:style-name="${styleName}" office:value-type="float" office:value="${cell}"><text:p>${cell}</text:p></table:table-cell>`;
        }
        if (typeof cell === 'boolean') {
          return `<table:table-cell table:style-name="${styleName}" office:value-type="boolean" office:boolean-value="${cell ? 'true' : 'false'}"><text:p>${cell ? 'TRUE' : 'FALSE'}</text:p></table:table-cell>`;
        }
        return `<table:table-cell table:style-name="${styleName}" office:value-type="string"><text:p>${escapeXml(String(cell))}</text:p></table:table-cell>`;
      };

      sheet.rows.forEach((row, rIdx) => {
        const st = rIdx % 2 === 1 ? 'ceAlt' : 'ceData';
        const cellsXml = sheet.columns
          .map((_, cIdx) => serializeCell(row[cIdx] ?? null, st))
          .join('');
        rowsXml.push(`<table:table-row>${cellsXml}</table:table-row>`);
      });

      if (sheet.summaryRow) {
        const cellsXml = sheet.columns
          .map((_, cIdx) => {
            const raw =
              cIdx === 0 && sheet.summaryRow!.cells[0] === undefined
                ? sheet.summaryRow!.label || 'Итого'
                : sheet.summaryRow!.cells[cIdx] ?? null;
            return serializeCell(raw, 'ceTotal');
          })
          .join('');
        rowsXml.push(`<table:table-row>${cellsXml}</table:table-row>`);
      }

      const colDefs = sheet.columns
        .map((c, idx) => `<table:table-column table:style-name="co${Math.min(idx, 0)}" table:default-cell-style-name="ceData"/>`)
        .join('');

      return `<table:table table:name="${escapeXml(sheetName)}">${colDefs}${rowsXml.join('')}</table:table>`;
    })
    .join('');

  const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2"
  office:version="1.2">
  <office:automatic-styles>
    <style:style style:name="co0" style:family="table-column">
      <style:table-column-properties style:column-width="3.6cm"/>
    </style:style>
    <style:style style:name="ceTitle" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#${theme.primaryDark}" fo:padding="0.18cm"/>
      <style:text-properties fo:color="#FFFFFF" fo:font-weight="bold" fo:font-size="13pt"/>
    </style:style>
    <style:style style:name="ceHeader" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#${theme.primary}" fo:padding="0.14cm" fo:border="0.5pt solid #${theme.primaryDark}"/>
      <style:text-properties fo:color="#FFFFFF" fo:font-weight="bold" fo:font-size="10pt"/>
    </style:style>
    <style:style style:name="ceData" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#FFFFFF" fo:padding="0.1cm" fo:border="0.5pt solid #${theme.border}"/>
      <style:text-properties fo:color="#${theme.textDark}" fo:font-size="10pt"/>
    </style:style>
    <style:style style:name="ceAlt" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#${theme.surfaceAlt}" fo:padding="0.1cm" fo:border="0.5pt solid #${theme.border}"/>
      <style:text-properties fo:color="#${theme.textDark}" fo:font-size="10pt"/>
    </style:style>
    <style:style style:name="ceTotal" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#${theme.accentSoft}" fo:padding="0.12cm" fo:border-top="1.2pt solid #${theme.primary}" fo:border-bottom="1.5pt solid #${theme.primaryDark}"/>
      <style:text-properties fo:color="#${theme.primaryDark}" fo:font-weight="bold" fo:font-size="10.5pt"/>
    </style:style>
  </office:automatic-styles>
  <office:body>
    <office:spreadsheet>${tableXmls}</office:spreadsheet>
  </office:body>
</office:document-content>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"/>`;

  const metaXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.2">
  <office:meta><dc:title>${escapeXml(spec.title)}</dc:title><dc:creator>Codex AI</dc:creator></office:meta>
</office:document-meta>`;

  const manifestXml = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
  <manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
  <manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`;

  zip.file('content.xml', contentXml);
  zip.file('styles.xml', stylesXml);
  zip.file('meta.xml', metaXml);
  zip.file('META-INF/manifest.xml', manifestXml);

  const buffer = Buffer.from(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return { buffer, pageCount: sheets.length, hasCharts: false, hasImages: false };
}

// ---------- CSV BUILDER ----------
function escapeCsvCell(raw: string): string {
  // Neutralize spreadsheet formula execution for untrusted text starting with = + - @ | tab CR
  let s = String(raw ?? '');
  if (/^\s*[=+\-@|\t\r]/.test(s) && !/^\s*-?\d+(\.\d+)?$/.test(s)) {
    s = `'${s}`;
  }
  if (/[;"\r\n,]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildCsv(spec: SpreadsheetSpec): BuildFileResult {
  const sheets = spec.sheets?.length ? spec.sheets : [{ name: 'Лист 1', columns: [{ header: 'Данные' }], rows: [] }];
  const lines: string[] = [];

  sheets.forEach((sheet, idx) => {
    if (sheets.length > 1) {
      if (idx > 0) lines.push('');
      lines.push(escapeCsvCell(sheet.name));
    }
    lines.push(sheet.columns.map((c) => escapeCsvCell(c.header)).join(';'));
    for (const row of sheet.rows) {
      lines.push(
        sheet.columns.map((_, cIdx) => escapeCsvCell(getPlainCellValue(row[cIdx] ?? ''))).join(';'),
      );
    }
    if (sheet.summaryRow) {
      lines.push(
        sheet.columns
          .map((_, cIdx) => {
            const raw =
              cIdx === 0 && sheet.summaryRow!.cells[0] === undefined
                ? sheet.summaryRow!.label || 'Итого'
                : sheet.summaryRow!.cells[cIdx] ?? '';
            return escapeCsvCell(getPlainCellValue(raw));
          })
          .join(';'),
      );
    }
  });

  // UTF-8 BOM ensures Excel opens Cyrillic cleanly without encoding issues
  const buffer = Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
  return { buffer, pageCount: sheets.length, hasCharts: false, hasImages: false };
}

// ---------- TXT BUILDER ----------
function buildTxt(spec: DocumentSpec): BuildFileResult {
  const lines: string[] = [];
  lines.push(spec.title.toUpperCase());
  lines.push('='.repeat(Math.min(72, Math.max(20, spec.title.length))));
  if (spec.subtitle) lines.push(spec.subtitle);
  const meta = [spec.author, spec.date].filter(Boolean).join(' • ');
  if (meta) lines.push(meta);
  lines.push('');

  for (const section of spec.sections || []) {
    lines.push('');
    lines.push(section.heading);
    lines.push('-'.repeat(Math.min(64, Math.max(12, section.heading.length))));
    for (const p of section.paragraphs || []) {
      lines.push(stripInlineMarkdown(p));
      lines.push('');
    }
    for (const b of section.bullets || []) {
      lines.push(`  • ${stripInlineMarkdown(b)}`);
    }
    (section.numberedList || []).forEach((item, idx) => {
      lines.push(`  ${idx + 1}. ${stripInlineMarkdown(item)}`);
    });
    for (const chk of section.checklist || []) {
      lines.push(`  [${chk.done ? 'x' : ' '}] ${stripInlineMarkdown(chk.text)}`);
    }
    if (section.callout) {
      lines.push('');
      lines.push(`> ${section.callout.title ? section.callout.title + ': ' : ''}${stripInlineMarkdown(section.callout.text)}`);
    }
    if (section.quote) {
      lines.push('');
      lines.push(`«${section.quote.text}»${section.quote.author ? ` — ${section.quote.author}` : ''}`);
    }
    if (section.codeBlock?.code) {
      lines.push('');
      lines.push(section.codeBlock.code);
    }
    if (section.table && section.table.headers.length > 0) {
      lines.push('');
      lines.push(section.table.headers.join(' | '));
      lines.push(section.table.headers.map((h) => '-'.repeat(Math.max(4, String(h).length))).join('-+-'));
      for (const row of section.table.rows) {
        lines.push(section.table.headers.map((_, i) => String(row[i] ?? '')).join(' | '));
      }
    }
  }
  lines.push('');
  lines.push('---');
  lines.push(spec.footer || 'Создано в Codex AI');
  return { buffer: Buffer.from(lines.join('\r\n'), 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
}

// ---------- RTF BUILDER (FULL CYRILLIC \uNNNN? ESCAPING) ----------
function toRtfText(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (str[i] === '\\' || str[i] === '{' || str[i] === '}') {
      out += '\\' + str[i];
    } else if (str[i] === '\n') {
      out += '\\par ';
    } else if (str[i] === '\r') {
      // skip
    } else if (code < 128) {
      out += str[i];
    } else {
      // RTF signed 16-bit unicode escape
      const signed = code > 32767 ? code - 65536 : code;
      out += `\\u${signed}?`;
    }
  }
  return out;
}

function buildRtf(spec: DocumentSpec): BuildFileResult {
  const parts: string[] = [];
  parts.push('{\\rtf1\\ansi\\ansicpg1251\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset204 Calibri;}{\\f1\\fmodern\\fcharset204 Consolas;}}');
  parts.push('{\\colortbl;\\red15\\green76\\blue129;\\red15\\green23\\blue42;\\red71\\green85\\blue105;\\red2\\green132\\blue199;}');
  parts.push('\\uc1\\f0\\fs22\\cf2 ');

  // Title
  parts.push(`\\pard\\sa120{\\b\\fs40\\cf1 ${toRtfText(spec.title)}}\\par `);
  if (spec.subtitle) {
    parts.push(`\\pard\\sa120{\\i\\fs24\\cf3 ${toRtfText(spec.subtitle)}}\\par `);
  }
  const meta = [spec.author, spec.date].filter(Boolean).join(' • ');
  if (meta) {
    parts.push(`\\pard\\sa240{\\fs19\\cf4 ${toRtfText(meta)}}\\par `);
  }

  for (const section of spec.sections || []) {
    const level = section.level ?? 1;
    parts.push(`\\pard\\sb${level === 1 ? 240 : 160}\\sa100{\\b\\fs${level === 1 ? 28 : 24}\\cf1 ${toRtfText(section.heading)}}\\par `);
    for (const p of section.paragraphs || []) {
      parts.push(`\\pard\\sa100\\sl276\\slmult1 ${toRtfText(stripInlineMarkdown(p))}\\par `);
    }
    for (const b of section.bullets || []) {
      parts.push(`\\pard\\li360\\fi-180\\sa60 {\\cf4\\b \\u8226? } ${toRtfText(stripInlineMarkdown(b))}\\par `);
    }
    (section.numberedList || []).forEach((item, idx) => {
      parts.push(`\\pard\\li380\\fi-200\\sa60 {\\b\\cf1 ${idx + 1}. } ${toRtfText(stripInlineMarkdown(item))}\\par `);
    });
    for (const chk of section.checklist || []) {
      parts.push(`\\pard\\li360\\fi-180\\sa60 ${toRtfText(chk.done ? '[x] ' : '[ ] ')}${toRtfText(stripInlineMarkdown(chk.text))}\\par `);
    }
    if (section.callout) {
      parts.push(
        `\\pard\\li240\\sb80\\sa120 {\\b\\cf1 ${toRtfText((section.callout.title ? section.callout.title + ': ' : '') + stripInlineMarkdown(section.callout.text))}}\\par `,
      );
    }
    if (section.quote) {
      parts.push(
        `\\pard\\li400\\sb80\\sa120 {\\i\\cf3 ${toRtfText(`«${section.quote.text}»${section.quote.author ? ` — ${section.quote.author}` : ''}`)}}\\par `,
      );
    }
    if (section.codeBlock?.code) {
      parts.push(`\\pard\\li200\\sb80\\sa120 {\\f1\\fs18 ${toRtfText(section.codeBlock.code)}}\\par `);
    }
    if (section.table && section.table.headers.length > 0) {
      const colCount = section.table.headers.length;
      const cellW = Math.floor(9000 / colCount);
      const emitRow = (cells: Array<string | number>, bold: boolean) => {
        let row = '\\trowd\\trgaph108 ';
        for (let c = 0; c < colCount; c++) {
          row += `\\clbrdrt\\brdrs\\brdrw10\\clbrdrb\\brdrs\\brdrw10\\clbrdrl\\brdrs\\brdrw10\\clbrdrr\\brdrs\\brdrw10\\cellx${(c + 1) * cellW} `;
        }
        row += '\\pard\\intbl ';
        for (let c = 0; c < colCount; c++) {
          const txt = toRtfText(String(cells[c] ?? ''));
          row += `${bold ? '\\b ' : ''}${txt}${bold ? '\\b0 ' : ''}\\cell `;
        }
        row += '\\row ';
        parts.push(row);
      };
      emitRow(section.table.headers, true);
      for (const row of section.table.rows) {
        emitRow(row, false);
      }
      parts.push('\\pard\\sa100 \\par ');
    }
  }
  parts.push(`\\pard\\sb200{\\fs17\\cf3 ${toRtfText(spec.footer || 'Создано в Codex AI')}}\\par }`);
  return { buffer: Buffer.from(parts.join(''), 'ascii'), pageCount: 1, hasCharts: false, hasImages: false };
}

// ---------- MARKDOWN BUILDER ----------
function buildMarkdown(spec: DocumentSpec): BuildFileResult {
  const lines: string[] = [];
  lines.push(`# ${spec.title}`);
  if (spec.subtitle) lines.push('', `*${spec.subtitle}*`);
  const meta = [spec.author, spec.date].filter(Boolean).join(' • ');
  if (meta) lines.push('', `> ${meta}`);

  for (const section of spec.sections || []) {
    const hashes = '#'.repeat(Math.min(4, Math.max(2, (section.level ?? 1) + 1)));
    lines.push('', `${hashes} ${section.heading}`, '');
    for (const p of section.paragraphs || []) {
      lines.push(p, '');
    }
    if (section.bullets?.length) {
      for (const b of section.bullets) lines.push(`- ${b}`);
      lines.push('');
    }
    if (section.numberedList?.length) {
      section.numberedList.forEach((item, i) => lines.push(`${i + 1}. ${item}`));
      lines.push('');
    }
    if (section.checklist?.length) {
      for (const c of section.checklist) lines.push(`- [${c.done ? 'x' : ' '}] ${c.text}`);
      lines.push('');
    }
    if (section.callout) {
      lines.push(`> **${section.callout.title || 'Важно'}:** ${section.callout.text}`, '');
    }
    if (section.quote) {
      lines.push(`> *«${section.quote.text}»*${section.quote.author ? ` — ${section.quote.author}` : ''}`, '');
    }
    if (section.codeBlock?.code) {
      lines.push(`\`\`\`${section.codeBlock.language || ''}`, section.codeBlock.code, '```', '');
    }
    if (section.table && section.table.headers.length > 0) {
      const esc = (v: string | number) => String(v ?? '').replace(/\|/g, '\\|');
      lines.push(`| ${section.table.headers.map(esc).join(' | ')} |`);
      lines.push(`| ${section.table.headers.map(() => '---').join(' | ')} |`);
      for (const row of section.table.rows) {
        lines.push(`| ${section.table.headers.map((_, i) => esc(row[i] ?? '')).join(' | ')} |`);
      }
      lines.push('');
    }
  }
  lines.push('---', `*${spec.footer || 'Создано в Codex AI'}*`);
  return { buffer: Buffer.from(lines.join('\n'), 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
}

// ---------- HTML BUILDER ----------
function buildHtmlFromDocument(spec: DocumentSpec): BuildFileResult {
  const theme = getThemePalette(spec.theme);
  const sectionsHtml = (spec.sections || [])
    .map((s) => {
      const tag = s.level === 2 ? 'h3' : s.level === 3 ? 'h4' : 'h2';
      const chunks: string[] = [`<${tag}>${escapeHtml(s.heading)}</${tag}>`];
      for (const p of s.paragraphs || []) chunks.push(`<p>${escapeHtml(stripInlineMarkdown(p))}</p>`);
      if (s.bullets?.length) {
        chunks.push(`<ul>${s.bullets.map((b) => `<li>${escapeHtml(stripInlineMarkdown(b))}</li>`).join('')}</ul>`);
      }
      if (s.numberedList?.length) {
        chunks.push(`<ol>${s.numberedList.map((b) => `<li>${escapeHtml(stripInlineMarkdown(b))}</li>`).join('')}</ol>`);
      }
      if (s.checklist?.length) {
        chunks.push(
          `<ul class="checks">${s.checklist.map((c) => `<li>${c.done ? '☑' : '☐'} ${escapeHtml(stripInlineMarkdown(c.text))}</li>`).join('')}</ul>`,
        );
      }
      if (s.callout) {
        chunks.push(
          `<div class="callout"><strong>${escapeHtml(s.callout.title || 'Важно')}</strong><p>${escapeHtml(stripInlineMarkdown(s.callout.text))}</p></div>`,
        );
      }
      if (s.quote) {
        chunks.push(
          `<blockquote>«${escapeHtml(s.quote.text)}»${s.quote.author ? `<footer>— ${escapeHtml(s.quote.author)}</footer>` : ''}</blockquote>`,
        );
      }
      if (s.codeBlock?.code) {
        chunks.push(`<pre><code>${escapeHtml(s.codeBlock.code)}</code></pre>`);
      }
      if (s.table && s.table.headers.length > 0) {
        const thead = `<thead><tr>${s.table.headers.map((h) => `<th>${escapeHtml(String(h))}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${s.table.rows.map((r) => `<tr>${s.table!.headers.map((_, i) => `<td>${escapeHtml(String(r[i] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>`;
        chunks.push(`<table>${thead}${tbody}</table>`);
      }
      return `<section>${chunks.join('\n')}</section>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(spec.title)}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #${theme.bgLight}; color: #${theme.textDark}; line-height: 1.65; }
    .wrap { max-width: 860px; margin: 40px auto; background: #fff; padding: 48px 52px; border-radius: 16px; box-shadow: 0 10px 30px rgba(15,23,42,.08); border-top: 6px solid #${theme.secondary}; }
    h1 { margin: 0 0 8px; color: #${theme.primaryDark}; font-size: 2rem; }
    .sub { color: #${theme.textMuted}; margin: 0 0 28px; font-size: 1.05rem; }
    h2 { color: #${theme.primary}; border-bottom: 2px solid #${theme.accentSoft}; padding-bottom: 6px; margin-top: 32px; }
    h3 { color: #${theme.primaryDark}; margin-top: 24px; }
    .callout { background: #${theme.accentSoft}; border-left: 4px solid #${theme.secondary}; padding: 14px 18px; border-radius: 8px; margin: 16px 0; }
    blockquote { border-left: 4px solid #${theme.accent}; margin: 16px 0; padding: 8px 18px; color: #${theme.textMuted}; font-style: italic; }
    pre { background: #0f172a; color: #e2e8f0; padding: 16px; border-radius: 10px; overflow-x: auto; font-size: 0.9rem; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    th { background: #${theme.primary}; color: #fff; text-align: left; padding: 10px 12px; }
    td { border-bottom: 1px solid #${theme.border}; padding: 9px 12px; }
    tr:nth-child(even) td { background: #${theme.surfaceAlt}; }
    ul.checks { list-style: none; padding-left: 0; }
    footer.doc-foot { margin-top: 40px; padding-top: 16px; border-top: 1px solid #${theme.border}; color: #${theme.textMuted}; font-size: 0.85rem; text-align: center; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>${escapeHtml(spec.title)}</h1>
    ${spec.subtitle ? `<p class="sub">${escapeHtml(spec.subtitle)}</p>` : ''}
    ${sectionsHtml}
    <footer class="doc-foot">${escapeHtml(spec.footer || 'Создано в Codex AI')}</footer>
  </div>
</body>
</html>`;
  return { buffer: Buffer.from(html, 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
}

function buildHtml(spec: FileBlueprint): BuildFileResult {
  if (spec.kind === 'raw') {
    let html = spec.content.trim();
    if (!/<!doctype html>/i.test(html) && !/<html/i.test(html)) {
      html = `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(spec.title)}</title></head><body>${html}</body></html>`;
    }
    return { buffer: Buffer.from(html, 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
  }
  if (spec.kind === 'document') {
    return buildHtmlFromDocument(spec);
  }
  if (spec.kind === 'spreadsheet') {
    const sections: DocSection[] = spec.sheets.map((s) => ({
      heading: s.name,
      table: {
        headers: s.columns.map((c) => c.header),
        rows: s.rows.map((r) => r.map(getPlainCellValue)),
      },
    }));
    return buildHtmlFromDocument({
      kind: 'document',
      title: spec.title,
      subtitle: spec.subtitle,
      theme: spec.theme,
      sections,
    });
  }
  const sections: DocSection[] = spec.slides.map((sl, i) => ({
    heading: `${i + 1}. ${sl.title}`,
    paragraphs: sl.subtitle ? [sl.subtitle] : undefined,
    bullets: sl.bullets,
    table: sl.table,
  }));
  return buildHtmlFromDocument({
    kind: 'document',
    title: spec.title,
    subtitle: spec.subtitle,
    theme: spec.theme,
    sections,
  });
}

// ---------- JSON BUILDER ----------
function buildJson(spec: FileBlueprint): BuildFileResult {
  if (spec.kind === 'raw') {
    let content = spec.content.trim();
    try {
      const parsed = JSON.parse(content) as unknown;
      content = JSON.stringify(parsed, null, 2);
    } catch {
      content = JSON.stringify({ title: spec.title, description: spec.description, content }, null, 2);
    }
    return { buffer: Buffer.from(content, 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
  }
  return {
    buffer: Buffer.from(JSON.stringify(spec, null, 2), 'utf8'),
    pageCount: 1,
    hasCharts: false,
    hasImages: false,
  };
}

// ---------- XML BUILDER ----------
function buildXml(spec: FileBlueprint): BuildFileResult {
  if (spec.kind === 'raw') {
    let xml = spec.content.trim();
    if (!xml.startsWith('<?xml')) {
      xml = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
    }
    return { buffer: Buffer.from(xml, 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
  }
  if (spec.kind === 'spreadsheet') {
    const sheetsXml = spec.sheets
      .map(
        (s) =>
          `  <sheet name="${escapeXml(s.name)}">\n` +
          s.rows
            .map(
              (r) =>
                `    <row>\n` +
                s.columns
                  .map((c, idx) => {
                    const rawTag = c.header.replace(/[^\p{L}\p{N}_]/gu, '_').replace(/^_+/, '') || `col_${idx + 1}`;
                    const tag = !/^[\p{L}_]/u.test(rawTag) || /^xml/i.test(rawTag) ? `col_${rawTag}` : rawTag;
                    return `      <${tag}>${escapeXml(getPlainCellValue(r[idx] ?? ''))}</${tag}>`;
                  })
                  .join('\n') +
                `\n    </row>`,
            )
            .join('\n') +
          `\n  </sheet>`,
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<workbook title="${escapeXml(spec.title)}">\n${sheetsXml}\n</workbook>`;
    return { buffer: Buffer.from(xml, 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
  }
  const sections =
    spec.kind === 'document'
      ? spec.sections
      : spec.slides.map((sl) => ({ heading: sl.title, paragraphs: sl.subtitle ? [sl.subtitle] : [], bullets: sl.bullets || [] }));
  const body = sections
    .map(
      (sec) =>
        `  <section heading="${escapeXml(sec.heading)}">\n` +
        (sec.paragraphs || []).map((p) => `    <paragraph>${escapeXml(p)}</paragraph>`).join('\n') +
        (sec.bullets?.length
          ? `\n    <list>\n${sec.bullets.map((b) => `      <item>${escapeXml(b)}</item>`).join('\n')}\n    </list>`
          : '') +
        `\n  </section>`,
    )
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<document title="${escapeXml(spec.title)}">\n${body}\n</document>`;
  return { buffer: Buffer.from(xml, 'utf8'), pageCount: 1, hasCharts: false, hasImages: false };
}

// ---------- DISPATCHER ----------
export async function buildFileByFormat(
  format: GeneratedFileFormat,
  blueprint: FileBlueprint,
): Promise<BuildFileResult> {
  // Normalize cross-kind conversions gracefully (e.g. export doc to md/txt/rtf/pdf/docx)
  if (format === 'pptx' && blueprint.kind === 'presentation') {
    return buildPptx(blueprint);
  }
  if (format === 'pdf_presentation' && blueprint.kind === 'presentation') {
    return buildPdfPresentation(blueprint);
  }
  if (format === 'xlsx' && blueprint.kind === 'spreadsheet') {
    return buildXlsx(blueprint);
  }
  if (format === 'ods' && blueprint.kind === 'spreadsheet') {
    return buildOds(blueprint);
  }
  if (format === 'csv' && blueprint.kind === 'spreadsheet') {
    return buildCsv(blueprint);
  }
  if (format === 'html') {
    return buildHtml(blueprint);
  }
  if (format === 'json') {
    return buildJson(blueprint);
  }
  if (format === 'xml') {
    return buildXml(blueprint);
  }

  // Convert non-document blueprints into DocumentSpec if user requests doc format
  const docSpec: DocumentSpec =
    blueprint.kind === 'document'
      ? blueprint
      : blueprint.kind === 'presentation'
        ? {
            kind: 'document',
            title: blueprint.title,
            subtitle: blueprint.subtitle,
            author: blueprint.author,
            date: blueprint.date,
            theme: blueprint.theme,
            visualMotif: blueprint.visualMotif,
            sections: blueprint.slides.map((sl) => ({
              heading: sl.title,
              paragraphs: [sl.subtitle, sl.quoteText].filter((v): v is string => Boolean(v)),
              bullets: [
                ...(sl.bullets || []),
                ...(sl.leftBullets || []),
                ...(sl.rightBullets || []),
                ...(sl.stats || []).map((st) => `**${st.value}** — ${st.label}${st.detail ? ` (${st.detail})` : ''}`),
                ...(sl.timeline || []).map((t) => `**${t.step}. ${t.title}**: ${t.description}`),
              ],
              table: sl.table,
              chart: sl.chart,
            })),
          }
        : blueprint.kind === 'spreadsheet'
          ? {
              kind: 'document',
              title: blueprint.title,
              subtitle: blueprint.subtitle,
              theme: blueprint.theme,
              sections: blueprint.sheets.map((sh) => ({
                heading: sh.name,
                table: {
                  headers: sh.columns.map((c) => c.header),
                  rows: sh.rows.map((r) => r.map(getPlainCellValue)),
                },
                paragraphs: sh.notes ? [sh.notes] : undefined,
              })),
            }
          : {
              kind: 'document',
              title: blueprint.title,
              subtitle: blueprint.description,
              includeHeroImage: false,
              sections: [{ heading: blueprint.title, codeBlock: { code: blueprint.content } }],
            };

  // Convert document/raw to presentation if requested
  if ((format === 'pptx' || format === 'pdf_presentation') && blueprint.kind !== 'presentation') {
    const presSpec: PresentationSpec = {
      kind: 'presentation',
      title: docSpec.title,
      subtitle: docSpec.subtitle,
      author: docSpec.author,
      date: docSpec.date,
      theme: docSpec.theme,
      visualMotif: docSpec.visualMotif,
      slides: [
        { layout: 'title', title: docSpec.title, subtitle: docSpec.subtitle },
        ...docSpec.sections.slice(0, 12).map((sec) =>
          sec.chart
            ? { layout: 'chart' as const, title: sec.heading, chart: sec.chart }
            : sec.table
              ? { layout: 'table' as const, title: sec.heading, table: sec.table }
              : {
                  layout: 'bullets' as const,
                  title: sec.heading,
                  bullets: [
                    ...(sec.paragraphs || []).slice(0, 2),
                    ...(sec.bullets || []),
                    ...(sec.numberedList || []),
                  ].slice(0, 6),
                },
        ),
        { layout: 'closing', title: 'Спасибо за внимание', subtitle: docSpec.footer || 'Создано в Codex AI' },
      ],
    };
    return format === 'pptx' ? buildPptx(presSpec) : buildPdfPresentation(presSpec);
  }

  // Convert document to spreadsheet if requested
  if ((format === 'xlsx' || format === 'ods' || format === 'csv') && blueprint.kind !== 'spreadsheet') {
    const tableSec = docSpec.sections.find((s) => s.table && s.table.headers.length > 0);
    const sheet: SpreadsheetSheet = tableSec?.table
      ? {
          name: docSpec.title.slice(0, 28) || 'Данные',
          columns: tableSec.table.headers.map((h) => ({ header: String(h) })),
          rows: tableSec.table.rows.map((r) => r.map((v) => v as CellInput)),
        }
      : {
          name: 'Данные',
          columns: [{ header: 'Раздел', width: 28 }, { header: 'Содержание', width: 52 }],
          rows: docSpec.sections.map((s) => [
            s.heading,
            [...(s.paragraphs || []), ...(s.bullets || [])].join('; ').slice(0, 500),
          ]),
        };
    const spSpec: SpreadsheetSpec = {
      kind: 'spreadsheet',
      title: docSpec.title,
      subtitle: docSpec.subtitle,
      theme: docSpec.theme,
      sheets: [sheet],
    };
    return format === 'xlsx' ? buildXlsx(spSpec) : format === 'ods' ? buildOds(spSpec) : buildCsv(spSpec);
  }

  switch (format) {
    case 'docx':
      return buildDocx(docSpec);
    case 'pdf':
      return buildPdfDocument(docSpec);
    case 'txt':
      return buildTxt(docSpec);
    case 'rtf':
      return buildRtf(docSpec);
    case 'md':
      return buildMarkdown(docSpec);
    default:
      return buildDocx(docSpec);
  }
}

// Helper for verifying spreadsheet numeric values when building charts/summary
export function helperExtractNumeric(cell: CellInput): number | null {
  return extractNumericVal(cell);
}
