import {
  bigint,
  boolean,
  customType,
  date,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// A fonte da verdade do esquema é migrations/*.sql (inclui RLS e FKs compostas).
// Este arquivo só dá tipos às consultas.

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

const cents = (name: string) => bigint(name, { mode: 'number' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  planningScope: text('planning_scope').notNull().default('all').$type<'all' | 'personal'>(),
  calendarTokenHash: text('calendar_token_hash'),
  passwordHash: text('password_hash'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const passkeyCredentials = pgTable('passkey_credentials', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  publicKey: bytea('public_key').notNull(),
  counter: bigint('counter', { mode: 'number' }).notNull().default(0),
  transports: text('transports').array().notNull().default([]),
  label: text('label').notNull().default('Passkey'),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastUsedAt: ts('last_used_at'),
});

export const webauthnChallenges = pgTable('webauthn_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  challenge: text('challenge').notNull(),
  userId: uuid('user_id'),
  email: text('email'),
  displayName: text('display_name'),
  expiresAt: ts('expires_at').notNull(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  userAgent: text('user_agent'),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
});

export const wallets = pgTable('wallets', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  kind: text('kind').notNull().$type<'business' | 'personal'>(),
  name: text('name').notNull(),
  openingCents: bigint('opening_cents', { mode: 'number' }).notNull().default(0),
  cardClosingDay: smallint('card_closing_day'),
  cardDueDay: smallint('card_due_day'),
  isBenefit: boolean('is_benefit').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull().$type<'income' | 'expense'>(),
  parentId: uuid('parent_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  walletId: uuid('wallet_id').notNull(),
  categoryId: uuid('category_id'),
  kind: text('kind').notNull().$type<'income' | 'expense'>(),
  amountCents: cents('amount_cents').notNull(),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  description: text('description').notNull().default(''),
  source: text('source').notNull().default('manual').$type<'manual' | 'charge' | 'import' | 'installment'>(),
  externalId: text('external_id'),
  keepSeparate: boolean('keep_separate').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const students = pgTable('students', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  planName: text('plan_name').notNull().default('Mensal'),
  amountCents: cents('amount_cents').notNull(),
  billingDay: smallint('billing_day').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const charges = pgTable('charges', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  studentId: uuid('student_id').notNull(),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  amountCents: cents('amount_cents').notNull(),
  status: text('status').notNull().default('pending').$type<'pending' | 'paid' | 'canceled'>(),
  paidOn: date('paid_on', { mode: 'string' }),
  transactionId: uuid('transaction_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const contracts = pgTable('contracts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  counterparty: text('counterparty'),
  direction: text('direction').notNull().$type<'receivable' | 'payable'>(),
  status: text('status').notNull().default('active').$type<'active' | 'closed' | 'canceled'>(),
  notes: text('notes'),
  categoryId: uuid('category_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const installments = pgTable('installments', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  contractId: uuid('contract_id').notNull(),
  number: integer('number').notNull(),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  amountCents: cents('amount_cents').notNull(),
  status: text('status').notNull().default('pending').$type<'pending' | 'paid' | 'canceled'>(),
  paidOn: date('paid_on', { mode: 'string' }),
  transactionId: uuid('transaction_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const budgets = pgTable('budgets', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  categoryId: uuid('category_id').notNull(),
  limitCents: cents('limit_cents').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const goals = pgTable('goals', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  targetCents: cents('target_cents').notNull(),
  targetDate: date('target_date', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('active').$type<'active' | 'archived'>(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const goalContributions = pgTable('goal_contributions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  goalId: uuid('goal_id').notNull(),
  amountCents: cents('amount_cents').notNull(),
  contributedOn: date('contributed_on', { mode: 'string' }).notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const investments = pgTable('investments', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  kind: text('kind'),
  currentCents: bigint('current_cents', { mode: 'number' }),
  currentOn: date('current_on', { mode: 'string' }),
  status: text('status').notNull().default('active').$type<'active' | 'archived'>(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const investmentMovements = pgTable('investment_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  investmentId: uuid('investment_id').notNull(),
  kind: text('kind').notNull().$type<'deposit' | 'withdrawal'>(),
  amountCents: cents('amount_cents').notNull(),
  movedOn: date('moved_on', { mode: 'string' }).notNull(),
  walletId: uuid('wallet_id'),
  externalId: text('external_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const recoveryCodes = pgTable('recovery_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  codeHash: text('code_hash').notNull(),
  usedAt: ts('used_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid('user_id'),
  action: text('action').notNull(),
  entity: text('entity'),
  entityId: text('entity_id'),
  meta: jsonb('meta').notNull().default({}),
  ip: text('ip'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const categoryRules = pgTable('category_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  pattern: text('pattern').notNull(),
  categoryId: uuid('category_id').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const transfers = pgTable('transfers', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  fromWalletId: uuid('from_wallet_id').notNull(),
  toWalletId: uuid('to_wallet_id').notNull(),
  amountCents: cents('amount_cents').notNull(),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  note: text('note'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const pushSent = pgTable('push_sent', {
  userId: uuid('user_id').notNull(),
  sentOn: date('sent_on', { mode: 'string' }).notNull(),
});

// ---------------------------------------------------------------- v2: livro-razão

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull().$type<'checking' | 'cash' | 'card' | 'benefit' | 'investment' | 'goal'>(),
  openingCents: bigint('opening_cents', { mode: 'number' }).notNull().default(0),
  cardClosingDay: smallint('card_closing_day'),
  cardDueDay: smallint('card_due_day'),
  targetCents: bigint('target_cents', { mode: 'number' }),
  targetOn: date('target_on'),
  archivedAt: ts('archived_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const entries = pgTable('entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  accountId: uuid('account_id').notNull(),
  occurredOn: date('occurred_on').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  kind: text('kind').notNull().$type<'normal' | 'transfer' | 'yield'>().default('normal'),
  categoryId: uuid('category_id'),
  description: text('description').notNull().default(''),
  transferId: uuid('transfer_id'),
  externalId: text('external_id'),
  keepSeparate: boolean('keep_separate').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const bills = pgTable('bills', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  who: text('who'),
  direction: text('direction').notNull().$type<'pay' | 'receive'>(),
  status: text('status').notNull().default('active').$type<'active' | 'done' | 'canceled'>(),
  notes: text('notes'),
  categoryId: uuid('category_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const billParts = pgTable('bill_parts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  billId: uuid('bill_id').notNull(),
  number: integer('number').notNull(),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('pending').$type<'pending' | 'paid' | 'canceled'>(),
  paidOn: date('paid_on', { mode: 'string' }),
  entryId: uuid('entry_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const telegramLinks = pgTable('telegram_links', {
  userId: uuid('user_id').primaryKey(),
  chatId: bigint('chat_id', { mode: 'number' }).notNull(),
  linkedAt: ts('linked_at').notNull().defaultNow(),
});

export const telegramLinkCodes = pgTable('telegram_link_codes', {
  userId: uuid('user_id').primaryKey(),
  codeHash: text('code_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
});
