# Backup and restore runbook

For operators of a hosted Allergy School deployment. The targets come from the security plan ([§10.10](../phase-1/04-security-privacy.md)): **RPO ≤ 15 minutes, RTO ≤ 4 hours**, a restore drill every quarter. These are targets, not measured results: they hold only once the managed backups below are configured and a drill has been timed.

## What must be backed up

| What | Where | Notes |
| --- | --- | --- |
| Database | MongoDB (replica set; Atlas or equivalent) | All collections. Audit logs and clinical records are the priority. |
| Files | Object storage bucket (`S3_BUCKET`) | Label photos, task photos, documents. Turn on versioning. |
| `FIELD_ENCRYPTION_KEY` (and `FIELD_ENCRYPTION_KEY_PREVIOUS` during a rotation) | Secrets manager | **Without this key, encrypted fields in a restored database cannot be read** (push device tokens, TOTP secrets). Store it apart from the database backups, never inside them. |
| JWT signing key pair | Secrets manager | A new pair after a restore only signs everyone out; it loses no data. |

Not backed up on purpose: refresh tokens, auth tokens and notifications expire on their own (TTL indexes). Restored sessions older than the backup can be revoked as a precaution (step 6).

## Managed backups (production)

1. Continuous backup with point-in-time restore of at least 7 days, plus daily snapshots kept 35 days, in a second region.
2. Object storage: versioning on, a lifecycle rule for old versions, replication to a second region.
3. Alert when a snapshot fails or is older than 26 hours.

## Manual backup (logical dump)

Use this before risky maintenance, or where managed backups are not available.

```bash
mongodump --uri "$MONGODB_URI" --gzip --archive=allergy-school-$(date -u +%Y%m%dT%H%MZ).archive.gz
```

Keep the archive encrypted at rest and with the same access controls as the database: it holds clinical data.

## Restore

1. **Decide the restore point** and record it, with who decided and why, in the incident log.
2. **Stop writes**: scale the API to zero (or put the load balancer in maintenance). Background jobs run inside the API process, so they stop too.
3. **Restore the database** to a new cluster or a new database name; do not overwrite the live one until it is checked.
   - Managed: point-in-time restore to a new cluster.
   - Logical dump:
     ```bash
     mongorestore --uri "$RESTORE_URI" --gzip --archive=allergy-school-<timestamp>.archive.gz --nsInclude="<db>.*"
     ```
4. **Check it** before switching over:
   - compare document counts per collection with the source (or the dump log);
   - start one API instance against it with the **same** `FIELD_ENCRYPTION_KEY`, and check `/api/v1/health/ready`;
   - sign in with an operator test account and open a student plan.
5. **Switch over**: point `MONGODB_URI` at the restored database and start the API. Indexes are created on start.
6. **After a security incident**, also: rotate the JWT key pair (signs everyone out), and revoke all sessions (`tokenVersion` bump for every user) so no token issued after the restore point survives.
7. **Files**: object keys are random and referenced from `FileAsset`. Records restored from an earlier point may point to objects deleted since; downloads for those fail with "not available". List them with a `FileAsset` query against the bucket inventory and decide case by case.
8. **Tell schools** what period of changes, if any, was lost, using the restore point from step 1.

## Rehearsal done in Phase 10

Run in this environment on a throwaway MongoDB 7.0 replica set (Docker) with the fictional development seed:

| Step | Result |
| --- | --- |
| `seed-dev.js` | 46 collections, 86 documents |
| `mongodump --gzip --archive` | 11 KB archive |
| `dropDatabase`, then `mongorestore --gzip --archive` | 86 documents restored, 0 failed; indexes recreated |
| Per-collection document counts, before and after | identical |
| API started against the restored database; nurse sign-in | succeeded |

This proves the commands and the API's start-up against a restored database. It does **not** measure RTO for a real data size, does not exercise point-in-time restore or object storage, and was not a production drill.
