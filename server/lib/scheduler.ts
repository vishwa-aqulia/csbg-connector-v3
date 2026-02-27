import { CronExpressionParser } from "cron-parser";

export function computeNextRun(cron: string, timezone: string, from: Date = new Date()): Date | null {
  try {
    const expr = CronExpressionParser.parse(cron, {
      currentDate: from,
      tz: timezone,
    } as any);
    return expr.next().toDate();
  } catch {
    return null;
  }
}

export function isDue(nextRunAtIso?: string): boolean {
  if (!nextRunAtIso) return false;
  const next = new Date(nextRunAtIso).getTime();
  return Date.now() >= next;
}
