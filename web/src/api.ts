export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/me') window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(res.status, data?.error ?? 'error');
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: (path: string, body?: unknown) => request<void>('DELETE', path, body),
};

export interface Wallet {
  id: string;
  kind: 'business' | 'personal';
  name: string;
}
export interface Brand {
  name: string | null;
  profile: 'personal' | 'business';
  logo: boolean;
}
export type TeamRole = 'editor' | 'viewer';
export interface TeamMember {
  id: string;
  displayName: string;
  email: string;
  role: TeamRole;
  lastSeenAt: string | null;
}
export interface Team {
  members: TeamMember[];
  invites: { id: string; label: string; role: TeamRole; expiresAt: string }[];
}
export interface Session {
  user: { id: string; email: string; displayName: string };
  hasPassword?: boolean;
  isAdmin?: boolean;
  /** 'owner' é o dono da conta; os outros são da equipe e veem os dados dele. */
  role: 'owner' | TeamRole;
  wallets: Wallet[];
}
export interface Category {
  id: string;
  name: string;
  kind: 'income' | 'expense';
  parentId: string | null;
}
export interface Tx {
  id: string;
  walletId: string;
  categoryId: string | null;
  kind: 'income' | 'expense';
  amountCents: number;
  occurredOn: string;
  description: string;
  source: 'manual' | 'charge' | 'import' | 'installment';
}
export interface ImportItem {
  fitid: string;
  date: string;
  kind: 'income' | 'expense';
  amountCents: number;
  memo: string;
  status: 'new' | 'duplicate' | 'match' | 'bill';
  match: { id: string; occurredOn: string; description: string } | null;
  bill: { installmentId: string; name: string; number: number; totalCount: number; dueOn: string } | null;
  own: boolean;
  category: string | null;
  invest: { kind: 'deposit' | 'withdrawal'; suggestedId: string | null } | null;
}
export interface ImportPreview {
  format: 'ofx' | 'csv' | 'pdf';
  statementBalance: { cents: number; on: string | null } | null;
  total: number;
  counts: { new: number; duplicate: number; match: number; bill: number; own: number; invest: number };
  items: ImportItem[];
}
export interface ImportResult {
  imported: number;
  reconciled: number;
  billsPaid: number;
  skipped: number;
  transfers: number;
  invested: number;
  toGoals?: number;
  duplicates: number;
  balanceCents?: number;
}
export interface Budget {
  month: string;
  totalLimitCents: number;
  spentCents: number;
  uncategorizedCents: number;
  categories: { categoryId: string; name: string; limitCents: number | null; spentCents: number }[];
  daily: {
    daysLeft: number;
    allowanceCents: number;
    spentTodayCents: number;
    availableTodayCents: number;
    remainingCents: number;
  } | null;
}
export interface Savings {
  month: string;
  basisMonths: number;
  spentCents: number;
  uncategorizedCents: number;
  categories: {
    categoryId: string;
    name: string;
    spentCents: number;
    sharePct: number;
    avgCents: number | null;
    overAvgPct: number | null;
    children: { categoryId: string; name: string; spentCents: number }[];
  }[];
  commitments: { contractId: string; name: string; remaining: number; nextDueOn: string; nextCents: number; totalCents: number }[];
}
export interface BudgetSuggestions {
  basisMonths: number;
  items: { categoryId: string; name: string; avgCents: number }[];
}
export interface Goal {
  id: string;
  name: string;
  targetCents: number;
  targetDate: string;
  status: 'active' | 'archived';
  savedCents: number;
  remainingCents: number;
  reached: boolean;
  monthsLeft: number;
  monthlyNeededCents: number | null;
  contributedThisMonthCents: number;
  contributions: { id: string; amountCents: number; contributedOn: string }[];
}
export interface GoalsData {
  items: Goal[];
  plan: {
    totalMonthlyNeededCents: number;
    hasExpiredGoal: boolean;
    basisMonths: number;
    averageSurplusCents: number | null;
  };
}
export interface Investment {
  id: string;
  name: string;
  kind: string | null;
  status: 'active' | 'archived';
  investedCents: number;
  valueCents: number;
  yieldCents: number | null;
  currentOn: string | null;
  movements: { id: string; kind: 'deposit' | 'withdrawal'; amountCents: number; movedOn: string }[];
}
export interface InvestmentsData {
  items: Investment[];
  total: { investedCents: number; valueCents: number };
}
export type PlanningScope = 'all' | 'personal';
export interface Student {
  id: string;
  name: string;
  phone: string | null;
  planName: string;
  amountCents: number;
  billingDay: number;
  active: boolean;
}
export type ChargeStatus = 'pending' | 'overdue' | 'paid' | 'canceled';
export interface Charge {
  id: string;
  studentId: string;
  studentName: string;
  studentPhone: string | null;
  dueOn: string;
  amountCents: number;
  status: ChargeStatus;
  paidOn: string | null;
}
export interface Summary {
  month: string;
  wallets: {
    id: string;
    kind: string;
    name: string;
    balanceCents: number;
    incomeMonthCents: number;
    expenseMonthCents: number;
  }[];
}

