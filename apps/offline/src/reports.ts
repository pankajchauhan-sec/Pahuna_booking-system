/**
 * Tampering noticed while offline (edited licence, licence from another PC, clock set back, changed program files) is queued in reports.json
 * and sent to Cynatech with the next renewal, where it shows on the dashboard. Best effort: someone who deletes the
 * file loses the report, but not the protection itself.
 */
import type { LicenceReport, LicenceReportKind } from '@pahuna/domain';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { paths } from './home.js';

const MAX = 20, SAME_KIND_GAP_MS = 3_600_000;

export function readReports(home: string): LicenceReport[] {
  try { return existsSync(paths(home).reports) ? JSON.parse(readFileSync(paths(home).reports, 'utf8')) as LicenceReport[] : []; }
  catch { return []; }
}

/** One report per kind per hour is enough; the newest 20 are kept. */
export function addReport(home: string, kind: LicenceReportKind, now = new Date()): void {
  const list = readReports(home);
  if (list.some(r => r.kind === kind && now.getTime() - Date.parse(r.at) < SAME_KIND_GAP_MS)) return;
  try { writeFileSync(paths(home).reports, JSON.stringify([...list, { kind, at: now.toISOString() }].slice(-MAX))); }
  catch { /* never stop the app over a report */ }
}

export const clearReports = (home: string) => writeFileSync(paths(home).reports, '[]');
