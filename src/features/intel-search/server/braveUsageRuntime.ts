import fs from 'node:fs';
import path from 'node:path';
import { godsEyeDataPath } from '../../../server/dataDirectory';

export function createBraveUsageRuntime(getEnv: (...names: string[]) => string) {
  // BEGIN PRESERVED BRAVE USAGE STATE
const BRAVE_USAGE_PATH = godsEyeDataPath("brave-search-usage.json");
const BRAVE_INVESTIGATION_LEDGER_TTL_MS = 24 * 60 * 60_000;

type BraveInvestigationUsage = {
  budget: number;
  used: number;
  touchedAt: number;
};

const braveInvestigationUsage = new Map<string, BraveInvestigationUsage>();

type BraveMonthlyUsage = {
  month: string;
  requests: number;
};

function currentUsageMonth() {
  return new Date().toISOString().slice(0, 7);
}

function braveMonthlyLimit() {
  const configured = Number(getEnv("BRAVE_MONTHLY_REQUEST_LIMIT"));
  return Number.isFinite(configured) && configured > 0
    ? Math.max(1, Math.min(Math.floor(configured), 100_000))
    : 900;
}

function readBraveUsage(): BraveMonthlyUsage {
  const month = currentUsageMonth();
  try {
    if (!fs.existsSync(BRAVE_USAGE_PATH)) return { month, requests: 0 };
    const parsed = JSON.parse(fs.readFileSync(BRAVE_USAGE_PATH, "utf8")) as Partial<BraveMonthlyUsage>;
    if (parsed.month !== month) return { month, requests: 0 };
    return {
      month,
      requests: Math.max(0, Math.floor(Number(parsed.requests) || 0)),
    };
  } catch {
    return { month, requests: 0 };
  }
}

function braveUsageStatus() {
  const usage = readBraveUsage();
  const limit = braveMonthlyLimit();
  return {
    ...usage,
    limit,
    remaining: Math.max(0, limit - usage.requests),
    exhausted: usage.requests >= limit,
    policy: "secondary-gap-filler",
  };
}

function reserveBraveRequest(bypassMonthlyLimit = false) {
  const status = braveUsageStatus();
  if (status.exhausted && !bypassMonthlyLimit) {
    throw new Error(`Brave monthly request cap reached (${status.requests}/${status.limit})`);
  }
  const next = { month: status.month, requests: status.requests + 1 };
  fs.mkdirSync(path.dirname(BRAVE_USAGE_PATH), { recursive: true });
  fs.writeFileSync(BRAVE_USAGE_PATH, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return { ...status, requests: next.requests, remaining: Math.max(0, status.limit - next.requests) };
}

function normalizeInvestigationId(value: unknown) {
  const normalized = String(value || "").trim().replace(/[^a-zA-Z0-9._:-]+/g, "-").slice(0, 160);
  return normalized || "anonymous";
}

function getBraveInvestigationUsage(
  investigationId: string,
  budget: number,
  usageFloor = 0,
) {
  const now = Date.now();
  for (const [id, usage] of braveInvestigationUsage) {
    if (usage.touchedAt + BRAVE_INVESTIGATION_LEDGER_TTL_MS <= now) {
      braveInvestigationUsage.delete(id);
    }
  }

  const normalizedBudget = Math.max(0, Math.min(100, Math.floor(Number(budget) || 0)));
  const normalizedFloor = Math.max(0, Math.floor(Number(usageFloor) || 0));
  const current = braveInvestigationUsage.get(investigationId);
  const next: BraveInvestigationUsage = {
    budget: Math.max(normalizedBudget, current?.budget || 0),
    used: Math.max(normalizedFloor, current?.used || 0),
    touchedAt: now,
  };
  braveInvestigationUsage.set(investigationId, next);
  return next;
}

function reserveBraveInvestigationRequest(params: {
  investigationId: string;
  budget: number;
  usageFloor: number;
  bypassMonthlyLimit: boolean;
}) {
  const usage = getBraveInvestigationUsage(
    params.investigationId,
    params.budget,
    params.usageFloor,
  );
  if (usage.used >= usage.budget) {
    throw new Error(`Brave investigation budget reached (${usage.used}/${usage.budget})`);
  }

  const monthly = reserveBraveRequest(params.bypassMonthlyLimit);
  usage.used += 1;
  usage.touchedAt = Date.now();
  return {
    monthly,
    investigation: {
      budget: usage.budget,
      used: usage.used,
      remaining: Math.max(0, usage.budget - usage.used),
    },
  };
}

  // END PRESERVED BRAVE USAGE STATE
  return { braveUsageStatus, reserveBraveRequest, normalizeInvestigationId, getBraveInvestigationUsage, reserveBraveInvestigationRequest };
}
