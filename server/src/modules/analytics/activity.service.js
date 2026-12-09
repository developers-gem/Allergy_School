// @ts-check
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_SUBTYPES,
  ANALYTICS_MAX_DAYS,
  DEFAULT_SMALL_COUNT_THRESHOLD,
} from '@allergy-school/shared';
import mongoose from 'mongoose';
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { School } from '../schools/school.model.js';
import { activityFor } from './activity-map.js';
import { ActivityDailyAggregate, ActivityEvent } from './analytics.models.js';

/**
 * Activity analytics. Events carry no people and no text; aggregates are per school-local day; every
 * count below the school's small-count threshold is suppressed when read, so a dashboard can never
 * single out one person or one child.
 */

const DAY_MS = 86400_000;
/** Aggregation pipelines do not cast, so ids are made ObjectIds explicitly. */
const oid = (v) => (typeof v === 'string' ? new mongoose.Types.ObjectId(v) : v);

/** Calendar date (YYYY-MM-DD) in a time zone. */
export function dayIn(timeZone, at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
export function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}
export function daysBetween(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
}

// A school's time zone rarely changes; cache it briefly so emitting an event costs one insert.
const tzCache = new Map();
const TZ_TTL_MS = 5 * 60_000;
async function schoolTimeZone(schoolId) {
  const key = String(schoolId);
  const hit = tzCache.get(key);
  if (hit && hit.until > Date.now()) return hit.tz;
  const school = await School.findById(schoolId).select('timezone').lean();
  const tz = school?.timezone || 'UTC';
  tzCache.set(key, { tz, until: Date.now() + TZ_TTL_MS });
  return tz;
}
export function forgetSchoolTimeZone(schoolId) {
  tzCache.delete(String(schoolId));
}

/**
 * Record activity. Inside a transaction the events are written in the same session, so an aborted
 * action leaves no count behind.
 * @param {{ schoolId: any, pairs: [string, string][], at?: Date, session?: import('mongoose').ClientSession }} p
 */
export async function emitActivity({ schoolId, pairs, at = new Date(), session }) {
  if (!schoolId || !pairs.length) return;
  const localDay = dayIn(await schoolTimeZone(schoolId), at);
  const docs = pairs
    .filter(([category, subtype]) => ACTIVITY_SUBTYPES[category]?.includes(subtype))
    .map(([category, subtype]) => ({ schoolId, category, subtype, occurredAt: at, localDay }));
  if (!docs.length) return;
  await ActivityEvent.insertMany(docs, session ? { session } : {});
}

/** Called by recordAudit for every audited action. */
export async function activityFromAudit({ action, schoolId, metadata, session }) {
  if (action === 'school.updated') forgetSchoolTimeZone(schoolId);
  const pairs = activityFor(action, metadata);
  if (pairs.length) await emitActivity({ schoolId, pairs, session });
}

/**
 * Recompute the aggregates for the given school-local days from the events. Uses `$set`, so running it
 * again (on another instance, or later) gives the same rows: idempotent.
 */
export async function aggregateDays(schoolId, days) {
  if (!days.length) return 0;
  const rows = await ActivityEvent.aggregate([
    { $match: { schoolId: oid(schoolId), localDay: { $in: days } } },
    { $group: { _id: { day: '$localDay', category: '$category', subtype: '$subtype' }, count: { $sum: 1 } } },
  ]);
  const seen = new Set(rows.map((r) => `${r._id.day}|${r._id.category}|${r._id.subtype}`));
  const ops = rows.map((r) => ({
    updateOne: {
      filter: { schoolId, day: r._id.day, category: r._id.category, subtype: r._id.subtype },
      update: { $set: { count: r.count } },
      upsert: true,
    },
  }));
  // Rows that no longer have events (e.g. a recount after a correction) drop to zero, not stale.
  const existing = await ActivityDailyAggregate.find({ schoolId, day: { $in: days } }).lean();
  for (const e of existing) {
    if (!seen.has(`${e.day}|${e.category}|${e.subtype}`) && e.count !== 0) {
      ops.push({
        updateOne: {
          filter: { schoolId, day: e.day, category: e.category, subtype: e.subtype },
          update: { $set: { count: 0 } },
          upsert: false,
        },
      });
    }
  }
  if (ops.length) await ActivityDailyAggregate.bulkWrite(/** @type {any} */ (ops), { ordered: false });
  return ops.length;
}

/**
 * The daily job: for every school, recount the last `lookbackDays` completed school-local days
 * (yesterday and before). Safe to run on several instances and as often as needed.
 */
export async function runAnalyticsMaintenance(now = new Date(), lookbackDays = 3) {
  const schools = await School.find({ status: { $in: ['active', 'onboarding'] } })
    .select('timezone')
    .lean();
  let rows = 0;
  for (const school of schools) {
    const today = dayIn(school.timezone, now);
    const days = Array.from({ length: lookbackDays }, (_, i) => addDays(today, -(i + 1)));
    rows += await aggregateDays(school._id, days);
  }
  return { schools: schools.length, rows };
}

