import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessagesSquare, Plus } from 'lucide-react';
import { MESSAGE_MAX_LENGTH, threadCreateSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { formatDateTime, personName } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { liveKeys } from '../../lib/realtime.js';
import { useSchool } from '../../lib/school.jsx';
import { useAuth } from '../../lib/auth.jsx';
import {
  Button,
  Checkbox,
  Drawer,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  QueryState,
  Select,
  Skeleton,
  Tag,
  TextArea,
  TextInput,
  cx,
  useToast,
} from '../../components/ui/index.js';
import { StudentPicker } from '../students/StudentPicker.jsx';

const KIND_LABEL = { family_school: 'Family and school', staff_internal: 'Staff only' };

/**
 * Conversations about a child. Family threads include the child's guardians and school staff who
 * can see the child; staff threads include only the colleagues named. Live updates refresh the
 * list and the open conversation.
 */
export function MessagesPage() {
  const { threadId } = useParams();
  const { school, base } = useSchool();
  const [composing, setComposing] = useState(false);
  const threads = useQuery({
    queryKey: [...liveKeys.messages(school.id), 'threads'],
    queryFn: () => api(`/schools/${school.id}/threads`, { query: { limit: 100 }, raw: true }),
  });
  return (
    <>
      <PageHeader
        title="Messages"
        description="Conversations about a child, kept with the school record."
        actions={
          <Button icon={Plus} onClick={() => setComposing(true)}>
            New conversation
          </Button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(260px,340px)_1fr]">
        <Panel padded={false} className={threadId ? 'hidden lg:block' : ''}>
          <h2 className="sr-only">Conversations</h2>
          <QueryState
            query={threads}
            loading={<Skeleton className="m-4 h-40" />}
            empty={(d) => d.data.length === 0}
            emptyState={
              <EmptyState
                icon={MessagesSquare}
                title="No conversations yet"
                description="Start one with the button above."
              />
            }
          >
            {(d) => (
              <ul className="divide-y divide-border">
                {d.data.map((t) => (
                  <li key={t.id}>
                    <Link
                      to={`${base}/messages/${t.id}`}
                      aria-current={t.id === threadId ? 'page' : undefined}
                      className={cx(
                        'flex flex-col gap-0.5 px-4 py-3 hover:bg-canvas',
                        t.id === threadId && 'bg-navy-100',
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className={cx('flex-1 truncate', t.unread ? 'font-semibold' : 'font-medium')}>
                          {t.subject}
                        </span>
                        {t.unread ? (
                          <span className="rounded-full bg-navy-800 px-2 text-[12px] font-semibold text-white">
                            {t.unread}
                            <span className="sr-only"> unread</span>
                          </span>
                        ) : null}
                      </span>
                      <span className="truncate text-body-sm text-text-muted">
                        {t.student ? personName(t.student) : 'Student'} · {KIND_LABEL[t.kind]}
                      </span>
                      <span className="text-body-sm text-text-muted">
                        {formatDateTime(t.lastMessageAt, school.timezone)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </Panel>
        {threadId ? (
          <ThreadView key={threadId} threadId={threadId} />
        ) : (
          <Panel className="hidden lg:block">
            <EmptyState icon={MessagesSquare} title="Choose a conversation" />
          </Panel>
        )}
      </div>
      {composing ? <NewThreadDrawer onClose={() => setComposing(false)} /> : null}
    </>
  );
}

function ThreadView({ threadId }) {
  const { school, base } = useSchool();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [error, setError] = useState(/** @type {any} */ (null));
  const [sending, setSending] = useState(false);
  const endRef = useRef(/** @type {HTMLDivElement|null} */ (null));
  const tp = `/schools/${school.id}/threads/${threadId}`;
  const thread = useQuery({
    queryKey: [...liveKeys.messages(school.id), 'thread', threadId],
    queryFn: () => api(tp),
  });
  const messages = useInfiniteQuery({
    queryKey: [...liveKeys.messages(school.id), 'messages', threadId],
    queryFn: ({ pageParam }) => api(`${tp}/messages`, { query: { before: pageParam, limit: 30 } }),
    initialPageParam: /** @type {string|undefined} */ (undefined),
    getNextPageParam: (last) => (last.more && last.items.length ? last.items[0].id : undefined),
  });
  const items = (messages.data?.pages ?? [])
    .slice()
    .reverse()
    .flatMap((p) => p.items);
  const newest = items.at(-1)?.id;

  useEffect(() => {
    if (!newest) return;
    api(`${tp}/read`, { method: 'POST' })
      .then(() => qc.invalidateQueries({ queryKey: [...liveKeys.messages(school.id), 'threads'] }))
      .catch(() => {});
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [newest, tp, qc, school.id]);

  if (thread.isPending) return <Skeleton className="h-96" />;
  if (thread.isError)
    return (
      <ErrorState
        title={
          /** @type {any} */ (thread.error).status === 404
            ? 'Conversation not found'
            : 'This could not be loaded'
        }
        error={thread.error}
        onRetry={() => thread.refetch()}
      />
    );
  const t = thread.data;

  const send = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setSending(true);
    setError(null);
    try {
      await api(`${tp}/messages`, { method: 'POST', body: { body } });
      setBody('');
      await qc.invalidateQueries({ queryKey: liveKeys.messages(school.id) });
      toast('Message sent');
    } catch (err) {
      setError(err);
    } finally {
      setSending(false);
    }
  };

  return (
    <Panel padded={false}>
      <header className="flex flex-col gap-1 border-b border-border px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-h3 font-semibold">{t.subject}</h2>
          <Tag tone={t.kind === 'staff_internal' ? 'amber' : 'teal'}>{KIND_LABEL[t.kind]}</Tag>
        </div>
        <p className="text-body-sm text-text-muted">
          About {t.student ? personName(t.student) : 'a student'} ·{' '}
          {t.participants.map((p) => p.name).join(', ')}
        </p>
        <Link to={`${base}/messages`} className="text-body-sm underline lg:hidden">
          Back to conversations
        </Link>
      </header>
      <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto px-5 py-4" aria-live="polite">
        {messages.hasNextPage ? (
          <Button
            variant="tertiary"
            size="sm"
            loading={messages.isFetchingNextPage}
            onClick={() => messages.fetchNextPage()}
          >
            Show earlier messages
          </Button>
        ) : null}
        {messages.isPending ? <Skeleton className="h-24" /> : null}
        {items.map((m) => {
          const mine = m.senderId === user?.id;
          return (
            <article
              key={m.id}
              aria-label={`${m.senderName}, ${formatDateTime(m.createdAt, school.timezone)}`}
              className={cx(
                'max-w-[85%] rounded-lg border px-4 py-2',
                mine ? 'self-end border-navy-100 bg-navy-100' : 'self-start border-border bg-surface',
              )}
            >
              <p className="text-body-sm font-semibold">
                {mine ? 'You' : m.senderName}
                <span className="font-normal text-text-muted">
                  {' '}
                  · {m.side === 'family' ? 'Family' : 'School'}
                </span>
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
              <p className="text-[12px] text-text-muted">{formatDateTime(m.createdAt, school.timezone)}</p>
            </article>
          );
        })}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="flex flex-col gap-2 border-t border-border px-5 py-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Reply" hint={`${body.length} / ${MESSAGE_MAX_LENGTH} characters`}>
          <TextArea
            value={body}
            maxLength={MESSAGE_MAX_LENGTH}
            rows={3}
            onChange={(e) => setBody(e.target.value)}
          />
        </FormField>
        <div>
          <Button type="submit" loading={sending} disabled={!body.trim()}>
            Send
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function NewThreadDrawer({ onClose }) {
  const { school, base, can } = useSchool();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const family = school.myRoles.every((r) => r === 'guardian');
  const kinds = family
    ? ['family_school']
    : [can('message.family') && 'family_school', 'staff_internal'].filter(Boolean);
  const [kind, setKind] = useState(kinds[0]);
  const [student, setStudent] = useState(/** @type {{ id: string, label: string }[]} */ ([]));
  const [familyStudent, setFamilyStudent] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [participants, setParticipants] = useState(/** @type {string[]} */ ([]));
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const children = useQuery({
    queryKey: ['me', 'children'],
    queryFn: () => api('/me/children'),
    enabled: family,
  });
  const studentId = family ? familyStudent : (student[0]?.id ?? '');
  const colleagues = useQuery({
    queryKey: ['colleagues', school.id, studentId],
    queryFn: () => api(`/schools/${school.id}/messaging/colleagues`, { query: { studentId } }),
    enabled: !family && kind === 'staff_internal' && Boolean(studentId),
  });

  const submit = async () => {
    const v = validate(threadCreateSchema, {
      kind,
      studentId,
      subject,
      body,
      participantMembershipIds: kind === 'staff_internal' ? participants : [],
    });
    setErrors(v.errors ?? {});
    if (!v.ok) return;
    setBusy(true);
    setError(null);
    try {
      const t = await api(`/schools/${school.id}/threads`, { method: 'POST', body: v.data });
      await qc.invalidateQueries({ queryKey: liveKeys.messages(school.id) });
      onClose();
      navigate(`${base}/messages/${t.id}`);
    } catch (e) {
      setErrors(serverFieldErrors(e));
      setError(e);
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="New conversation"
      width="lg"
      footer={
        <div className="flex gap-2">
          <Button loading={busy} onClick={submit}>
            Send
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        {kinds.length > 1 ? (
          <FormField label="Who can see it" required>
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k === 'family_school' ? 'The child’s family and school staff' : 'Only the staff I choose'}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {family ? (
          <FormField label="Child" required error={errors.studentId}>
            <Select value={familyStudent} onChange={(e) => setFamilyStudent(e.target.value)}>
              <option value="">Choose a child</option>
              {(children.data ?? [])
                .filter((c) => c.schoolId === school.id)
                .map((c) => (
                  <option key={c.student.id} value={c.student.id}>
                    {personName(c.student)}
                  </option>
                ))}
            </Select>
          </FormField>
        ) : (
          <div>
            <StudentPicker
              schoolId={school.id}
              value={student}
              onChange={setStudent}
              max={1}
              label="Student"
            />
            {errors.studentId ? <p className="mt-1 text-body-sm text-red-700">{errors.studentId}</p> : null}
          </div>
        )}
        {kind === 'staff_internal' && studentId ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">Colleagues to include</legend>
            <p className="text-body-sm text-text-muted">Only staff who can see this student are listed.</p>
            {colleagues.isPending ? <Skeleton className="h-16" /> : null}
            {(colleagues.data ?? []).map((c) => (
              <Checkbox
                key={c.membershipId}
                label={c.name}
                checked={participants.includes(c.membershipId)}
                onCheckedChange={(v) =>
                  setParticipants((p) => (v ? [...p, c.membershipId] : p.filter((x) => x !== c.membershipId)))
                }
              />
            ))}
            {errors.participantMembershipIds ? (
              <p className="text-body-sm text-red-700">{errors.participantMembershipIds}</p>
            ) : null}
          </fieldset>
        ) : null}
        <FormField label="Subject" required error={errors.subject}>
          <TextInput value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} />
        </FormField>
        <FormField
          label="Message"
          required
          error={errors.body}
          hint={`${body.length} / ${MESSAGE_MAX_LENGTH} characters. For an emergency, call the school or 911.`}
        >
          <TextArea
            value={body}
            rows={5}
            maxLength={MESSAGE_MAX_LENGTH}
            onChange={(e) => setBody(e.target.value)}
          />
        </FormField>
      </div>
    </Drawer>
  );
}
