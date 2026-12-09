// @ts-check
import { ACTIVITY_CATEGORY_LABELS } from '@allergy-school/shared';
import { errors } from '../../utils/api-error.js';
import { recordAudit } from '../audit/audit.service.js';
import { runAi } from '../ai/ai.service.js';
import { aiRunView } from '../ai/ai-run.schema.js';
import * as insightPrompt from '../ai/prompts/activity-insight.js';
import { User } from '../users/user.model.js';
import { insightEvidence } from './domain/activity-insights.js';
import { daysBetween, rawCounts, resolveRange, shown, thresholdOf } from './activity.service.js';
import { ActivityInsight } from './analytics.models.js';

/**
 * AI insights over anonymous aggregates. The AI sees only category counts for the range (each count
 * below the small-count threshold suppressed); it never sees a person, a child or any text. The insight
 * is stored as an unreviewed draft. It changes nothing: a person may mark it reviewed or turn a
 * suggestion into a task.
 */

/** Equal-block evidence per category, with every value suppressed independently. */
export function suppressedEvidence(rows, start, end, threshold) {
  const perDay = new Map();
  for (const r of rows) {
    const key = `${r.day}|${r.category}`;
    perDay.set(key, (perDay.get(key) ?? 0) + r.count);
  }
  const dayRows = [...perDay].map(([key, total]) => {
    const [day, category] = key.split('|');
    return { day, category, total };
  });
  return insightEvidence(dayRows, start, end).map((e) => {
    const total = shown(e.total, threshold);
    const first = shown(e.firstBlock, threshold);
    const last = shown(e.lastBlock, threshold);
    return {
      category: e.category,
      label: ACTIVITY_CATEGORY_LABELS[e.category] ?? e.category,
      suppressed: total.suppressed,
      total: total.count,
      comparisonDays: e.comparisonDays,
      // A block is hidden when it is small, or when the total is (so nothing can be worked out).
      firstBlock: total.suppressed || first.suppressed ? null : first.count,
      lastBlock: total.suppressed || last.suppressed ? null : last.count,
    };
  });
}

const id = (v) => (v ? String(v) : null);

async function insightView(i) {
  const people = await User.find({ _id: { $in: [i.createdBy, i.reviewedBy].filter(Boolean) } })
    .select('name')
    .lean();
  const nameOf = (uid) => {
    const u = people.find((p) => String(p._id) === String(uid));
    return u ? [u.name?.first, u.name?.last].filter(Boolean).join(' ') : null;
  };
  return {
    id: String(i._id),
    range: { start: i.rangeStart, end: i.rangeEnd, days: daysBetween(i.rangeStart, i.rangeEnd) },
    threshold: i.threshold,
    evidence: i.evidence.map((e) => ({
      category: e.category,
      label: ACTIVITY_CATEGORY_LABELS[e.category] ?? e.category,
      suppressed: e.suppressed,
      total: e.total,
      comparisonDays: e.comparisonDays,
      firstBlock: e.firstBlock,
      lastBlock: e.lastBlock,
    })),
    trends: i.trends,
    improvements: i.improvements,
    limitations: i.limitations,
    aiRun: aiRunView(i.aiRun),
    reviewed: Boolean(i.reviewedAt),
    reviewedAt: i.reviewedAt,
    reviewedBy: nameOf(i.reviewedBy),
    convertedTaskIds: (i.convertedTaskIds ?? []).map(String),
    createdBy: { id: id(i.createdBy), name: nameOf(i.createdBy) },
    createdAt: i.createdAt,
  };
}

/**
 * Generate an insight for a range. With AI off or a rejected output nothing is stored: the caller
 * gets the reason and the dashboard numbers stay available.
 */
export async function generateInsight({ tenant, userId, body, req }) {
  const { start, end, today } = resolveRange(tenant.school, { range: 'custom', ...body });
  const days = daysBetween(start, end);
  if (days > 90)
    throw errors.validation([
      { location: 'body', path: 'start', message: 'Choose a range of up to 90 days.' },
    ]);
  const threshold = thresholdOf(tenant.school);
  const rows = await rawCounts(tenant.schoolId, start, end, today);
  const evidence = suppressedEvidence(rows, start, end, threshold);
  const result = await runAi({
    prompt: insightPrompt,
    school: tenant.school,
    actorId: userId,
    ctx: { evidence, days, threshold },
    meta: { evidence, days },
    subject: { type: 'ActivityInsight', id: null },
  });
  const audit = (entity) =>
    recordAudit({
      action: 'insight.generate',
      schoolId: tenant.schoolId,
      actorId: userId,
      entity,
      metadata: { days, aiStatus: result.status, errorCode: result.aiRun.errorCode },
      req,
    });
  if (result.status !== 'succeeded') {
    await audit(undefined);
    return { aiStatus: result.status, aiErrorCode: result.aiRun.errorCode, insight: null, evidence };
  }
  const i = await ActivityInsight.create({
    schoolId: tenant.schoolId,
    rangeStart: start,
    rangeEnd: end,
    threshold,
    evidence,
    trends: result.output.trends,
    improvements: result.output.improvements,
    limitations: result.output.limitations,
    aiRun: result.aiRun,
    createdBy: userId,
    updatedBy: userId,
  });
  await audit({ type: 'ActivityInsight', id: i._id });
  return { aiStatus: result.status, aiErrorCode: null, insight: await insightView(i.toObject()), evidence };
}

export async function listInsights(tenant, q) {
  const filter = { schoolId: tenant.schoolId };
  const [items, total] = await Promise.all([
    ActivityInsight.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    ActivityInsight.countDocuments(filter),
  ]);
  return { items: await Promise.all(items.map(insightView)), total };
}

export async function getInsight(tenant, insightId) {
  const i = await ActivityInsight.findOne({ schoolId: tenant.schoolId, _id: insightId }).lean();
  if (!i) throw errors.notFound('Insight not found.');
  return insightView(i);
}

/** A person read it. The insight's content never changes. */
export async function markReviewed({ tenant, userId, insightId, req }) {
  const i = await ActivityInsight.findOneAndUpdate(
    { schoolId: tenant.schoolId, _id: insightId, reviewedAt: null },
    { $set: { reviewedAt: new Date(), reviewedBy: userId, updatedBy: userId } },
    { returnDocument: 'after' },
  ).lean();
  if (!i) return getInsight(tenant, insightId);
  await recordAudit({
    action: 'insight.review',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'ActivityInsight', id: insightId },
    req,
  });
  return insightView(i);
}