export function scheduleAnalyticsMaintenance() {
  const run = () =>
    runAnalyticsMaintenance()
      .then((r) => logger.info(r, 'Activity aggregation'))
      .catch((err) => logger.error({ err: { message: err.message } }, 'Activity aggregation failed'));
  const first = setTimeout(run, 70_000);
  const timer = setInterval(run, 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Resolve a named or custom range to inclusive school-local days. */
export function resolveRange(school, query, now = new Date()) {
  const today = dayIn(school.timezone, now);
  const spans = { today: 1, '7d': 7, '30d': 30, '90d': 90 };
  if (query.range !== 'custom') {
    const n = spans[query.range] ?? 30;
    return { start: addDays(today, -(n - 1)), end: today, today };
  }
  const { start, end } = query;
  if (!start || !end)
    throw errors.validation([
      { location: 'query', path: 'start', message: 'Choose a start and an end date.' },
    ]);
  if (start > end)
    throw errors.validation([
      { location: 'query', path: 'end', message: 'The end date is before the start.' },
    ]);
  if (end > today)
    throw errors.validation([{ location: 'query', path: 'end', message: 'The end date is in the future.' }]);
  if (daysBetween(start, end) > ANALYTICS_MAX_DAYS)
    throw errors.validation([
      { location: 'query', path: 'start', message: `Choose a range of up to ${ANALYTICS_MAX_DAYS} days.` },
    ]);
  return { start, end, today };
}

/**
 * Raw (unsuppressed) counts per day and category for a range: aggregates for completed days, live
 * events for today. Internal only: every caller must suppress before anything leaves the server.
 * @returns {Promise<{ day: string, category: string, subtype: string, count: number }[]>}
 */
export async function rawCounts(schoolId, start, end, today) {
  const pastEnd = end < today ? end : addDays(today, -1);
  const rows = [];
  if (start <= pastEnd) {
    const agg = await ActivityDailyAggregate.find({ schoolId, day: { $gte: start, $lte: pastEnd } }).lean();
    // Days the job has not reached yet (for example right after a deploy) are counted live.
    const covered = new Set(agg.map((a) => a.day));
    rows.push(...agg.map((a) => ({ day: a.day, category: a.category, subtype: a.subtype, count: a.count })));
    const missing = [];
    for (let d = start; d <= pastEnd; d = addDays(d, 1)) if (!covered.has(d)) missing.push(d);
    if (missing.length) rows.push(...(await liveCounts(schoolId, missing)));
  }
  if (end >= today) rows.push(...(await liveCounts(schoolId, [today])));
  return rows;
}

async function liveCounts(schoolId, days) {
  const rows = await ActivityEvent.aggregate([
    { $match: { schoolId: oid(schoolId), localDay: { $in: days } } },
    { $group: { _id: { day: '$localDay', category: '$category', subtype: '$subtype' }, count: { $sum: 1 } } },
  ]);
  return rows.map((r) => ({
    day: r._id.day,
    category: r._id.category,
    subtype: r._id.subtype,
    count: r.count,
  }));
}

export const thresholdOf = (school) => school.settings?.smallCountThreshold ?? DEFAULT_SMALL_COUNT_THRESHOLD;

/** A count as it may be shown: the number, or suppressed when 0 < count < threshold. */
export function shown(count, threshold) {
  return count > 0 && count < threshold ? { count: null, suppressed: true } : { count, suppressed: false };
}

/**
 * The dashboard summary. Totals per category and subtype, and a day-by-day (or week-by-week for long
 * ranges) series, all suppressed below the threshold. No ids, no names, no text.
 */
export async function analyticsSummary(tenant, query, now = new Date()) {
  const school = tenant.school;
  const { start, end, today } = resolveRange(school, query, now);
  const threshold = thresholdOf(school);
  const rows = await rawCounts(tenant.schoolId, start, end, today);
  const totalDays = daysBetween(start, end);
  const bucket = totalDays > 31 ? 'week' : 'day';
  const buckets = [];
  for (let d = start; d <= end; d = addDays(d, bucket === 'week' ? 7 : 1)) {
    const last = bucket === 'week' ? [addDays(d, 6), end].sort()[0] : d;
    buckets.push({ start: d, end: last });
  }
  const bucketOf = (day) => buckets.findIndex((b) => day >= b.start && day <= b.end);

  const categories = ACTIVITY_CATEGORIES.map((category) => {
    const mine = rows.filter((r) => r.category === category);
    const total = mine.reduce((n, r) => n + r.count, 0);
    const subtypes = ACTIVITY_SUBTYPES[category].map((subtype) => ({
      subtype,
      ...shown(
        mine.filter((r) => r.subtype === subtype).reduce((n, r) => n + r.count, 0),
        threshold,
      ),
    }));
    const series = buckets.map((b, i) => ({
      start: b.start,
      end: b.end,
      ...shown(
        mine.filter((r) => bucketOf(r.day) === i).reduce((n, r) => n + r.count, 0),
        threshold,
      ),
    }));
    return { category, ...shown(total, threshold), subtypes, series };
  });
  const grand = rows.reduce((n, r) => n + r.count, 0);
  return {
    range: { key: query.range, start, end, days: totalDays, timeZone: school.timezone },
    bucket,
    threshold,
    total: shown(grand, threshold),
    categories,
  };
}
