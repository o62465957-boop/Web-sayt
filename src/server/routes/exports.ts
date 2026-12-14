import { Router, type Response } from 'express';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { db } from '../../db/index.ts';
import {
  batches,
  exportPresets,
  financeConfigs,
  hrPositions,
  inventoryItems,
  kpiEntries,
  productionOrders,
} from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { decryptField } from '../crypto.ts';
import { writeAuditLog } from '../audit.ts';
import { calcFinanceYear } from '../../shared/domain.ts';

const router = Router();

const DATASET_LABELS: Record<string, Record<string, string>> = {
  uz: {
    production: 'Ishlab chiqarish buyurtmalari',
    batches: 'Partiyalar',
    quality: 'Sifat laboratoriyasi',
    inventory: 'Xomashyo ombori',
    kpi: 'KPI koʻrsatkichlari',
    finance: 'Moliya stsenariylari',
    hr: 'Xodimlar shtati',
  },
  en: {
    production: 'Production Orders',
    batches: 'Batches',
    quality: 'Quality Results',
    inventory: 'Raw Material Inventory',
    kpi: 'KPI Tracker',
    finance: 'Finance Scenarios',
    hr: 'HR Headcount',
  },
  ru: {
    production: 'Производственные заказы',
    batches: 'Партии',
    quality: 'Контроль качества',
    inventory: 'Склад сырья',
    kpi: 'Показатели KPI',
    finance: 'Финансовые сценарии',
    hr: 'Штат сотрудников',
  },
};

router.get('/presets', requireAuth, requirePermission('export:view'), async (req: AuthedRequest, res: Response) => {
  const rows = await db
    .select()
    .from(exportPresets)
    .where(eq(exportPresets.userId, req.authUser!.id))
    .orderBy(desc(exportPresets.id));
  res.json({ presets: rows });
});

router.post('/presets', requireAuth, requirePermission('export:run'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80),
    dataset: z.enum(['production', 'batches', 'quality', 'inventory', 'kpi', 'finance', 'hr']),
    filters: z.record(z.string(), z.string()).default({}),
    format: z.enum(['xlsx', 'csv']).default('xlsx'),
    weeklySchedule: z.boolean().default(false),
    deliveryChannel: z.enum(['email', 'telegram']).default('email'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export preset' });
    return;
  }

  const [created] = await db
    .insert(exportPresets)
    .values({
      userId: req.authUser!.id,
      ...parsed.data,
    })
    .returning();
  res.status(201).json({ preset: created });
});

