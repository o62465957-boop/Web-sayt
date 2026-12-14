export interface ProductSpec {
  code: string;
  name: string;
  bom: number[]; // per 1,000 units: [water L, sugar kg, concentrate kg, PET pcs, cans pcs, caps pcs, CO2 kg]
  brix: [number, number];
}

export const PRODUCTS: ProductSpec[] = [
  { name: 'PEAK Frost 0.5 L PET', code: 'FROST', bom: [500, 50, 2.5, 1000, 0, 1000, 6], brix: [10.0, 11.5] },
  { name: 'PEAK Citrus 0.33 L', code: 'CITRUS', bom: [330, 33, 1.8, 0, 1000, 0, 4.5], brix: [9.5, 11.0] },
  { name: 'PEAK Berry 1.0 L PET', code: 'BERRY', bom: [1000, 100, 5.0, 1000, 0, 1000, 11], brix: [10.5, 12.0] },
  { name: 'PEAK Zero 0.5 L PET', code: 'ZERO', bom: [500, 0, 2.5, 1000, 0, 1000, 6], brix: [0.0, 0.5] },
];

export const QUALITY_SPECS: Record<number, [number, number]> = {
  1: [2.8, 3.5], // pH
  2: [3.5, 4.5], // CO2 g/L
  3: [98.0, 102.0], // Fill volume %
};

export const FINANCE_CONSTANTS = {
  VOL: [3.6, 7.2, 10.8] as const,
  FIX: [2.4, 3.0, 3.6] as const,
  MKT: [3.0, 3.6, 4.0] as const,
  SCENARIO_SALES_FACTOR: [0.8, 1.0, 1.2] as const,
  SCENARIO_COST_FACTOR: [1.05, 1.0, 0.98] as const,
  BUDGET_BREAKDOWN: [1.0, 0.8, 0.4, 0.4, 0.2, 0.2] as const,
  QUARTERLY_SALES: [0.4, 0.8, 1.4, 1.0] as const,
  OUTLET_MILESTONES: [
    [4, 300],
    [6, 800],
    [9, 1500],
    [12, 1500],
  ] as const,
};

export function calcFinanceYear(yearIdx: number, scenario: number, price: number, year1Vol: number) {
  const sf = FINANCE_CONSTANTS.SCENARIO_SALES_FACTOR[scenario] ?? 1;
  const cf = FINANCE_CONSTANTS.SCENARIO_COST_FACTOR[scenario] ?? 1;
  const v = (yearIdx > 0 ? FINANCE_CONSTANTS.VOL[yearIdx] : year1Vol) * sf;
  const vc = 2300 * cf;
  const margin = price - vc;
  const rev = (v * price) / 1000;
  const fix = FINANCE_CONSTANTS.FIX[yearIdx];
  const mkt = FINANCE_CONSTANTS.MKT[yearIdx];
  const fm = fix + mkt;
  const op = (v * margin) / 1000 - fm;
  const be = margin > 0 ? (fm * 1000) / margin : 0;
  return { v, vc, margin, rev, fix, mkt, fm, op, be };
}

export function calcPaybackMonths(scenario: number, price: number, year1Vol: number): number | null {
  const y1 = calcFinanceYear(0, scenario, price, year1Vol);
  const y2 = calcFinanceYear(1, scenario, price, year1Vol);
  if (y1.op < 0 && y2.op > 0) {
    return 12 + (-y1.op) / (y2.op / 12);
  }
  return null;
}

export const KPI_TARGETS = [
  { key: 'k0', target: 3.6, unit: 'mln' },
  { key: 'k1', target: 12.96, unit: 'bn' },
  { key: 'k2', target: 1500, unit: 'pcs' },
  { key: 'k3', target: 150, unit: 'pcs' },
  { key: 'k4', target: 100000, unit: 'users' },
  { key: 'k5', target: 35, unit: '%' },
  { key: 'k6', target: 30, unit: '%' },
] as const;

