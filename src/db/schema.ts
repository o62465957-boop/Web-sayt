import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  nameUz: text('name_uz').notNull(),
  nameEn: text('name_en').notNull(),
  nameRu: text('name_ru').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  modules: jsonb('modules').$type<string[]>().notNull(),
  permissions: jsonb('permissions').$type<string[]>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  roleKey: text('role_key').notNull(),
  department: text('department').notNull().default('management'),
  passwordHash: text('password_hash').notNull(),
  quickCodeHash: text('quick_code_hash'),
  totpSecretEnc: text('totp_secret_enc'),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  recoveryCodesHash: jsonb('recovery_codes_hash').$type<string[]>().notNull().default([]),
  require2fa: boolean('require_2fa').notNull().default(false),
  lockMinutes: integer('lock_minutes').notNull().default(5),
  telegramChatId: text('telegram_chat_id'),
  pushEnabled: boolean('push_enabled').notNull().default(false),
  soundEnabled: boolean('sound_enabled').notNull().default(true),
  active: boolean('active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  refreshTokenHash: text('refresh_token_hash').notNull(),
  deviceInfo: text('device_info').notNull().default('Browser'),
  ip: text('ip').notNull().default(''),
  stepUpUntil: timestamp('step_up_until'),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const invites = pgTable('invites', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  username: text('username').notNull(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  roleKey: text('role_key').notNull(),
  department: text('department').notNull(),
  purpose: text('purpose').notNull().default('onboard'), // 'onboard' | 'recovery'
  createdByUserId: integer('created_by_user_id').references(() => users.id),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const authRateLimits = pgTable('auth_rate_limits', {
  key: text('key').primaryKey(),
  attempts: integer('attempts').notNull().default(0),
  blockedUntil: timestamp('blocked_until'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const financeConfigs = pgTable('finance_configs', {
  id: serial('id').primaryKey(),
  scenario: integer('scenario').notNull().default(1), // 0, 1, 2
  price: integer('price').notNull().default(3600),
  vol: doublePrecision('vol').notNull().default(3.6),
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const kpiEntries = pgTable('kpi_entries', {
  id: serial('id').primaryKey(),
  kpiKey: text('kpi_key').notNull(), // k0..k6
  periodMonth: text('period_month').notNull(), // YYYY-MM
  target: doublePrecision('target').notNull(),
  actual: doublePrecision('actual'),
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const productionOrders = pgTable('production_orders', {
  id: serial('id').primaryKey(),
  orderNo: text('order_no').notNull().unique(),
  productCode: text('product_code').notNull(),
  productName: text('product_name').notNull(),
  line: text('line').notNull(),
  plannedQty: integer('planned_qty').notNull(),
  actualQty: integer('actual_qty').notNull().default(0),
  status: text('status').notNull().default('active'), // active | completed | cancelled
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const inventoryItems = pgTable('inventory_items', {
  id: serial('id').primaryKey(),
  itemKey: text('item_key').notNull().unique(), // n0..n6
  nameUz: text('name_uz').notNull(),
  nameEn: text('name_en').notNull(),
  nameRu: text('name_ru').notNull(),
  unit: text('unit').notNull(),
  quantity: doublePrecision('quantity').notNull().default(0),
  minStock: doublePrecision('min_stock').notNull().default(0),
  lotNumber: text('lot_number').notNull().default('LOT-2026-01'),
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const batches = pgTable('batches', {
  id: serial('id').primaryKey(),
  batchCode: text('batch_code').notNull().unique(),
  orderId: integer('order_id').references(() => productionOrders.id),
  orderNo: text('order_no').notNull(),
  productCode: text('product_code').notNull(),
  productName: text('product_name').notNull(),
  line: text('line').notNull(),
  qty: integer('qty').notNull(),
  rejects: integer('rejects').notNull().default(0),
  rawLots: jsonb('raw_lots').$type<Record<string, string>>().notNull().default({}),
  bomUsed: jsonb('bom_used').$type<number[]>().notNull().default([]),
  checks: jsonb('checks').$type<number[]>().notNull().default([0, 0, 0, 0, 0, 0]),
  measurements: jsonb('measurements').$type<(number | null)[]>().notNull().default([null, null, null, null, null, null]),
  released: boolean('released').notNull().default(false),
  releasedBy: text('released_by'),
  releasedAt: timestamp('released_at'),
  cancelled: boolean('cancelled').notNull().default(false),
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  nameKey: text('name_key').notNull(),
  side: integer('side').notNull(), // 0 = Active, 1 = Passive
  openingBalance: doublePrecision('opening_balance').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const ledgerEntries = pgTable('ledger_entries', {
  id: serial('id').primaryKey(),
  entryNo: text('entry_no').notNull().unique(),
  drAccount: text('dr_account').notNull(),
  crAccount: text('cr_account').notNull(),
  amount: doublePrecision('amount').notNull(),
  note: text('note').notNull().default(''),
  reversesEntryId: integer('reverses_entry_id'),
  createdBy: integer('created_by'),
  createdByName: text('created_by_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const accountingDocs = pgTable('accounting_docs', {
  id: serial('id').primaryKey(),
  docType: integer('doc_type').notNull(), // 0..3
  docNumber: text('doc_number').notNull(),
  amount: doublePrecision('amount').notNull().default(0),
  note: text('note').notNull().default(''),
  fileId: integer('file_id'),
  createdBy: integer('created_by'),
  createdByName: text('created_by_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const hrPositions = pgTable('hr_positions', {
  id: serial('id').primaryKey(),
  posKey: text('pos_key').notNull().unique(),
  titleUz: text('title_uz').notNull(),
  titleEn: text('title_en').notNull(),
  titleRu: text('title_ru').notNull(),
  headcount: integer('headcount').notNull().default(1),
  filled: integer('filled').notNull().default(0),
  salaryEnc: text('salary_enc').notNull(), // AES-256-GCM encrypted numeric string (mln UZS)
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const hrCandidates = pgTable('hr_candidates', {
  id: serial('id').primaryKey(),
  fullNameEnc: text('full_name_enc').notNull(),
  contactEnc: text('contact_enc').notNull(),
  posKey: text('pos_key').notNull(),
  interviewAt: text('interview_at').notNull().default(''),
  status: integer('status').notNull().default(0), // 0..4
  notesEnc: text('notes_enc').notNull().default(''),
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const letters = pgTable('letters', {
  id: serial('id').primaryKey(),
  regNumber: text('reg_number').notNull().unique(),
  direction: text('direction').notNull().default('outgoing'), // 'outgoing' | 'incoming'
  templateType: text('template_type').notNull().default('notice'), // 'order' | 'request' | 'notice' | 'reply'
  senderId: integer('sender_id').references(() => users.id),
  senderName: text('sender_name').notNull(),
  senderDept: text('sender_dept').notNull(),
  recipientDept: text('recipient_dept').notNull(),
  recipientUserId: integer('recipient_user_id'),
  subject: text('subject').notNull(),
  bodyHtml: text('body_html').notNull(),
  priority: text('priority').notNull().default('normal'), // 'normal' | 'urgent'
  deadline: text('deadline').notNull().default(''),
  status: text('status').notNull().default('sent'), // 'draft' | 'sent' | 'read' | 'answered' | 'closed'
  readAt: timestamp('read_at'),
  readBy: text('read_by'),
  attachments: jsonb('attachments').$type<{ fileId: number; name: string; size: number }[]>().notNull().default([]),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const letterReplies = pgTable('letter_replies', {
  id: serial('id').primaryKey(),
  letterId: integer('letter_id')
    .references(() => letters.id, { onDelete: 'cascade' })
    .notNull(),
  senderId: integer('sender_id'),
  senderName: text('sender_name').notNull(),
  senderRole: text('sender_role').notNull(),
  bodyHtml: text('body_html').notNull(),
  attachments: jsonb('attachments').$type<{ fileId: number; name: string; size: number }[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tasks = pgTable('tasks', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  assigneeId: integer('assignee_id'),
  assigneeRole: text('assignee_role').notNull(),
  assigneeName: text('assignee_name').notNull(),
  department: text('department').notNull().default('factory'),
  dueDate: text('due_date').notNull().default(''),
  priority: integer('priority').notNull().default(0), // 0 normal, 1 urgent
  status: integer('status').notNull().default(0), // 0..4
  comments: jsonb('comments')
    .$type<{ id: string; userName: string; text: string; createdAt: string }[]>()
    .notNull()
    .default([]),
  attachments: jsonb('attachments')
    .$type<{ fileId: number; name: string; size: number }[]>()
    .notNull()
    .default([]),
  statusHistory: jsonb('status_history')
    .$type<{ status: number; by: string; at: string }[]>()
    .notNull()
    .default([]),
  updatedBy: integer('updated_by'),
  updatedByName: text('updated_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const ideas = pgTable('ideas', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull().default('business'), // 'business' | 'app' | 'risk'
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  impact: integer('impact').notNull().default(3),
  effort: integer('effort').notNull().default(2),
  likelihood: integer('likelihood').notNull().default(3),
  votes: jsonb('votes').$type<number[]>().notNull().default([]),
  comments: jsonb('comments')
    .$type<{ id: string; userName: string; text: string; createdAt: string }[]>()
    .notNull()
    .default([]),
  ceoDecision: text('ceo_decision').notNull().default('pending'), // 'pending' | 'approved' | 'deferred' | 'rejected'
  ceoNote: text('ceo_note').notNull().default(''),
  createdBy: integer('created_by'),
  createdByName: text('created_by_name').notNull().default('System'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  targetUserId: integer('target_user_id'),
  targetRole: text('target_role'),
  targetDept: text('target_dept'),
  type: text('type').notNull(), // 'task_assigned' | 'task_status' | 'task_overdue' | 'letter_new' | 'letter_reply' | 'batch_awaiting' | 'low_stock' | 'kpi_missing' | 'approval_request' | 'qc_alert'
  category: text('category').notNull().default('alerts'), // 'tasks' | 'letters' | 'alerts'
  titleUz: text('title_uz').notNull(),
  titleEn: text('title_en').notNull(),
  titleRu: text('title_ru').notNull(),
  senderName: text('sender_name').notNull(),
  department: text('department').notNull(),
  relatedModule: text('related_module').notNull(),
  relatedId: integer('related_id'),
  readByUserIds: jsonb('read_by_user_ids').$type<number[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const uploadedFiles = pgTable('uploaded_files', {
  id: serial('id').primaryKey(),
  storageName: text('storage_name').notNull().unique(),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  uploadedBy: integer('uploaded_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const exportPresets = pgTable('export_presets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  dataset: text('dataset').notNull(),
  filters: jsonb('filters').$type<Record<string, string>>().notNull().default({}),
  format: text('format').notNull().default('xlsx'),
  weeklySchedule: boolean('weekly_schedule').notNull().default(false),
  deliveryChannel: text('delivery_channel').notNull().default('email'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  seq: integer('seq').notNull().unique(),
  prevHash: text('prev_hash').notNull(),
  entryHash: text('entry_hash').notNull(),
  userId: integer('user_id'),
  username: text('username').notNull().default(''),
  userName: text('user_name').notNull().default(''),
  userRole: text('user_role').notNull().default(''),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull().default(''),
  oldValue: jsonb('old_value'),
  newValue: jsonb('new_value'),
  ip: text('ip').notNull().default(''),
  device: text('device').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const eventLogs = pgTable('event_logs', {
  id: serial('id').primaryKey(),
  eventType: text('event_type').notNull(),
  module: text('module').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  targetRoles: jsonb('target_roles').$type<string[]>(),
  targetDepts: jsonb('target_depts').$type<string[]>(),
  targetUserId: integer('target_user_id'),
  actorName: text('actor_name').notNull().default('System'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