router.post('/generate', requireAuth, requirePermission('export:run'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    dataset: z.enum(['production', 'batches', 'quality', 'inventory', 'kpi', 'finance', 'hr']),
    format: z.enum(['xlsx', 'csv', 'json']).default('xlsx'),
    lang: z.enum(['uz', 'en', 'ru']).default('uz'),
    line: z.string().optional(),
    product: z.string().optional(),
    fromDate: z.string().optional(),
    toDate: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid export request' });
    return;
  }

  const { dataset, format, lang, line, product } = parsed.data;
  let headers: string[] = [];
  let rows: (string | number)[][] = [];
  let currencyCols: number[] = [];
  let numericCols: number[] = [];
  let outOfSpecCol: number | null = null;

  if (dataset === 'production' || dataset === 'batches' || dataset === 'quality') {
    const [orderRows, batchRows] = await Promise.all([
      db.select().from(productionOrders).orderBy(desc(productionOrders.id)),
      db.select().from(batches).where(eq(batches.cancelled, false)).orderBy(desc(batches.id)),
    ]);

    if (dataset === 'production') {
      headers = lang === 'uz'
        ? ['Buyurtma №', 'Mahsulot', 'Liniya', 'Reja (dona)', 'Fakt (dona)', 'Bajarildi (%)', 'Holati']
        : lang === 'ru'
          ? ['Заказ №', 'Продукт', 'Линия', 'План (шт.)', 'Факт (шт.)', 'Выполнение (%)', 'Статус']
          : ['Order No', 'Product', 'Line', 'Planned Qty', 'Actual Qty', 'Completion (%)', 'Status'];
      const filtered = orderRows.filter((o) => (!line || o.line === line) && (!product || o.productCode === product));
      rows = filtered.map((o) => [
        o.orderNo,
        o.productName,
        o.line,
        o.plannedQty,
        o.actualQty,
        o.plannedQty > 0 ? Number(((o.actualQty / o.plannedQty) * 100).toFixed(1)) : 0,
        o.status,
      ]);
      numericCols = [4, 5, 6];
    } else if (dataset === 'batches') {
      headers = lang === 'uz'
        ? ['Partiya ID', 'Buyurtma', 'Mahsulot', 'Liniya', 'Miqdor', 'Brak', 'Yaroqli (%)', 'Chiqarilgan']
        : lang === 'ru'
          ? ['Партия ID', 'Заказ', 'Продукт', 'Линия', 'Кол-во', 'Брак', 'Выход (%)', 'Выпущена']
          : ['Batch ID', 'Order', 'Product', 'Line', 'Qty', 'Rejects', 'Yield (%)', 'Released'];
      const filtered = batchRows.filter((b) => (!line || b.line === line) && (!product || b.productCode === product));
      rows = filtered.map((b) => [
        b.batchCode,
        b.orderNo,
        b.productName,
        b.line,
        b.qty,
        b.rejects,
        b.qty > 0 ? Number((((b.qty - b.rejects) / b.qty) * 100).toFixed(1)) : 0,
        b.released
          ? lang === 'uz'
            ? 'Ha'
            : lang === 'ru'
              ? 'Да'
              : 'YES'
          : lang === 'uz'
            ? 'Yoʻq'
            : lang === 'ru'
              ? 'Нет'
              : 'NO',
      ]);
      numericCols = [5, 6, 7];
    } else {
      headers = lang === 'uz'
        ? ['Partiya ID', 'Mahsulot', 'Brix (°Bx)', 'pH', 'CO₂ (g/L)', 'Quyish (%)', 'Holati']
        : lang === 'ru'
          ? ['Партия ID', 'Продукт', 'Brix (°Bx)', 'pH', 'CO₂ (г/л)', 'Налив (%)', 'Статус']
          : ['Batch ID', 'Product', 'Brix (°Bx)', 'pH', 'CO₂ (g/L)', 'Fill (%)', 'Status'];
      const filtered = batchRows.filter((b) => (!line || b.line === line) && (!product || b.productCode === product));
      rows = filtered.map((b) => [
        b.batchCode,
        b.productName,
        b.measurements[0] ?? 0,
        b.measurements[1] ?? 0,
        b.measurements[2] ?? 0,
        b.measurements[3] ?? 0,
        b.checks.includes(2) ? 'OUT_OF_SPEC' : b.released ? 'RELEASED' : 'PENDING',
      ]);
      numericCols = [3, 4, 5, 6];
      outOfSpecCol = 7;
    }
  } else if (dataset === 'inventory') {
    const inv = await db.select().from(inventoryItems).orderBy(inventoryItems.itemKey);
    headers = lang === 'uz'
      ? ['Kod', 'Xomashyo', 'Birlik', 'Mavjud', 'Minimum', 'Lot №', 'Holati']
      : lang === 'ru'
        ? ['Код', 'Сырьё', 'Ед.', 'Остаток', 'Минимум', 'Лот №', 'Статус']
        : ['Code', 'Material', 'Unit', 'On Hand', 'Minimum', 'Lot No', 'Status'];
    rows = inv.map((i) => [
      i.itemKey,
      lang === 'uz' ? i.nameUz : lang === 'ru' ? i.nameRu : i.nameEn,
      i.unit,
      i.quantity,
      i.minStock,
      i.lotNumber,
      i.quantity < i.minStock ? 'LOW' : 'OK',
    ]);
    numericCols = [4, 5];
    outOfSpecCol = 7;
  } else if (dataset === 'kpi') {
    const entries = await db.select().from(kpiEntries).orderBy(kpiEntries.periodMonth, kpiEntries.kpiKey);
    headers = lang === 'uz'
      ? ['Oy', 'KPI', 'Maqsad', 'Haqiqiy', 'Bajarilish (%)']
      : lang === 'ru'
        ? ['Месяц', 'KPI', 'Цель', 'Факт', 'Выполнение (%)']
        : ['Month', 'KPI Key', 'Target', 'Actual', 'Achievement (%)'];
    rows = entries.map((e) => [
      e.periodMonth,
      e.kpiKey,
      e.target,
      e.actual ?? 0,
      e.target > 0 && e.actual != null ? Number(((e.actual / e.target) * 100).toFixed(1)) : 0,
    ]);
    numericCols = [3, 4, 5];
  } else if (dataset === 'finance') {
    const cfgRows = await db.select().from(financeConfigs).limit(1);
    const cfg = cfgRows[0] ?? { scenario: 1, price: 3600, vol: 3.6 };
    headers = lang === 'uz'
      ? ['Stsenariy', 'Yil', 'Hajm (mln dona)', 'Narx (UZS)', 'Tushum (UZS mln)', 'Operatsion natija (UZS mln)']
      : lang === 'ru'
        ? ['Сценарий', 'Год', 'Объём (млн шт.)', 'Цена (сум)', 'Выручка (млн сум)', 'Опер. результат (млн сум)']
        : ['Scenario', 'Year', 'Volume (m units)', 'Price (UZS)', 'Revenue (m UZS)', 'Operating Result (m UZS)'];
    for (const sc of [0, 1, 2]) {
      const scName =
        lang === 'uz'
          ? sc === 0
            ? 'Pessimistik'
            : sc === 1
              ? 'Asosiy'
              : 'Optimistik'
          : lang === 'ru'
            ? sc === 0
              ? 'Пессимистичный'
              : sc === 1
                ? 'Базовый'
                : 'Оптимистичный'
            : sc === 0
              ? 'Pessimistic'
              : sc === 1
                ? 'Base'
                : 'Optimistic';
      for (const y of [0, 1, 2]) {
        const resCalc = calcFinanceYear(y, sc, cfg.price, cfg.vol);
        rows.push([
          scName,
          lang === 'uz' ? `${y + 1}-yil` : lang === 'ru' ? `${y + 1}-й год` : `Year ${y + 1}`,
          Number(resCalc.v.toFixed(2)),
          cfg.price,
          Math.round(resCalc.rev * 1000),
          Math.round(resCalc.op * 1000),
        ]);
      }
    }
    numericCols = [3];
    currencyCols = [4, 5, 6];
  } else {
    const posRows = await db.select().from(hrPositions).orderBy(hrPositions.posKey);
    headers = lang === 'uz'
      ? ['Kod', 'Lavozim', 'Shtat', 'Band', 'Boʻsh']
      : lang === 'ru'
        ? ['Код', 'Должность', 'Штат', 'Занято', 'Вакантно']
        : ['Key', 'Position', 'Headcount', 'Filled', 'Open'];
    if (req.authUser!.roleKey === 'ceo' || req.authUser!.roleKey === 'hr') {
      headers.push(lang === 'uz' ? 'Maosh (soʻm)' : lang === 'ru' ? 'Оклад (сум)' : 'Salary (UZS)');
      currencyCols = [6];
    }
    rows = posRows.map((p) => {
      const base: (string | number)[] = [
        p.posKey,
        lang === 'uz' ? p.titleUz : lang === 'ru' ? p.titleRu : p.titleEn,
        p.headcount,
        p.filled,
        Math.max(0, p.headcount - p.filled),
      ];
      if (req.authUser!.roleKey === 'ceo' || req.authUser!.roleKey === 'hr') {
        const salMln = Number(decryptField(p.salaryEnc)) || 0;
        base.push(Math.round(salMln * 1_000_000));
      }
      return base;
    });
    numericCols = [3, 4, 5];
  }

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'DATA_EXPORTED',
    entityType: 'export',
    entityId: `${dataset}:${format}`,
    newValue: { rowCount: rows.length, lang },
    ip: getClientIp(req),
  });

  if (format === 'json') {
    res.json({ title: DATASET_LABELS[lang]?.[dataset] ?? dataset, headers, rows });
    return;
  }

  if (format === 'csv') {
    const csvEscape = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const csvLines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
    const csvBody = '\uFEFF' + csvLines.join('\r\n'); // UTF-8 BOM for Excel Uzbek/Cyrillic compatibility
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="peak-${dataset}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csvBody);
    return;
  }

  // Real ExcelJS .xlsx generation
  const wb = new ExcelJS.Workbook();
  wb.creator = req.authUser!.fullName;
  wb.created = new Date();

  const sheetTitle = DATASET_LABELS[lang]?.[dataset] ?? dataset;
  const ws = wb.addWorksheet(sheetTitle.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  // Branded title row
  ws.mergeCells(1, 1, 1, Math.max(headers.length, 4));
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `PEAK FACTORY OS — ${sheetTitle}`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B3C5D' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  // Header row (row 2)
  const headerRow = ws.addRow(headers);
  headerRow.height = 22;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0B3C5D' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF1F6' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF4FC3F7' } } };
  });

  ws.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2 + rows.length, column: headers.length },
  };

  for (const r of rows) {
    const added = ws.addRow(r);
    for (const cIdx of currencyCols) {
      added.getCell(cIdx).numFmt = '#,##0 "UZS"';
    }
    for (const cIdx of numericCols) {
      added.getCell(cIdx).numFmt = '#,##0.##';
    }
  }

  // Live totals formula row
  if (rows.length > 0 && (numericCols.length > 0 || currencyCols.length > 0)) {
    const totalRowIdx = 3 + rows.length;
    const totalRow = ws.getRow(totalRowIdx);
    totalRow.getCell(1).value = lang === 'uz' ? 'JAMI' : lang === 'ru' ? 'ИТОГО' : 'TOTAL';
    totalRow.getCell(1).font = { bold: true };
    for (const colIdx of [...numericCols, ...currencyCols]) {
      const colLetter = ws.getColumn(colIdx).letter;
      const cell = totalRow.getCell(colIdx);
      cell.value = { formula: `SUM(${colLetter}3:${colLetter}${2 + rows.length})` };
      cell.font = { bold: true };
      cell.numFmt = currencyCols.includes(colIdx) ? '#,##0 "UZS"' : '#,##0.##';
    }
  }

  // Conditional formatting for out-of-spec / low stock
  if (outOfSpecCol && rows.length > 0) {
    const colLetter = ws.getColumn(outOfSpecCol).letter;
    ws.addConditionalFormatting({
      ref: `${colLetter}3:${colLetter}${2 + rows.length}`,
      rules: [
        {
          type: 'containsText',
          operator: 'containsText',
          text: dataset === 'inventory' ? 'LOW' : 'OUT_OF_SPEC',
          priority: 1,
          style: {
            fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } },
            font: { color: { argb: 'FFB91C1C' }, bold: true },
          },
        },
      ],
    });
  }

  // Sensible auto column widths
  ws.columns.forEach((col, i) => {
    const headerLen = (headers[i] || '').length;
    const maxData = rows.reduce((m, r) => Math.max(m, String(r[i] ?? '').length), 0);
    col.width = Math.min(42, Math.max(12, headerLen + 4, maxData + 4));
  });

  // Summary Sheet
  const sumSheet = wb.addWorksheet('Summary');
  sumSheet.addRow(['PEAK FACTORY OS — Executive Summary']);
  sumSheet.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF0B3C5D' } };
  sumSheet.addRow(['Dataset', sheetTitle]);
  sumSheet.addRow(['Total Records', rows.length]);
  for (const colIdx of [...numericCols, ...currencyCols]) {
    const colLetter = ws.getColumn(colIdx).letter;
    const escapedSheet = `'${sheetTitle.slice(0, 31).replace(/'/g, "''")}'`;
    sumSheet.addRow([
      `Sum (${headers[colIdx - 1]})`,
      rows.length > 0 ? { formula: `SUM(${escapedSheet}!${colLetter}3:${colLetter}${2 + rows.length})` } : 0,
    ]);
  }
  sumSheet.columns.forEach((c) => {
    c.width = 28;
  });

  // Meta Sheet
  const metaSheet = wb.addWorksheet('Meta');
  metaSheet.addRow(['Field', 'Value']);
  metaSheet.addRow(['Exported By', `${req.authUser!.fullName} (${req.authUser!.username})`]);
  metaSheet.addRow(['Role', req.authUser!.roleKey]);
  metaSheet.addRow(['Exported At (UTC)', new Date().toISOString()]);
  metaSheet.addRow(['Timezone', 'Asia/Tashkent']);
  metaSheet.addRow(['Language', lang.toUpperCase()]);
  metaSheet.addRow(['Filters', JSON.stringify({ line: line || 'all', product: product || 'all' })]);
  metaSheet.columns.forEach((c) => {
    c.width = 34;
  });

  const buffer = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="peak-${dataset}-${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(Buffer.from(buffer));
});

export default router;
