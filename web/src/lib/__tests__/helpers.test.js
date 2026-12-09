import { describe, expect, it } from 'vitest';
import { studentInputSchema } from '@allergy-school/shared';
import { compact, validate } from '../forms.js';
import { formatDate, formatDateTime, gradeLabel, humanize, initials, personName } from '../format.js';
import { schoolNav } from '../navigation.js';

describe('format', () => {
  it('formats in the school time zone as YYYY-MM-DD HH:mm', () => {
    expect(formatDateTime('2026-03-01T15:30:00Z', 'America/New_York')).toBe('2026-03-01 10:30');
    expect(formatDateTime('2026-03-01T15:30:00Z', 'UTC')).toBe('2026-03-01 15:30');
    expect(formatDate('2026-03-01T03:00:00Z', 'America/Los_Angeles')).toBe('2026-02-28');
  });
  it('handles missing and invalid values', () => {
    expect(formatDateTime(null, 'UTC')).toBe('—');
    expect(formatDateTime('nope', 'UTC')).toBe('—');
  });
  it('names, initials, grades and labels', () => {
    expect(personName({ firstName: 'Ada', lastName: 'Example' })).toBe('Ada Example');
    expect(initials({ firstName: 'Ada', lastName: 'Example' })).toBe('AE');
    expect(gradeLabel('K')).toMatch(/kindergarten/i);
    expect(gradeLabel('3')).toMatch(/3/);
    expect(humanize('foster_parent')).toBe('Foster parent');
  });
});

describe('forms', () => {
  it('validates with the shared schema and keys errors by path', () => {
    const r = validate(studentInputSchema, { firstName: '', lastName: 'X', studentNumber: 'S-1' });
    expect(r.ok).toBe(false);
    expect(Object.keys(r.errors)).toContain('firstName');
  });
  it('returns parsed data when valid', () => {
    const r = validate(studentInputSchema, { firstName: 'Ada', lastName: 'Example', studentNumber: 'S-1' });
    expect(r.ok).toBe(true);
    expect(r.data.enrollmentStatus).toBe('enrolled');
  });
  it('compact drops empty values', () => {
    expect(compact({ a: '', b: 'x', c: undefined, d: 0 })).toEqual({ b: 'x', d: 0 });
  });
});

describe('schoolNav', () => {
  const labels = (nav) => nav.flatMap((s) => s.items.map((i) => i.label));
  it('shows only what the permissions allow', () => {
    const teacher = new Set(['student.read', 'school.read']);
    const nav = schoolNav('/s/1', (...p) => p.every((x) => teacher.has(x)), ['teacher']);
    expect(labels(nav)).toEqual(['Overview', 'Students', 'Messages', 'Notifications', 'Classes & groups']);
  });
  it('shows training and plan questions by permission', () => {
    const nurse = new Set(['school.read', 'training.take', 'planQuestion.draft']);
    const nav = schoolNav('/s/1', (...p) => p.every((x) => nurse.has(x)), ['nurse']);
    expect(labels(nav)).toEqual(expect.arrayContaining(['Plan questions', 'My training']));
    expect(labels(nav)).not.toContain('Training admin');
    expect(labels(schoolNav('/s/1', () => true, ['school_admin']))).toContain('Training admin');
  });
  it('shows incidents to anyone who reports them and drills to staff who can see them', () => {
    const cafeteria = new Set(['school.read', 'incident.report', 'drill.read']);
    const nav = schoolNav('/s/1', (...p) => p.every((x) => cafeteria.has(x)), ['cafeteria']);
    expect(labels(nav)).toEqual(expect.arrayContaining(['Incidents', 'Drills']));
    const guardian = schoolNav('/s/1', () => true, ['guardian']);
    expect(labels(guardian)).not.toContain('Incidents');
  });
  it('shows everything to an administrator', () => {
    const nav = schoolNav('/s/1', () => true, ['school_admin']);
    expect(labels(nav)).toEqual(
      expect.arrayContaining([
        'Students',
        'Staff',
        'Families',
        'Invitations',
        'Roles & permissions',
        'Settings',
        'Audit log',
        'Family updates',
        'Emergency plans',
      ]),
    );
  });
  it('shows the review queue and plan worklist only to clinical staff', () => {
    const nurse = new Set(['student.read', 'school.read', 'allergy.verify', 'plan.draft']);
    const nav = schoolNav('/s/1', (...p) => p.every((x) => nurse.has(x)), ['nurse']);
    expect(labels(nav)).toEqual(expect.arrayContaining(['Family updates', 'Emergency plans']));
  });
  it('gives family-only accounts a home, their children, messages and notifications', () => {
    const nav = schoolNav('/s/1', () => false, ['guardian']);
    expect(labels(nav)).toEqual(['Home', 'My children', 'Messages', 'Notifications']);
    expect(nav[0].items.map((i) => i.to)).toEqual([
      '/s/1/home',
      '/s/1/children',
      '/s/1/messages',
      '/s/1/notifications',
    ]);
  });
});
