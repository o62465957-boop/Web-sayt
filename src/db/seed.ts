import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  accounts,
  appSettings,
  batches,
  financeConfigs,
  hrCandidates,
  hrPositions,
  ideas,
  inventoryItems,
  kpiEntries,
  letters,
  productionOrders,
  roles,
  tasks,
} from './schema.ts';
import { DEFAULT_ROLES } from '../shared/permissions.ts';
import { CHART_OF_ACCOUNTS, KPI_TARGETS } from '../shared/domain.ts';
import { encryptField } from '../server/crypto.ts';

let seededSystem = false;

export async function ensureSystemDefaults(): Promise<void> {
  if (seededSystem) return;
  try {
    for (const r of DEFAULT_ROLES) {
      await db
        .insert(roles)
        .values({
          key: r.key,
          nameUz: r.nameUz,
          nameEn: r.nameEn,
          nameRu: r.nameRu,
          isSystem: r.isSystem,
          modules: r.modules,
          permissions: r.permissions,
        })
        .onConflictDoNothing({ target: roles.key });
    }

    for (const acc of CHART_OF_ACCOUNTS) {
      await db
        .insert(accounts)
        .values({
          code: acc.code,
          nameKey: acc.nameKey,
          side: acc.side,
          openingBalance: acc.opening,
        })
        .onConflictDoNothing({ target: accounts.code });
    }

    const finCount = await db.select({ value: count() }).from(financeConfigs);
    if ((finCount[0]?.value ?? 0) === 0) {
      await db.insert(financeConfigs).values({
        scenario: 1,
        price: 3600,
        vol: 3.6,
        updatedByName: 'System',
      });
    }

    const invCount = await db.select({ value: count() }).from(inventoryItems);
    if ((invCount[0]?.value ?? 0) === 0) {
      const defaultInventory = [
        { itemKey: 'n0', nameUz: 'Suv (tozalangan)', nameEn: 'Purified Water', nameRu: 'Вода очищенная', unit: 'L', quantity: 12000, minStock: 1500, lotNumber: 'LOT-WTR-2026-12' },
        { itemKey: 'n1', nameUz: 'Shakar', nameEn: 'Sugar', nameRu: 'Сахар', unit: 'kg', quantity: 1800, minStock: 2000, lotNumber: 'LOT-SUG-2026-44' },
        { itemKey: 'n2', nameUz: 'Konsentrat', nameEn: 'Beverage Concentrate', nameRu: 'Концентрат', unit: 'kg', quantity: 96, minStock: 60, lotNumber: 'LOT-CON-2026-09' },
        { itemKey: 'n3', nameUz: 'PET shisha 0,5/1 L', nameEn: 'PET Bottles 0.5/1 L', nameRu: 'ПЭТ бутылки 0,5/1 л', unit: 'pcs', quantity: 24000, minStock: 15000, lotNumber: 'LOT-PET-2026-88' },
        { itemKey: 'n4', nameUz: 'Alyumin banka 0,33 L', nameEn: 'Aluminum Cans 0.33 L', nameRu: 'Банки 0,33 л', unit: 'pcs', quantity: 8200, minStock: 10000, lotNumber: 'LOT-CAN-2026-19' },
        { itemKey: 'n5', nameUz: 'Qopqoq (PE)', nameEn: 'Bottle Caps', nameRu: 'Крышки', unit: 'pcs', quantity: 31000, minStock: 20000, lotNumber: 'LOT-CAP-2026-51' },
        { itemKey: 'n6', nameUz: 'CO₂ (oziq-ovqat)', nameEn: 'Food-grade CO₂', nameRu: 'CO₂ пищевой', unit: 'kg', quantity: 540, minStock: 300, lotNumber: 'LOT-CO2-2026-14' },
      ];
      for (const item of defaultInventory) {
        await db.insert(inventoryItems).values(item).onConflictDoNothing({ target: inventoryItems.itemKey });
      }
    }

    await db
      .insert(appSettings)
      .values({ key: 'data_retention', value: { auditDays: 1825, eventLogDays: 90, candidateDays: 365 } })
      .onConflictDoNothing({ target: appSettings.key });

    seededSystem = true;
  } catch (err) {
    console.error('ensureSystemDefaults failed:', err);
  }
}