export const CHART_OF_ACCOUNTS = [
  { code: '0100', nameKey: 'ac0', side: 0, opening: 600 },
  { code: '1000', nameKey: 'ac1', side: 0, opening: 150 },
  { code: '4010', nameKey: 'ac2', side: 0, opening: 80 },
  { code: '5110', nameKey: 'ac3', side: 0, opening: 270 },
  { code: '6010', nameKey: 'ac4', side: 1, opening: 90 },
  { code: '6710', nameKey: 'ac5', side: 1, opening: 40 },
  { code: '8300', nameKey: 'ac6', side: 1, opening: 800 },
  { code: '8700', nameKey: 'ac7', side: 1, opening: 170 },
  { code: '9010', nameKey: 'ac8', side: 1, opening: 0 },
  { code: '9430', nameKey: 'ac9', side: 0, opening: 0 },
] as const;

export const COMMON_BREACHED_PASSWORDS = new Set([
  '123456789012',
  'password1234',
  'qwerty123456',
  'admin1234567',
  'peakfactory1',
  'peakbeverage',
  '111111111111',
  '000000000000',
  'abcdefghijkl',
  'letmein12345',
  'welcome12345',
  'iloveyou1234',
  'uzbekistan12',
  'tashkent2026',
  'factoryos123',
]);

export function evaluatePasswordStrength(password: string): {
  score: number; // 0..4
  valid: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (password.length < 8) reasons.push('min_length');
  if (!/[A-Za-z]/.test(password)) reasons.push('letter');
  if (!/[0-9]/.test(password) && !/[^A-Za-z0-9]/.test(password)) reasons.push('digit_or_symbol');
  if (COMMON_BREACHED_PASSWORDS.has(password.toLowerCase())) reasons.push('breached');

  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Za-z]/.test(password) && (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password))) score++;
  if (password.length >= 10 && /[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password) && password.length >= 12) score++;
  if (COMMON_BREACHED_PASSWORDS.has(password.toLowerCase())) score = 0;

  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigitOrSymbol = /[0-9]|[^A-Za-z0-9]/.test(password);

  return {
    score,
    valid:
      password.length >= 8 &&
      hasLetter &&
      hasDigitOrSymbol &&
      !COMMON_BREACHED_PASSWORDS.has(password.toLowerCase()),
    reasons,
  };
}

const TRIVIAL_PINS = new Set([
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  '1234',
  '4321',
  '12345',
  '54321',
  '123456',
  '654321',
  '000000',
  '111111',
]);

export function validateQuickPin(pin: string): { ok: boolean; error?: string } {
  const clean = pin.trim();
  if (!/^\d{4,6}$/.test(clean)) {
    return { ok: false, error: 'Quick PIN must be 4 to 6 digits.' };
  }
  if (/^(\d)\1+$/.test(clean) || TRIVIAL_PINS.has(clean)) {
    return { ok: false, error: 'Choose a less predictable 4-6 digit PIN.' };
  }
  return { ok: true };
}

export function formatUZS(amount: number, lang: 'uz' | 'en' | 'ru' = 'uz'): string {
  const formatted = Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const suffix = lang === 'uz' ? 'soʻm' : lang === 'ru' ? 'сум' : 'UZS';
  return `${formatted} ${suffix}`;
}

export function formatNumber(val: number, decimals = 0): string {
  const fixed = decimals > 0 ? val.toFixed(decimals) : Math.round(val).toString();
  const [intPart, decPart] = fixed.split('.');
  const spaced = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return decPart ? `${spaced}.${decPart}` : spaced;
}

export function formatRelativeTime(isoDate: string | Date, lang: 'uz' | 'en' | 'ru'): string {
  const date = typeof isoDate === 'string' ? new Date(isoDate) : isoDate;
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 10) return lang === 'uz' ? 'hozirgina' : lang === 'ru' ? 'только что' : 'just now';
  if (diffSec < 60) return lang === 'uz' ? `${diffSec} soniya oldin` : lang === 'ru' ? `${diffSec} сек назад` : `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return lang === 'uz' ? `${min} daq oldin` : lang === 'ru' ? `${min} мин назад` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return lang === 'uz' ? `${hr} soat oldin` : lang === 'ru' ? `${hr} ч назад` : `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return lang === 'uz' ? `${day} kun oldin` : lang === 'ru' ? `${day} дн назад` : `${day}d ago`;
}

export function formatTashkentTime(isoDate: string | Date): string {
  const date = typeof isoDate === 'string' ? new Date(isoDate) : isoDate;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}
