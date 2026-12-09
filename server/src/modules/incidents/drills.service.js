// @ts-check
import { errors } from '../../utils/api-error.js';
import { logger } from '../../utils/logger.js';
import { recordAudit } from '../audit/audit.service.js';
import { localDate } from '../emergency-plans/plans.service.js';
import { notifyPermission } from '../notifications/notifications.service.js';
import { School } from '../schools/school.model.js';
import { Classroom } from '../structure/structure.models.js';
import { User } from '../users/user.model.js';
import { DrillReminder, EmergencyDrill } from './incident.models.js';

/**
 * Emergency drills per class: scheduled, then recorded (duration, participants, notes) or
 * cancelled with a reason. A scheduled drill whose date has passed is "overdue"; drill managers
 * are reminded once per drill by an idempotent job.
 */

const today = (school, now = new Date()) => localDate(school?.timezone ?? 'UTC', now);

function drillView(d, rooms, names, todayIso) {
  const overdue = d.status === 'scheduled' && d.scheduledFor < todayIso;
  return {
    id: String(d._id),
    classroom: { id: String(d.classroomId), name: rooms.get(String(d.classroomId)) ?? '' },
    scheduledFor: d.scheduledFor,
    scenario: d.scenario,
    status: overdue ? 'overdue' : d.status,
    completedOn: d.completedOn,
    durationMinutes: d.durationMinutes,
    participantCount: d.participantCount,
    notes: d.notes,
    recordedBy: d.recordedBy
      ? { id: String(d.recordedBy), name: names.get(String(d.recordedBy)) ?? '' }
      : null,
    cancelledReason: d.cancelledReason,
  };
}

async function decorate(tenant, rows) {
  const [rooms, users] = await Promise.all([
    Classroom.find({ schoolId: tenant.schoolId, _id: { $in: rows.map((r) => r.classroomId) } }).lean(),
    User.find({ _id: { $in: rows.map((r) => r.recordedBy).filter(Boolean) } })
      .select('name')
      .lean(),
  ]);
  const roomName = new Map(rooms.map((r) => [String(r._id), r.name]));
  const names = new Map(
    users.map((u) => [String(u._id), `${u.name?.first ?? ''} ${u.name?.last ?? ''}`.trim()]),
  );
  const t = today(tenant.school);
  return rows.map((r) => drillView(r, roomName, names, t));
}

export async function listDrills(tenant, q) {
  /** @type {Record<string, any>} */
  const filter = { schoolId: tenant.schoolId };
  const t = today(tenant.school);
  if (q.status === 'overdue') Object.assign(filter, { status: 'scheduled', scheduledFor: { $lt: t } });
  else if (q.status === 'scheduled')
    Object.assign(filter, { status: 'scheduled', scheduledFor: { $gte: t } });
  else if (q.status) filter.status = q.status;
  if (q.classroomId) filter.classroomId = q.classroomId;
  const [rows, total] = await Promise.all([
    EmergencyDrill.find(filter)
      .sort({ scheduledFor: -1, createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    EmergencyDrill.countDocuments(filter),
  ]);
  return { items: await decorate(tenant, rows), total };
}

async function loadDrill(tenant, drillId) {
  const d = await EmergencyDrill.findOne({ schoolId: tenant.schoolId, _id: drillId });
  if (!d) throw errors.notFound('Drill not found.');
  return d;
}
const one = async (tenant, d) => (await decorate(tenant, [d.toObject ? d.toObject() : d]))[0];

export async function createDrill({ tenant, userId, body, req }) {
  const room = await Classroom.findOne({ schoolId: tenant.schoolId, _id: body.classroomId }).lean();
  if (!room) throw errors.validation([{ path: 'classroomId', message: 'Choose a class in this school.' }]);
  const d = await EmergencyDrill.create({
    schoolId: tenant.schoolId,
    ...body,
    createdBy: userId,
    updatedBy: userId,
  });
  await recordAudit({
    action: 'drill.schedule',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'EmergencyDrill', id: d._id },
    req,
  });
  return one(tenant, d);
}

export async function recordDrill({ tenant, userId, drillId, body, req }) {
  const d = await loadDrill(tenant, drillId);
  if (d.status !== 'scheduled') throw errors.conflict('This drill is already closed.', 'DRILL_CLOSED');
  if (body.completedOn > today(tenant.school))
    throw errors.validation([{ path: 'completedOn', message: 'This date is in the future.' }]);
  d.set({ ...body, status: 'completed', recordedBy: userId, updatedBy: userId });
  await d.save();
  await recordAudit({
    action: 'drill.record',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'EmergencyDrill', id: d._id },
    req,
  });
  return one(tenant, d);
}

export async function cancelDrill({ tenant, userId, drillId, body, req }) {
  const d = await loadDrill(tenant, drillId);
  if (d.status !== 'scheduled') throw errors.conflict('This drill is already closed.', 'DRILL_CLOSED');
  d.set({ status: 'cancelled', cancelledReason: body.reason, updatedBy: userId });
  await d.save();
  await recordAudit({
    action: 'drill.cancel',
    schoolId: tenant.schoolId,
    actorId: userId,
    entity: { type: 'EmergencyDrill', id: d._id },
    req,
  });
  return one(tenant, d);
}

/**
 * Remind drill managers about each overdue drill once. The reminder is claimed through a unique
 * index before anyone is notified, so concurrent or repeated runs send it once.
 */
export async function runDrillMaintenance(now = new Date()) {
  const schools = await School.find({ status: { $in: ['active', 'onboarding'] } }).lean();
  let reminded = 0;
  for (const school of schools) {
    const overdue = await EmergencyDrill.find({
      schoolId: school._id,
      status: 'scheduled',
      scheduledFor: { $lt: today(school, now) },
    }).lean();
    for (const d of overdue) {
      try {
        await DrillReminder.create({ schoolId: school._id, drillId: d._id });
      } catch (err) {
        if (/** @type {any} */ (err)?.code === 11000) continue;
        throw err;
      }
      await notifyPermission({
        schoolId: school._id,
        permission: 'drill.manage',
        type: 'drill_overdue',
        link: `/s/${school._id}/drills`,
        entity: { type: 'EmergencyDrill', id: d._id },
      });
      reminded += 1;
    }
  }
  return { reminded };
}

export function scheduleDrillMaintenance() {
  const run = () =>
    runDrillMaintenance()
      .then((r) => {
        if (r.reminded) logger.info(r, 'Drill reminders');
      })
      .catch((err) => logger.error({ err: { message: err.message } }, 'Drill maintenance failed'));
  const first = setTimeout(run, 50_000);
  const timer = setInterval(run, 3600_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
