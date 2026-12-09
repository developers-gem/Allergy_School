import { useSchool } from '../../lib/school.jsx';
import { Panel, QueryState } from '../../components/ui/index.js';
import { Timeline } from './Timeline.jsx';
import { useStudentHistory } from './hooks.js';

/** Clinical history from the audit trail: who changed what, and when. Values are never shown here. */
export function HistoryTab({ student }) {
  const { school } = useSchool();
  const history = useStudentHistory(school.id, student.id);
  return (
    <Panel title="History">
      <p className="mb-4 text-body-sm text-text-muted">
        Changes to this student’s allergies, family updates, emergency plan and documents. Field names are
        shown; earlier values are on each allergy’s change list.
      </p>
      <QueryState query={history}>
        {(entries) => <Timeline entries={entries} timeZone={school.timezone} />}
      </QueryState>
    </Panel>
  );
}