export interface ContractSummary {
  id: string;
  name: string;
  counterparty: string | null;
  direction: 'receivable' | 'payable';
  status: 'active' | 'closed' | 'canceled';
  totalCount: number;
  paidCount: number;
  totalCents: number;
  paidCents: number;
  pendingCents: number;
  nextDueOn: string | null;
  overdueCount: number;
}
export interface ContractList {
  items: ContractSummary[];
  projection: { month: string; inCents: number; outCents: number }[];
  overdue: { inCents: number; outCents: number };
}
export type InstallmentStatus = 'pending' | 'overdue' | 'paid' | 'canceled';
export interface Installment {
  id: string;
  number: number;
  dueOn: string;
  amountCents: number;
  paidOn: string | null;
  status: InstallmentStatus;
}
export interface ContractDetail {
  contract: {
    id: string;
    name: string;
    counterparty: string | null;
    direction: 'receivable' | 'payable';
    status: 'active' | 'closed' | 'canceled';
    notes: string | null;
  };
  installments: Installment[];
}

export interface OpenInstallment {
  id: string;
  contractId: string;
  name: string;
  direction: 'receivable' | 'payable';
  categoryId: string | null;
  number: number;
  totalCount: number;
  dueOn: string;
  amountCents: number;
  overdue: boolean;
}
export interface OpenInstallments {
  items: OpenInstallment[];
  totals: {
    receivableCents: number;
    payableCents: number;
    overdueCount: number;
    overdueReceivableCents: number;
    overduePayableCents: number;
  };
}

export interface RecoveryStatus {
  remaining: number;
}

