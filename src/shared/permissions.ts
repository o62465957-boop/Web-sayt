export type ModuleKey =
  | 'home'
  | 'finance'
  | 'growth'
  | 'factory'
  | 'quality'
  | 'books'
  | 'hr'
  | 'letters'
  | 'tasks'
  | 'ideas'
  | 'export'
  | 'admin';

export const ALL_MODULES: ModuleKey[] = [
  'home',
  'finance',
  'growth',
  'factory',
  'quality',
  'books',
  'hr',
  'letters',
  'tasks',
  'ideas',
  'export',
  'admin',
];

export type Permission =
  | 'home:view'
  | 'finance:view'
  | 'finance:edit'
  | 'growth:view'
  | 'growth:edit'
  | 'factory:view'
  | 'factory:edit'
  | 'quality:view'
  | 'quality:inspect'
  | 'quality:release'
  | 'books:view'
  | 'books:post'
  | 'books:payroll'
  | 'hr:view'
  | 'hr:salaries_view'
  | 'hr:edit'
  | 'letters:view'
  | 'letters:send'
  | 'letters:word_io'
  | 'tasks:view'
  | 'tasks:create'
  | 'tasks:approve'
  | 'tasks:work'
  | 'ideas:view'
  | 'ideas:create'
  | 'ideas:decide'
  | 'export:view'
  | 'export:run'
  | 'export:import'
  | 'users:manage'
  | 'roles:manage'
  | 'audit:view'
  | 'files:upload';

export const ALL_PERMISSIONS: Permission[] = [
  'home:view',
  'finance:view',
  'finance:edit',
  'growth:view',
  'growth:edit',
  'factory:view',
  'factory:edit',
  'quality:view',
  'quality:inspect',
  'quality:release',
  'books:view',
  'books:post',
  'books:payroll',
  'hr:view',
  'hr:salaries_view',
  'hr:edit',
  'letters:view',
  'letters:send',
  'letters:word_io',
  'tasks:view',
  'tasks:create',
  'tasks:approve',
  'tasks:work',
  'ideas:view',
  'ideas:create',
  'ideas:decide',
  'export:view',
  'export:run',
  'export:import',
  'users:manage',
  'roles:manage',
  'audit:view',
  'files:upload',
];

export interface RoleDefinition {
  key: string;
  nameUz: string;
  nameEn: string;
  nameRu: string;
  isSystem: boolean;
  modules: ModuleKey[];
  permissions: Permission[];
}

export const DEFAULT_ROLES: RoleDefinition[] = [
  {
    key: 'ceo',
    nameUz: 'Direktor (CEO)',
    nameEn: 'CEO / Director',
    nameRu: 'Директор (CEO)',
    isSystem: true,
    modules: ALL_MODULES,
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'acc',
    nameUz: 'Buxgalter',
    nameEn: 'Accountant',
    nameRu: 'Бухгалтер',
    isSystem: true,
    modules: ['home', 'finance', 'books', 'letters', 'tasks'],
    permissions: [
      'home:view',
      'finance:view',
      'books:view',
      'books:post',
      'books:payroll',
      'letters:view',
      'letters:send',
      'tasks:view',
      'tasks:work',
      'files:upload',
    ],
  },
  {
    key: 'ops',
    nameUz: 'Operatsion menejer',
    nameEn: 'Operations Manager',
    nameRu: 'Операционный менеджер',
    isSystem: true,
    modules: ['home', 'growth', 'factory', 'quality', 'letters', 'tasks', 'ideas'],
    permissions: [
      'home:view',
      'growth:view',
      'growth:edit',
      'factory:view',
      'factory:edit',
      'quality:view',
      'letters:view',
      'letters:send',
      'tasks:view',
      'tasks:create',
      'tasks:approve',
      'tasks:work',
      'ideas:view',
      'ideas:create',
      'files:upload',
    ],
  },
  {
    key: 'hr',
    nameUz: 'Kadrlar (HR)',
    nameEn: 'HR Manager',
    nameRu: 'HR-менеджер',
    isSystem: true,
    modules: ['home', 'hr', 'letters', 'tasks'],
    permissions: [
      'home:view',
      'hr:view',
      'hr:salaries_view',
      'hr:edit',
      'letters:view',
      'letters:send',
      'tasks:view',
      'tasks:create',
      'tasks:approve',
      'tasks:work',
      'files:upload',
    ],
  },
  {
    key: 'qc',
    nameUz: 'Sifat nazorati (QC)',
    nameEn: 'Quality Control',
    nameRu: 'Контроль качества (QC)',
    isSystem: true,
    modules: ['home', 'quality', 'factory', 'tasks'],
    permissions: [
      'home:view',
      'quality:view',
      'quality:inspect',
      'quality:release',
      'factory:view',
      'tasks:view',
      'tasks:work',
      'files:upload',
    ],
  },
  {
    key: 'stat',
    nameUz: 'Statistika boʻlimi',
    nameEn: 'Statistician',
    nameRu: 'Статистик',
    isSystem: true,
    modules: ['home', 'finance', 'growth', 'export', 'letters'],
    permissions: [
      'home:view',
      'finance:view',
      'finance:edit',
      'growth:view',
      'growth:edit',
      'export:view',
      'export:run',
      'export:import',
      'letters:view',
      'letters:send',
      'files:upload',
    ],
  },
  {
    key: 'emp',
    nameUz: 'Zavod xodimi',
    nameEn: 'Factory Employee',
    nameRu: 'Сотрудник завода',
    isSystem: true,
    modules: ['factory', 'tasks', 'ideas'],
    permissions: ['factory:view', 'tasks:view', 'tasks:work', 'ideas:view', 'ideas:create', 'files:upload'],
  },
];

export const SENSITIVE_PERMISSIONS: Permission[] = [
  'quality:release',
  'books:post',
  'books:payroll',
  'users:manage',
  'roles:manage',
  'export:import',
];

export function hasPermission(userPermissions: string[], required: Permission): boolean {
  return userPermissions.includes(required);
}

export function canAccessModule(userModules: string[], mod: ModuleKey): boolean {
  return userModules.includes(mod);
}

export const DEPARTMENTS = ['management', 'accounting', 'operations', 'hr', 'quality', 'statistics', 'factory'] as const;
export type Department = (typeof DEPARTMENTS)[number];
