import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Plus, UtensilsCrossed } from 'lucide-react';
import { MEAL_PERIODS, menuItemInputSchema } from '@allergy-school/shared';
import { api } from '../../lib/api.js';
import { humanize } from '../../lib/format.js';
import { serverFieldErrors, validate } from '../../lib/forms.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  ButtonLink,
  ConfirmDialog,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  PageHeader,
  Pagination,
  Panel,
  QueryState,
  Select,
  TableSkeleton,
  Tag,
  TextArea,
  TextInput,
  useToast,
} from '../../components/ui/index.js';
import { cafKeys, isoDay, useRefreshCafeteria, useRoster } from './hooks.js';
import { DecisionChip } from './labels.jsx';

/** Cafeteria home: the menu for a date range, the verified-allergy roster, and label review. */
export function MenuPage() {
  const { school, base } = useSchool();
  const navigate = useNavigate();
  const [from, setFrom] = useState(() => isoDay(0, school.timezone));
  const [to, setTo] = useState(() => isoDay(6, school.timezone));
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(/** @type {any} */ (null));
  const query = { from: from || undefined, to: to || undefined, page, limit: 50 };
  const menu = useQuery({
    queryKey: cafKeys.menu(school.id, query),
    queryFn: () => api(`/schools/${school.id}/cafeteria/menu-items`, { query, raw: true }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Cafeteria"
        description="Plan the menu and review food labels against students' verified allergies."
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink to={`${base}/cafeteria/labels/new`} variant="secondary" icon={ClipboardCheck}>
              Review a label
            </ButtonLink>
            <Button icon={Plus} onClick={() => setEditing({})}>
              Add menu item
            </Button>
          </div>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Panel title="Menu" padded={false}>
          <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
            <FormField label="From">
              <TextInput
                type="date"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
              />
            </FormField>
            <FormField label="To">
              <TextInput
                type="date"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
              />
            </FormField>
          </div>
          <QueryState
            query={menu}
            loading={<TableSkeleton label="Loading menu" />}
            empty={(d) => d.data.length === 0}
            emptyState={
              <EmptyState
                icon={UtensilsCrossed}
                title="No menu items in these dates"
                action={<Button onClick={() => setEditing({})}>Add menu item</Button>}
              />
            }
          >
            {(d) => (
              <>
                <DataTable
                  caption="Menu items"
                  rows={d.data}
                  rowLabel={(m) => `Edit ${m.name}`}
                  onRowClick={(m) => setEditing(m)}
                  columns={[
                    { key: 'name', header: 'Item', render: (m) => m.name },
                    { key: 'date', header: 'Date', render: (m) => m.servedOn },
                    { key: 'meal', header: 'Meal', render: (m) => humanize(m.mealPeriod) },
                    {
                      key: 'declared',
                      header: 'Declared allergens',
                      render: (m) => (m.declaredAllergens.length ? m.declaredAllergens.join(', ') : '—'),
                    },
                    {
                      key: 'decision',
                      header: 'Latest review',
                      render: (m) =>
                        m.latestDecision ? (
                          <DecisionChip decision={m.latestDecision.decision} />
                        ) : (
                          <Tag>Not reviewed</Tag>
                        ),
                    },
                    {
                      key: 'actions',
                      header: <span className="sr-only">Actions</span>,
                      render: (m) => (
                        <Button
                          size="sm"
                          variant="tertiary"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`${base}/cafeteria/labels/new?menuItemId=${m.id}`);
                          }}
                        >
                          Review label <span className="sr-only">for {m.name}</span>
                        </Button>
                      ),
                    },
                  ]}
                />
                <Pagination meta={d.meta} onPage={setPage} noun="items" />
              </>
            )}
          </QueryState>
        </Panel>
        <RosterPanel />
      </div>
      {editing ? <MenuItemDrawer item={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function RosterPanel() {
  const { school } = useSchool();
  const roster = useRoster(school.id);
  return (
    <Panel title="Students with verified allergies">
      <p className="mb-3 text-body-sm text-text-muted">
        Allergen names only. For anything else, contact the school nurse.
      </p>
      <QueryState
        query={roster}
        loading={<TableSkeleton rows={3} label="Loading roster" />}
        empty={(d) => d.length === 0}
        emptyState={<EmptyState title="No verified allergies on record" />}
      >
        {(rows) => (
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((r) => (
              <li key={r.studentId} className="flex flex-wrap items-baseline gap-x-2 py-2">
                <span className="font-medium">{r.displayName}</span>
                {r.classroom ? <span className="text-body-sm text-text-muted">{r.classroom}</span> : null}
                <span className="basis-full text-body-sm">{r.allergens.join(', ')}</span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}

const blank = (timeZone) => ({
  name: '',
  servedOn: isoDay(0, timeZone),
  mealPeriod: 'lunch',
  ingredientsText: '',
  declaredAllergens: '',
  notes: '',
});

function MenuItemDrawer({ item, onClose }) {
  const { school } = useSchool();
  const toast = useToast();
  const refresh = useRefreshCafeteria(school.id);
  const isNew = !item.id;
  const [v, setV] = useState(() =>
    isNew ? blank(school.timezone) : { ...item, declaredAllergens: item.declaredAllergens.join(', ') },
  );
  const [errors, setErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [error, setError] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    const body = {
      name: v.name,
      servedOn: v.servedOn,
      mealPeriod: v.mealPeriod,
      ingredientsText: v.ingredientsText,
      notes: v.notes,
      declaredAllergens: String(v.declaredAllergens)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };
    const r = validate(menuItemInputSchema, body);
    setErrors(r.errors ?? {});
    if (!r.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/schools/${school.id}/cafeteria/menu-items${isNew ? '' : `/${item.id}`}`, {
        method: isNew ? 'POST' : 'PATCH',
        body: r.data,
      });
      await refresh();
      toast(isNew ? 'Menu item added' : 'Menu item saved');
      onClose();
    } catch (err) {
      setErrors(serverFieldErrors(err));
      setError(err);
      setBusy(false);
    }
  };

  const remove = async () => {
    await api(`/schools/${school.id}/cafeteria/menu-items/${item.id}`, { method: 'DELETE' });
    await refresh();
    toast('Menu item removed');
    onClose();
  };

  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={isNew ? 'Add menu item' : 'Edit menu item'}>
      <form className="flex flex-col gap-4" onSubmit={save} noValidate>
        {error ? <InlineAlert tone="danger">{error.message}</InlineAlert> : null}
        <FormField label="Name" required error={errors.name}>
          <TextInput value={v.name} maxLength={160} onChange={set('name')} />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Date served" required error={errors.servedOn}>
            <TextInput type="date" value={v.servedOn} onChange={set('servedOn')} />
          </FormField>
          <FormField label="Meal" error={errors.mealPeriod}>
            <Select value={v.mealPeriod} onChange={set('mealPeriod')}>
              {MEAL_PERIODS.map((m) => (
                <option key={m} value={m}>
                  {humanize(m)}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <FormField
          label="Ingredients"
          hint="As written by the supplier or recipe."
          error={errors.ingredientsText}
        >
          <TextArea value={v.ingredientsText} maxLength={12000} onChange={set('ingredientsText')} />
        </FormField>
        <FormField
          label="Declared allergens"
          hint="Separate with commas. These are always treated as present when a label is checked."
          error={errors.declaredAllergens}
        >
          <TextInput value={v.declaredAllergens} onChange={set('declaredAllergens')} />
        </FormField>
        <FormField label="Notes" error={errors.notes}>
          <TextArea value={v.notes} maxLength={1000} onChange={set('notes')} />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>
            {isNew ? 'Add item' : 'Save changes'}
          </Button>
          {!isNew ? (
            <Button type="button" variant="secondary" onClick={() => setConfirmDelete(true)}>
              Remove
            </Button>
          ) : null}
        </div>
      </form>
      {confirmDelete ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setConfirmDelete(false)}
          title="Remove this menu item?"
          confirmLabel="Remove"
          tone="danger"
          onConfirm={remove}
        >
          Recorded label reviews and decisions are kept.
        </ConfirmDialog>
      ) : null}
    </Drawer>
  );
}
