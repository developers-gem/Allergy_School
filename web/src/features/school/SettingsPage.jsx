import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api.js';
import { timeZones } from '../../lib/format.js';
import { useSchool } from '../../lib/school.jsx';
import {
  Button,
  Checkbox,
  FormField,
  InlineAlert,
  PageHeader,
  Panel,
  Select,
  TextInput,
  useToast,
} from '../../components/ui/index.js';

const fromSchool = (s) => ({
  name: s.name ?? '',
  timezone: s.timezone ?? '',
  contactEmail: s.contact?.email ?? '',
  contactPhone: s.contact?.phone ?? '',
  line1: s.address?.line1 ?? '',
  line2: s.address?.line2 ?? '',
  city: s.address?.city ?? '',
  region: s.address?.region ?? '',
  postalCode: s.address?.postalCode ?? '',
  country: s.address?.country ?? 'US',
  aiEnabled: s.settings?.aiEnabled !== false,
});

export function SettingsPage() {
  const { school } = useSchool();
  const qc = useQueryClient();
  const toast = useToast();
  const zones = useMemo(timeZones, []);
  const [form, setForm] = useState(() => fromSchool(school));
  const [errors, setErrors] = useState(/** @type {Record<string, string>} */ ({}));
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(fromSchool(school)), [school]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await api(`/schools/${school.id}`, {
        method: 'PATCH',
        body: {
          name: form.name,
          timezone: form.timezone,
          contact: { email: form.contactEmail, phone: form.contactPhone },
          address: {
            line1: form.line1,
            line2: form.line2,
            city: form.city,
            region: form.region,
            postalCode: form.postalCode,
            country: form.country,
          },
          settings: { aiEnabled: form.aiEnabled },
        },
      });
      await qc.invalidateQueries({ queryKey: ['school', school.id] });
      await qc.invalidateQueries({ queryKey: ['me', 'memberships'] });
      toast('School profile saved');
    } catch (err) {
      const fe = err.fieldErrors ?? {};
      setErrors({ ...fe, _form: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="School settings"
        description="Profile details used across Allergy School. Dates and times are shown in the school's time zone."
      />
      <form onSubmit={save} className="flex flex-col gap-6" noValidate>
        {errors._form ? <InlineAlert tone="danger">{errors._form}</InlineAlert> : null}
        <Panel title="Profile">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="School name" required error={errors.name}>
              <TextInput value={form.name} onChange={set('name')} />
            </FormField>
            <FormField
              label="Time zone"
              required
              error={errors.timezone}
              hint="Used for every date and time shown to staff and families."
            >
              <Select value={form.timezone} onChange={set('timezone')}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
        </Panel>
        <Panel title="Contact">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="Office email" error={errors['contact.email']}>
              <TextInput type="email" value={form.contactEmail} onChange={set('contactEmail')} />
            </FormField>
            <FormField label="Office phone" error={errors['contact.phone']}>
              <TextInput type="tel" value={form.contactPhone} onChange={set('contactPhone')} />
            </FormField>
          </div>
        </Panel>
        <Panel title="Address">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="Address line 1">
              <TextInput value={form.line1} onChange={set('line1')} autoComplete="address-line1" />
            </FormField>
            <FormField label="Address line 2">
              <TextInput value={form.line2} onChange={set('line2')} autoComplete="address-line2" />
            </FormField>
            <FormField label="City">
              <TextInput value={form.city} onChange={set('city')} autoComplete="address-level2" />
            </FormField>
            <FormField label="State or region">
              <TextInput value={form.region} onChange={set('region')} autoComplete="address-level1" />
            </FormField>
            <FormField label="Postal code">
              <TextInput value={form.postalCode} onChange={set('postalCode')} autoComplete="postal-code" />
            </FormField>
            <FormField label="Country code" hint="Two letters, e.g. US" error={errors['address.country']}>
              <TextInput value={form.country} maxLength={2} onChange={set('country')} />
            </FormField>
          </div>
        </Panel>
        <Panel title="AI help">
          <Checkbox
            label="Let AI prepare drafts of food labels"
            description="Student names and numbers are removed before anything is sent. Drafts are always checked by staff, never decide anything, and every workflow works with this off."
            checked={form.aiEnabled}
            onCheckedChange={(v) => setForm((f) => ({ ...f, aiEnabled: v === true }))}
          />
        </Panel>
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            Save changes
          </Button>
        </div>
      </form>
    </>
  );
}