const MESSAGES: Record<string, string> = {
  registration_closed: 'O cadastro está fechado.',
  email_in_use: 'Esse e-mail já tem conta.',
  invalid_credentials: 'E-mail ou senha não conferem.',
  password_too_short: 'A senha precisa ter pelo menos 10 caracteres.',
  password_too_long: 'A senha é longa demais (máximo 128).',
  password_weak: 'Essa senha é fácil de adivinhar. Misture palavras, números e não use seu e-mail.',
  too_many_attempts: 'Muitas tentativas erradas. Espere alguns minutos e tente de novo.',
  account_blocked: 'Esta conta foi bloqueada. Fale com quem administra o app.',
  cannot_target_self: 'Você não pode fazer isso na sua própria conta.',
  cannot_target_admin: 'Contas de administrador não são alteradas por aqui.',
  confirm_mismatch: 'O e-mail digitado não confere.',
  read_only: 'Seu acesso é só para ver. Peça a quem cuida da conta para mudar sua permissão.',
  owner_only: 'Só o dono da conta pode fazer isso.',
  invite_invalid: 'Este convite já foi usado, foi cancelado ou venceu. Peça um novo.',
  team_full: 'A equipe chegou ao limite de 20 pessoas, contando os convites abertos.',
  user_blocked: 'Libere a conta antes de gerar códigos.',
  reauth_required: 'Por segurança, saia e entre de novo com o Face ID/digital, e então crie a senha.',
  no_password: 'Você ainda não tem senha.',
  no_passkey: 'Cadastre o Face ID/digital deste aparelho antes de remover a senha, senão você ficaria sem acesso.',
  challenge_expired: 'Demorou demais. Tente de novo.',
  verification_failed: 'Não deu para confirmar o Face ID/digital. Tente de novo.',
  validation: 'Confira os campos.',
  charge_transaction: 'Esse lançamento veio de uma cobrança paga.',
  installment_transaction: 'Esse lançamento veio de uma parcela paga.',
  installment_canceled: 'Essa parcela foi cancelada.',
  installment_paid: 'Essa parcela já foi paga.',
  locked_amount: 'Esse lançamento vem dos Vencimentos: corrija o valor e a data lá.',
  installment_not_pending: 'Essa parcela já foi paga ou cancelada.',
  category_exists: 'Já existe uma categoria com esse nome.',
  category_has_children: 'Apague ou mova as subcategorias antes.',
  account_has_activity: 'Esta conta já tem lançamentos ou transferências, então não dá para apagar.',
  account_is_default: 'Esta é a conta principal e não pode ser apagada.',
  too_many_accounts: 'Você chegou ao limite de contas.',
  same_account: 'Escolha duas contas diferentes.',
  no_push_device: 'Ligue os avisos neste aparelho primeiro.',
  push_failed: 'Não consegui enviar agora. Tente de novo em instantes.',
  no_category: 'Escolha uma categoria primeiro.',
  description_too_short: 'A descrição é curta demais para virar regra.',
  contract_canceled: 'Esse contrato foi cancelado.',
  invalid_statement: 'Não consegui ler esse arquivo. Tente o OFX ou o CSV; se for PDF, precisa ser o baixado do app (não foto ou escaneado).',
  pdf_totals_mismatch: 'O PDF não bateu com o total de entradas e saídas do próprio extrato, então não importei nada. Tente o CSV ou o OFX.',
  pdf_ambiguous: 'Não consegui saber o que é entrada e o que é saída nesse PDF. Use o OFX ou o CSV.',
  empty_statement: 'O arquivo não tem nenhuma movimentação.',
  statement_too_large: 'Arquivo grande demais. Exporte um período menor.',
  locked_description: 'A descrição desse lançamento não pode ser alterada.',
  invalid_category: 'Essa categoria não serve para esse tipo de lançamento.',
  goal_archived: 'Essa meta está arquivada.',
  locked_wallet: 'Esse lançamento fica no Negócio, porque veio de uma cobrança ou parcela.',
  conflict: 'Já existe esse mesmo lançamento do extrato na outra carteira.',
  investment_archived: 'Esse investimento está arquivado.',
  last_passkey: 'Mantenha pelo menos um aparelho.',
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return MESSAGES[err.code] ?? `Algo deu errado. Tente de novo. (erro ${err.status}: ${err.code.slice(0, 40)})`;
  if (err instanceof Error && err.name === 'NotAllowedError') return 'Cancelado.';
  return 'Algo deu errado. Tente de novo.';
}

export interface ReportCategory {
  categoryId: string | null;
  name: string;
  cents: number;
  sharePct: number;
  children: { id: string; name: string; cents: number }[];
}
export interface Totals {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}
export interface Report {
  from: string;
  to: string;
  days: number;
  totals: Totals;
  previous: Totals & { from: string; to: string };
  byMonth: { month: string; incomeCents: number; expenseCents: number }[];
  expenseByCategory: ReportCategory[];
  incomeByCategory: ReportCategory[];
  topExpenses: { date: string; description: string; cents: number }[];
  tax: { healthCents: number; educationCents: number; yieldsCents: number };
}

export interface NotePreview {
  total: number;
  duplicates: number;
  ignored: { line: number; text: string }[];
  items: { line: number; date: string; kind: 'income' | 'expense'; amountCents: number; description: string; duplicate: boolean; category: string | null }[];
}
export interface NoteResult {
  imported: number;
  duplicates: number;
  skipped: number;
  ignored: number;
}

export interface RecurringSuggestion {
  name: string;
  kind: 'income' | 'expense';
  amountCents: number;
  months: number;
  lastOn: string;
  day: number;
  categoryId: string | null;
}

export interface BalanceData {
  balanceCents: number;
  asOf: string;
}

export interface Account {
  id: string;
  name: string;
  balanceCents: number;
  isDefault: boolean;
  canDelete: boolean;
  benefit: null | { spentCents: number; creditedCents: number };
  card: null | {
    closingDay: number;
    dueDay: number;
    openCents: number;
    closedCents: number;
    owedCents: number;
    closesOn: string;
    closedDueOn: string;
    openDueOn: string;
  };
}
export interface AccountsData {
  items: Account[];
  totalCents: number;
  cardsOwedCents: number;
  benefitCents: number;
  asOf: string;
}
export interface TransferRow {
  id: string;
  fromId: string;
  toId: string;
  amountCents: number;
  occurredOn: string;
  note: string | null;
}
