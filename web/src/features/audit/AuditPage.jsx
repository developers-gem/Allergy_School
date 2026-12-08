import { useSchool } from '../../lib/school.jsx';
import { PageHeader } from '../../components/ui/index.js';
import { AuditLogView } from './AuditLogView.jsx';

export function AuditPage() {
  const { school } = useSchool();
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Sensitive actions in this school. Entries list which fields changed, never the values, and cannot be edited or deleted."
      />
      <AuditLogView
        path={`/schools/${school.id}/audit-logs`}
        timeZone={school.timezone}
        queryKey={['audit', school.id]}
      />
    </>
  );
}