export async function seedDemoOperationalData(actorName = 'System'): Promise<void> {
  await ensureSystemDefaults();

  const orderCount = await db.select({ value: count() }).from(productionOrders);
  if ((orderCount[0]?.value ?? 0) === 0) {
    const insertedOrders = await db
      .insert(productionOrders)
      .values([
        { orderNo: 'PO-2041', productCode: 'FROST', productName: 'PEAK Frost 0.5 L PET', line: '2', plannedQty: 12000, actualQty: 12000, status: 'completed', updatedByName: actorName },
        { orderNo: 'PO-2042', productCode: 'CITRUS', productName: 'PEAK Citrus 0.33 L', line: '1', plannedQty: 9600, actualQty: 9600, status: 'completed', updatedByName: actorName },
        { orderNo: 'PO-2043', productCode: 'BERRY', productName: 'PEAK Berry 1.0 L PET', line: '2', plannedQty: 6000, actualQty: 6000, status: 'completed', updatedByName: actorName },
        { orderNo: 'PO-2044', productCode: 'ZERO', productName: 'PEAK Zero 0.5 L PET', line: '1', plannedQty: 8000, actualQty: 5200, status: 'active', updatedByName: actorName },
      ])
      .returning();

    await db.insert(batches).values([
      {
        batchCode: 'PEAK-FROST-20261213-001',
        orderId: insertedOrders[0]?.id,
        orderNo: 'PO-2041',
        productCode: 'FROST',
        productName: 'PEAK Frost 0.5 L PET',
        line: '2',
        qty: 12000,
        rejects: 180,
        rawLots: { n0: 'LOT-WTR-2026-12', n1: 'LOT-SUG-2026-44', n2: 'LOT-CON-2026-09', n3: 'LOT-PET-2026-88', n5: 'LOT-CAP-2026-51', n6: 'LOT-CO2-2026-14' },
        bomUsed: [6000, 600, 30, 12000, 0, 12000, 72],
        checks: [1, 1, 1, 1, 0, 0],
        measurements: [10.6, 3.1, 4.0, 100.2, null, null],
        released: false,
        updatedByName: actorName,
      },
      {
        batchCode: 'PEAK-CITRUS-20261212-002',
        orderId: insertedOrders[1]?.id,
        orderNo: 'PO-2042',
        productCode: 'CITRUS',
        productName: 'PEAK Citrus 0.33 L',
        line: '1',
        qty: 9600,
        rejects: 240,
        rawLots: { n0: 'LOT-WTR-2026-12', n1: 'LOT-SUG-2026-44', n2: 'LOT-CON-2026-09', n4: 'LOT-CAN-2026-19', n6: 'LOT-CO2-2026-14' },
        bomUsed: [3168, 316.8, 17.3, 0, 9600, 0, 43.2],
        checks: [1, 1, 1, 1, 1, 1],
        measurements: [10.2, 3.0, 3.9, 99.8, 1, 1],
        released: false,
        updatedByName: actorName,
      },
      {
        batchCode: 'PEAK-BERRY-20261211-001',
        orderId: insertedOrders[2]?.id,
        orderNo: 'PO-2043',
        productCode: 'BERRY',
        productName: 'PEAK Berry 1.0 L PET',
        line: '2',
        qty: 6000,
        rejects: 310,
        rawLots: { n0: 'LOT-WTR-2026-12', n1: 'LOT-SUG-2026-44', n2: 'LOT-CON-2026-09', n3: 'LOT-PET-2026-88', n5: 'LOT-CAP-2026-51', n6: 'LOT-CO2-2026-14' },
        bomUsed: [6000, 600, 30, 6000, 0, 6000, 66],
        checks: [1, 2, 1, 1, 1, 1],
        measurements: [11.1, 3.8, 4.1, 100.0, 1, 1],
        released: false,
        updatedByName: actorName,
      },
    ]);
  }

  const posCount = await db.select({ value: count() }).from(hrPositions);
  if ((posCount[0]?.value ?? 0) === 0) {
    const positions = [
      { posKey: 'p0', titleUz: 'Direktor (CEO) — Abduraxatov Ozodbek', titleEn: 'CEO / Director — Abduraxatov Ozodbek', titleRu: 'Директор — Абдурахатов Озодбек', headcount: 1, filled: 1, sal: '18' },
      { posKey: 'p1', titleUz: 'Operatsion menejer', titleEn: 'Operations Manager', titleRu: 'Операционный менеджер', headcount: 1, filled: 1, sal: '12' },
      { posKey: 'p2', titleUz: 'Ishlab chiqarish nazoratchisi', titleEn: 'Production Supervisor', titleRu: 'Супервайзер производства', headcount: 2, filled: 1, sal: '7' },
      { posKey: 'p3', titleUz: 'Sifat mutaxassisi (QC)', titleEn: 'Quality Specialist (QC)', titleRu: 'Специалист по качеству (QC)', headcount: 2, filled: 1, sal: '6' },
      { posKey: 'p4', titleUz: 'Kadrlar (HR) mutaxassisi', titleEn: 'HR Specialist', titleRu: 'Специалист по кадрам (HR)', headcount: 1, filled: 1, sal: '6.5' },
      { posKey: 'p5', titleUz: 'Ombor va logistika mutaxassisi', titleEn: 'Warehouse & Logistics Specialist', titleRu: 'Специалист склада и логистики', headcount: 2, filled: 2, sal: '6' },
      { posKey: 'p6', titleUz: 'Zavod liniya operatori', titleEn: 'Production Line Operator', titleRu: 'Оператор линии розлива', headcount: 6, filled: 4, sal: '4.5' },
      { posKey: 'p7', titleUz: 'Buxgalteriya — Boypoʻlatov Jasur', titleEn: 'Accountant — Boypoʻlatov Jasur', titleRu: 'Бухгалтерия — Бойпулатов Жасур', headcount: 1, filled: 1, sal: '8' },
      { posKey: 'p8', titleUz: 'Statistika boʻlimi — Mingboyev Sardor', titleEn: 'Statistics Dept — Mingboyev Sardor', titleRu: 'Отдел статистики — Мингбоев Сардор', headcount: 1, filled: 1, sal: '7.5' },
    ];
    for (const p of positions) {
      await db.insert(hrPositions).values({
        posKey: p.posKey,
        titleUz: p.titleUz,
        titleEn: p.titleEn,
        titleRu: p.titleRu,
        headcount: p.headcount,
        filled: p.filled,
        salaryEnc: encryptField(p.sal),
        updatedByName: actorName,
      });
    }

    await db.insert(hrCandidates).values([
      { fullNameEnc: encryptField('Aziza Karimova'), contactEnc: encryptField('+998 90 123 45 67'), posKey: 'p2', interviewAt: '2026-12-16T10:00', status: 1, notesEnc: encryptField('ISO 22000 lab experience'), updatedByName: actorName },
      { fullNameEnc: encryptField('Jasur Mirzayev'), contactEnc: encryptField('+998 93 555 22 11'), posKey: 'p5', interviewAt: '2026-12-16T14:30', status: 1, notesEnc: encryptField('Tashkent retail network'), updatedByName: actorName },
      { fullNameEnc: encryptField('Dilnoza Rahimova'), contactEnc: encryptField('+998 97 888 12 00'), posKey: 'p8', interviewAt: '2026-12-17T11:00', status: 0, notesEnc: encryptField('Excel & PowerBI'), updatedByName: actorName },
    ]);
  }

  const kpiCount = await db.select({ value: count() }).from(kpiEntries);
  if ((kpiCount[0]?.value ?? 0) === 0) {
    const month = new Date().toISOString().slice(0, 7);
    const sampleActuals = [2.9, 10.4, 1180, 125, 76000, 29, 24];
    for (let i = 0; i < KPI_TARGETS.length; i++) {
      await db.insert(kpiEntries).values({
        kpiKey: KPI_TARGETS[i].key,
        periodMonth: month,
        target: KPI_TARGETS[i].target,
        actual: sampleActuals[i] ?? null,
        updatedByName: actorName,
      });
    }
  }

  const taskCount = await db.select({ value: count() }).from(tasks);
  if ((taskCount[0]?.value ?? 0) === 0) {
    const todayStr = new Date().toISOString().slice(0, 10);
    await db.insert(tasks).values([
      {
        title: '2-liniya plomba mashinasini CIP tozalash',
        description: 'Smena boshlanishidan oldin 2-liniya quyish boshchalarini sanitariya tekshiruvidan oʻtkazish.',
        assigneeRole: 'emp',
        assigneeName: 'Sex brigadasi',
        department: 'factory',
        dueDate: todayStr,
        priority: 1,
        status: 0,
        statusHistory: [{ status: 0, by: actorName, at: new Date().toISOString() }],
        updatedByName: actorName,
      },
      {
        title: 'B omborda qopqoq zaxirasini qayta sanash',
        description: 'PEAK Frost va Berry 0.5/1.0L qopqoqlarining haqiqiy qoldigʻini solishtirish.',
        assigneeRole: 'emp',
        assigneeName: 'Ombor mudiri',
        department: 'factory',
        dueDate: todayStr,
        priority: 0,
        status: 2,
        statusHistory: [{ status: 0, by: actorName, at: new Date().toISOString() }],
        updatedByName: actorName,
      },
      {
        title: '1-liniya kunlik smena hisoboti',
        description: 'PEAK Zero 0.5 L quyish chiqishi va brak foizini topshirish.',
        assigneeRole: 'ops',
        assigneeName: 'Operatsiyalar',
        department: 'operations',
        dueDate: todayStr,
        priority: 0,
        status: 3,
        statusHistory: [{ status: 0, by: actorName, at: new Date().toISOString() }],
        updatedByName: actorName,
      },
    ]);
  }

  const ideaCount = await db.select({ value: count() }).from(ideas);
  if ((ideaCount[0]?.value ?? 0) === 0) {
    await db.insert(ideas).values([
      { kind: 'business', title: '0,5 L narxini +5% ga sinovdan oʻtkazish', description: 'Toshkent markaziy doʻkonlarida narx elastikligini tekshirish.', impact: 5, effort: 2, likelihood: 3, ceoDecision: 'approved', ceoNote: 'Q1 pilotga kiritildi', createdByName: actorName },
      { kind: 'business', title: 'Qishki limited edition (zanjabil-limon)', description: 'HoReCa va premium savdo nuqtalari uchun mavsumiy SKUni sinash.', impact: 4, effort: 3, likelihood: 3, ceoDecision: 'pending', createdByName: actorName },
      { kind: 'risk', title: 'Yetakchi brendlar narx bosimi', description: 'Yoz mavsumi oldidan aksiya va chegirmalar orqali marjaga bosim.', impact: 4, effort: 2, likelihood: 4, ceoDecision: 'pending', createdByName: actorName },
      { kind: 'risk', title: 'Shakar xomashyosi mavsumiy tanqisligi', description: 'Zaxira minimumini 2 500 kg gacha oshirish va ikki yetkazib beruvchi bilan shartnoma.', impact: 5, effort: 2, likelihood: 3, ceoDecision: 'pending', createdByName: actorName },
    ]);
  }

  const letterCount = await db.select({ value: count() }).from(letters);
  if ((letterCount[0]?.value ?? 0) === 0) {
    await db.insert(letters).values({
      regNumber: 'OUT-2026-0001',
      direction: 'outgoing',
      templateType: 'request',
      senderName: actorName,
      senderDept: 'management',
      recipientDept: 'statistics',
      subject: 'Kunlik tushum va ishlab chiqarish xarajati hisoboti',
      bodyHtml: '<p>Assalomu alaykum. Bugungi smena yakuni boʻyicha kunlik tushum va ishlab chiqarish xarajati koʻrsatkichlarini taqdim etishingizni soʻraymiz.</p>',
      priority: 'normal',
      deadline: new Date().toISOString().slice(0, 10),
      status: 'sent',
    });
  }
}
