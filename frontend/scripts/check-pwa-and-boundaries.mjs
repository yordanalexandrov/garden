import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

const readJson = (relativePath) => JSON.parse(readFileSync(join(root, relativePath), 'utf8'));

const fail = (message) => {
  throw new Error(message);
};

const forbiddenFrontendSecretNames = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_JWT_SECRET',
  'DATABASE_URL',
  'POSTGRES_PASSWORD',
  'VAPID_PRIVATE_KEY',
  'AI_API_KEY',
  'AI_MODEL',
  'OPEN_METEO_BASE_URL',
  'OPEN_METEO_API_KEY',
  'WEATHER_API_KEY',
  'WEATHER_PROVIDER_SECRET',
  'SUPABASE_STORAGE_URL',
  'SUPABASE_STORAGE_BUCKET_PROBLEM_PHOTOS',
  'SUPABASE_STUDIO_USERNAME',
  'SUPABASE_STUDIO_PASSWORD',
];

const supabaseTableCallPattern = /(?<!\bArray)\.from\s*(?:<[^>\n]+>)?\s*\(/;
const supabaseStoragePatterns = [/\bsupabase\s*\.\s*storage\b/i, /\.storage\s*\.\s*from\s*\(/i];
const supabaseSdkImportPattern = /from\s+['"]@supabase\/(?:supabase-js|auth-js|postgrest-js|storage-js)['"]/;
const rawHttpClientPatterns = [
  /import\s*\{[^}]*\bHttpClient\b[^}]*\}\s*from\s+['"]@angular\/common\/http['"]/,
  /import\s+\*\s+as\s+\w+\s+from\s+['"]@angular\/common\/http['"]/,
  /import\s*\(\s*['"]@angular\/common\/http['"]\s*\)/,
  /\bHttpClient\b/,
];
const trustedScopeFieldPattern = /\baccountId\b|\baccount_id\b/;
const featureApiDeletePattern = /\bthis\.api\.delete\s*(?:<[^>\n]+>)?\s*\(/;
const frontendInventoryAllocationPatterns = [
  /\bFEFO\b/i,
  /\binventory\s*allocation\b/i,
  /\ballocate[A-Za-z]*Lots\b/,
  /\bquantityRemaining\s*[+\-*/]?=/,
  /\bquantityRemaining\s*:\s*[^,\n]+[+\-*/]\s*[^,\n]+/,
];
const frontendBusinessTruthPatterns = [
  /\bresolvedTargets\b/,
  /\binventoryEffects\s*:/,
  /\bquarantinePeriods\s*:/,
  /\bsuggestedTasks\s*:/,
  /\breminders\s*:/,
];
const phase20ReminderSideEffectPatterns = [
  /\bset(?:Timeout|Interval)\s*\(/,
  /\breminderType\s*:/,
  /\bscheduledFor\s*:/,
];
const phase20CalendarMutationPatterns = [
  /\.post\s*(?:<[^>\n]+>)?\s*\(\s*['"]\/calendar/,
  /\.patch\s*(?:<[^>\n]+>)?\s*\(\s*['"]\/calendar/,
  /\.delete\s*(?:<[^>\n]+>)?\s*\(\s*['"]\/calendar/,
  /\.post\s*(?:<[^>\n]+>)?\s*\(\s*['"].*quarantine/,
  /\.patch\s*(?:<[^>\n]+>)?\s*\(\s*['"].*quarantine/,
];
const frontendWeatherProviderPatterns = [
  /open-meteo/i,
  /api\.open-meteo/i,
  /weather\s*provider/i,
];
const frontendWeatherConsequencePatterns = [
  /treatment\s+failed/i,
  /failed\s+treatment/i,
  /auto(?:matically)?[\w\s-]*(?:fail|cancel|planned\s+task)/i,
  /rain\s+consequence/i,
];

const aiProviderSdkImportPattern = /from\s+['"](?:@anthropic-ai\/sdk|openai|@google\/generative-ai|anthropic)['"]/;
const aiProviderUrlPattern = /https?:\/\/(?:api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|api\.mistral\.ai|api\.cohere\.ai)/i;
const aiFeatureMutationPatterns = [
  /\bplantingsApi\b/,
  /\byearlyBedPlantingsApi\b/,
  /\.post\s*(?:<[^>\n]+>)?\s*\(\s*['"].*plantings/,
  /\.patch\s*(?:<[^>\n]+>)?\s*\(\s*['"].*plantings/,
  /\.post\s*(?:<[^>\n]+>)?\s*\(\s*['"].*tasks/,
  /\.patch\s*(?:<[^>\n]+>)?\s*\(\s*['"].*tasks/,
  /\.post\s*(?:<[^>\n]+>)?\s*\(\s*['"].*activities/,
  /\.post\s*(?:<[^>\n]+>)?\s*\(\s*['"].*problems(?!\/.*\/photos).*[^/photos]/,
];

const deferredPhase7FeatureDirectories = [
  'mcp',
  'push',
  'storage',
];

const notificationsFeaturePrefix = 'src/app/features/settings/notifications/';
const frontendPushTablePattern = /\bpush_subscriptions\b/;
const frontendReminderSchedulerPatterns = [
  /\bset(?:Timeout|Interval)\s*\(/,
  /\breminderType\s*:/,
  /\bscheduledFor\s*:/,
];
const startupBootstrapFiles = new Set([
  'src/main.ts',
  'src/app/app.config.ts',
  'src/app/app.ts',
  'src/app/core/layout/app-shell.ts',
]);
const autoPermissionRequestPattern = /requestPermission\s*\(/;

const isAuthInfrastructureFile = (relativePath) => relativePath.startsWith('src/app/core/auth/');
const isHttpInfrastructureFile = (relativePath) =>
  relativePath.startsWith('src/app/core/api/') ||
  relativePath.startsWith('src/app/core/interceptors/') ||
  relativePath === 'src/app/app.config.ts';
const isFrontendSourceFile = (relativePath) => relativePath.startsWith('src/');
const isFeatureSourceFile = (relativePath) => relativePath.startsWith('src/app/features/');
const isFeatureApiServiceFile = (relativePath) =>
  isFeatureSourceFile(relativePath) && relativePath.endsWith('-api.service.ts');

const findFrontendBoundaryViolations = (relativePath, content) => {
  const violations = [];
  const foundSecret = forbiddenFrontendSecretNames.find((name) => content.includes(name));

  if (foundSecret) {
    violations.push(
      `Frontend code/config must not reference backend-only secret ${foundSecret} in ${relativePath}.`,
    );
  }

  if (supabaseTableCallPattern.test(content)) {
    violations.push(
      `Frontend code must not call Supabase application tables with .from(...) in ${relativePath}.`,
    );
  }

  if (supabaseStoragePatterns.some((pattern) => pattern.test(content))) {
    violations.push(
      `Frontend code must not call Supabase Storage directly for business flows in ${relativePath}.`,
    );
  }

  if (
    isFrontendSourceFile(relativePath) &&
    !isAuthInfrastructureFile(relativePath) &&
    (supabaseSdkImportPattern.test(content) || /\bcreateClient\s*\(/.test(content))
  ) {
    violations.push(
      `@supabase/supabase-js imports and client creation are limited to core/auth in ${relativePath}.`,
    );
  }

  if (
    isFrontendSourceFile(relativePath) &&
    !isHttpInfrastructureFile(relativePath) &&
    rawHttpClientPatterns.some((pattern) => pattern.test(content))
  ) {
    violations.push(
      `Raw HttpClient usage is limited to core API/interceptor infrastructure in ${relativePath}.`,
    );
  }

  if (isFeatureSourceFile(relativePath) && trustedScopeFieldPattern.test(content)) {
    violations.push(
      `Frontend feature code must not accept or send trusted account scope fields in ${relativePath}.`,
    );
  }

  if (isFeatureApiServiceFile(relativePath) && featureApiDeletePattern.test(content)) {
    violations.push(
      `Feature API services must archive historical records through POST /archive, not DELETE, in ${relativePath}.`,
    );
  }

  if (
    (relativePath.startsWith('src/app/features/products/') ||
      relativePath.startsWith('src/app/features/inventory/') ||
      relativePath.startsWith('src/app/features/activities/')) &&
    frontendInventoryAllocationPatterns.some((pattern) => pattern.test(content))
  ) {
    violations.push(
      `Frontend code must not implement inventory allocation or direct stock mutation logic in ${relativePath}.`,
    );
  }

  if (
    relativePath.startsWith('src/app/features/activities/') &&
    frontendBusinessTruthPatterns.some((pattern) => pattern.test(content)) &&
    !relativePath.endsWith('activities.models.ts') &&
    !relativePath.endsWith('.spec.ts')
  ) {
    violations.push(
      `Activity frontend code must not submit resolved targets or generated side effects in ${relativePath}.`,
    );
  }

  if (
    relativePath.startsWith('src/app/features/tasks/') &&
    phase20ReminderSideEffectPatterns.some((pattern) => pattern.test(content)) &&
    !relativePath.endsWith('tasks.models.ts') &&
    !relativePath.endsWith('.spec.ts')
  ) {
    violations.push(
      'Task frontend code must not schedule reminders or create reminder payload fields in ' + relativePath + '.',
    );
  }

  if (
    relativePath.startsWith('src/app/features/calendar/') &&
    phase20CalendarMutationPatterns.some((pattern) => pattern.test(content)) &&
    !relativePath.endsWith('.spec.ts')
  ) {
    violations.push(
      'Calendar frontend code must remain read-only and must not mutate calendar or quarantine state in ' + relativePath + '.',
    );
  }


  if (
    relativePath.startsWith('src/app/features/weather/') &&
    frontendWeatherProviderPatterns.some((pattern) => pattern.test(content))
  ) {
    violations.push(
      'Frontend weather code must consume backend APIs only and must not reference weather providers in ' + relativePath + '.',
    );
  }

  if (
    (relativePath.startsWith('src/app/features/weather/') ||
      relativePath.startsWith('src/app/features/calendar/') ||
      relativePath.startsWith('src/app/features/tasks/') ||
      relativePath.startsWith('src/app/features/activities/')) &&
    frontendWeatherConsequencePatterns.some((pattern) => pattern.test(content)) &&
    !relativePath.endsWith('.spec.ts')
  ) {
    violations.push(
      'Frontend weather UI must not automate rain consequences, task cancellation, planned task creation, or treatment failure in ' + relativePath + '.',
    );
  }

  if (
    isFrontendSourceFile(relativePath) &&
    aiProviderSdkImportPattern.test(content)
  ) {
    violations.push(
      `Frontend code must not import AI provider SDKs directly in ${relativePath}. AI provider access is backend-only through AiPort.`,
    );
  }

  if (
    isFrontendSourceFile(relativePath) &&
    aiProviderUrlPattern.test(content)
  ) {
    violations.push(
      `Frontend code must not reference AI provider URLs directly in ${relativePath}. AI provider access is backend-only.`,
    );
  }

  if (
    relativePath.startsWith('src/app/features/ai/') &&
    aiFeatureMutationPatterns.some((pattern) => pattern.test(content)) &&
    !relativePath.endsWith('.spec.ts')
  ) {
    violations.push(
      'AI feature code must not call planting, task, activity, or problem mutation APIs directly in ' + relativePath + '.',
    );
  }

  if (isFrontendSourceFile(relativePath) && frontendPushTablePattern.test(content)) {
    violations.push(
      `Frontend must not reference the push_subscriptions table directly in ${relativePath}; use the /push/subscriptions API.`,
    );
  }

  if (
    relativePath.startsWith(notificationsFeaturePrefix) &&
    !relativePath.endsWith('.spec.ts') &&
    frontendReminderSchedulerPatterns.some((pattern) => pattern.test(content))
  ) {
    violations.push(
      `Notification frontend code must not schedule reminders or run reminder timers in ${relativePath}. Reminder delivery is backend-owned.`,
    );
  }

  if (startupBootstrapFiles.has(relativePath) && autoPermissionRequestPattern.test(content)) {
    violations.push(
      `App startup must not request notification permission automatically in ${relativePath}.`,
    );
  }

  return violations;
};

const assertBoundarySelfTestRejects = (
  label,
  content,
  expectedMessagePart,
  relativePath = 'src/app/features/example.ts',
) => {
  const violations = findFrontendBoundaryViolations(relativePath, content);

  if (!violations.some((violation) => violation.includes(expectedMessagePart))) {
    fail(`Boundary self-test failed to reject ${label}.`);
  }
};

assertBoundarySelfTestRejects(
  'direct Supabase table calls',
  'const rows = supabase.from(tableName).select("*");',
  '.from(...)',
);
assertBoundarySelfTestRejects(
  'typed direct Supabase table calls',
  "const rows = supabase.from<Row>('plants').select('*');",
  '.from(...)',
);
assertBoundarySelfTestRejects(
  'direct Supabase Storage calls',
  "const upload = supabase.storage.from('problem-photos').upload('photo.jpg', file);",
  'Supabase Storage',
);
assertBoundarySelfTestRejects(
  'backend-only frontend secret names',
  "const secret = 'SUPABASE_STUDIO_PASSWORD';",
  'backend-only secret',
);
assertBoundarySelfTestRejects(
  'Supabase SDK imports outside auth infrastructure',
  "import { SupabaseAuthClient } from '@supabase/auth-js';",
  'limited to core/auth',
);
assertBoundarySelfTestRejects(
  'raw HttpClient usage outside API infrastructure',
  "import { HttpClient } from '@angular/common/http';",
  'Raw HttpClient usage',
);
assertBoundarySelfTestRejects(
  'namespace HttpClient imports outside API infrastructure',
  "import * as ngHttp from '@angular/common/http';",
  'Raw HttpClient usage',
);
assertBoundarySelfTestRejects(
  'dynamic common HTTP imports outside API infrastructure',
  "const http = await import('@angular/common/http');",
  'Raw HttpClient usage',
);
assertBoundarySelfTestRejects(
  'HttpClient identifier usage outside API infrastructure',
  'const http = inject(HttpClient);',
  'Raw HttpClient usage',
);
assertBoundarySelfTestRejects(
  'trusted account scope fields in feature code',
  'export interface Request { accountId: string; }',
  'trusted account scope',
);
assertBoundarySelfTestRejects(
  'trusted snake_case account scope fields in feature code',
  'const body = { account_id: selectedAccount };',
  'trusted account scope',
);
assertBoundarySelfTestRejects(
  'hard delete calls in feature API services',
  "return this.api.delete(`/plants/${id}`);",
  'not DELETE',
  'src/app/features/plants/plants-api.service.ts',
);
assertBoundarySelfTestRejects(
  'frontend inventory allocation logic',
  'const lots = allocateLots(productLots, requestedQuantity);',
  'inventory allocation',
  'src/app/features/inventory/example.ts',
);
assertBoundarySelfTestRejects(
  'frontend activity generated side effects',
  'const request = { resolvedTargets: [], inventoryEffects: [], quarantinePeriods: [], suggestedTasks: [] };',
  'generated side effects',
  'src/app/features/activities/example.ts',
);
assertBoundarySelfTestRejects(
  'frontend task reminder payload fields',
  'const request = { reminderType: selectedType, scheduledFor: selectedDate };',
  'schedule reminders',
  'src/app/features/tasks/example.ts',
);
assertBoundarySelfTestRejects(
  'frontend calendar mutation calls',
  "return this.api.patch('/calendar/item-1', body);",
  'read-only',
  'src/app/features/calendar/example.ts',
);
assertBoundarySelfTestRejects(
  'frontend weather provider URLs',
  "const url = 'https://api.open-meteo.com/v1/forecast';",
  'weather providers',
  'src/app/features/weather/example.ts',
);
assertBoundarySelfTestRejects(
  'frontend weather consequence automation',
  "const message = 'treatment failed';",
  'must not automate rain consequences',
  'src/app/features/weather/example.ts',
);
assertBoundarySelfTestRejects(
  'AI provider SDK imports in frontend code',
  "import Anthropic from '@anthropic-ai/sdk';",
  'AI provider SDKs directly',
);
assertBoundarySelfTestRejects(
  'OpenAI SDK imports in frontend code',
  "import OpenAI from 'openai';",
  'AI provider SDKs directly',
);
assertBoundarySelfTestRejects(
  'AI provider URL references in frontend code',
  "const url = 'https://api.anthropic.com/v1/messages';",
  'AI provider URLs directly',
);
assertBoundarySelfTestRejects(
  'AI feature code calling planting mutation APIs',
  "return this.api.post('/plantings', body);",
  'must not call planting',
  'src/app/features/ai/pages/example-page.ts',
);
assertBoundarySelfTestRejects(
  'direct push_subscriptions table access in frontend code',
  "const table = 'push_subscriptions';",
  'push_subscriptions table directly',
  'src/app/features/settings/notifications/data-access/example.ts',
);
assertBoundarySelfTestRejects(
  'reminder timers in notification frontend code',
  'setInterval(() => sendReminder(), 1000);',
  'must not schedule reminders or run reminder timers',
  'src/app/features/settings/notifications/pages/example.ts',
);
assertBoundarySelfTestRejects(
  'automatic notification permission request at startup',
  'Notification.requestPermission();',
  'must not request notification permission automatically',
  'src/app/app.config.ts',
);

const angular = readJson('angular.json');
const productionBuild = angular.projects?.frontend?.architect?.build?.configurations?.production;

if (productionBuild?.serviceWorker !== 'ngsw-config.json') {
  fail('Production build must generate the Angular service worker from ngsw-config.json.');
}

const manifest = readJson('public/manifest.webmanifest');

if (manifest.name !== 'Gardening Helper' || manifest.short_name !== 'Garden') {
  fail('Manifest must identify the Gardening Helper app.');
}

if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
  fail('Manifest must include app icons.');
}

const ngsw = readJson('ngsw-config.json');

if (!Array.isArray(ngsw.assetGroups) || ngsw.assetGroups.length === 0) {
  fail('Service worker config must define static asset groups.');
}

if ('dataGroups' in ngsw) {
  fail('Service worker config must not cache API/data groups in this phase.');
}

const mutationTerms = [
  /\/api\//i,
  /\bPOST\b/i,
  /\bPUT\b/i,
  /\bPATCH\b/i,
  /\bDELETE\b/i,
  /write[-_ ]?queue/i,
  /sync[-_ ]?queue/i,
];

for (const group of ngsw.assetGroups) {
  const resources = group.resources ?? {};
  const values = Object.values(resources).flatMap((entry) => (Array.isArray(entry) ? entry : []));

  for (const value of values) {
    if (mutationTerms.some((term) => term.test(value))) {
      fail(
        `Service worker static resources must not include API mutation/offline write patterns: ${value}`,
      );
    }
  }
}

for (const directory of deferredPhase7FeatureDirectories) {
  const featureDirectory = join(root, 'src/app/features', directory);

  if (existsSync(featureDirectory) && statSync(featureDirectory).isDirectory()) {
    fail(
      `Frontend must not implement deferred feature domain "${directory}" yet; keep it as a placeholder route.`,
    );
  }
}

const forbiddenRuntimeExternalAssets = ['fonts.googleapis.com', 'fonts.gstatic.com'];

const scanTargets = [
  'src',
  'angular.json',
  'ngsw-config.json',
  'public/manifest.webmanifest',
  'package.json',
];
const textExtensions = new Set(['.html', '.json', '.scss', '.ts', '.webmanifest']);

const collectTextFiles = (target) => {
  const absolute = join(root, target);

  if (!existsSync(absolute)) {
    return [];
  }

  const stat = statSync(absolute);

  if (stat.isFile()) {
    return textExtensions.has(extname(absolute)) ? [absolute] : [];
  }

  return readdirSync(absolute).flatMap((entry) => collectTextFiles(join(target, entry)));
};

for (const file of scanTargets.flatMap(collectTextFiles)) {
  const relativePath = relative(root, file).replaceAll('\\', '/');
  const content = readFileSync(file, 'utf8');
  const foundExternalAsset = forbiddenRuntimeExternalAssets.find((host) => content.includes(host));
  const boundaryViolations = findFrontendBoundaryViolations(relativePath, content);

  if (boundaryViolations.length > 0) {
    fail(boundaryViolations.join('\n'));
  }

  if (foundExternalAsset) {
    fail(
      `PWA app shell assets must be same-origin in this phase; found ${foundExternalAsset} in ${file}.`,
    );
  }
}

console.log('PWA and frontend boundary checks passed.');
