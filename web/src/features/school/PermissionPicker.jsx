import { humanize } from '../../lib/format.js';
import { Checkbox, Tag } from '../../components/ui/index.js';

/**
 * Permission checklist grouped by module. Sensitive permissions are labelled.
 * @param {{ catalog: { key: string, module: string, description: string, sensitive?: boolean }[], selected: string[], onChange: (keys: string[]) => void, disabledKeys?: string[] }} props
 */
export function PermissionPicker({ catalog, selected, onChange, disabledKeys = [] }) {
  const modules = [...new Set(catalog.map((p) => p.module))];
  const toggle = (key, on) =>
    onChange(on ? [...new Set([...selected, key])] : selected.filter((k) => k !== key));
  return (
    <div className="flex flex-col gap-5">
      {modules.map((m) => (
        <fieldset key={m} className="flex flex-col gap-2">
          <legend className="mb-1 text-overline font-semibold tracking-[0.06em] text-text-subtle uppercase">
            {humanize(m)}
          </legend>
          {catalog
            .filter((p) => p.module === m)
            .map((p) => (
              <Checkbox
                key={p.key}
                checked={selected.includes(p.key)}
                disabled={disabledKeys.includes(p.key)}
                onCheckedChange={(v) => toggle(p.key, v)}
                label={
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-body-sm">{p.key}</span>
                    {p.sensitive ? <Tag tone="amber">Sensitive</Tag> : null}
                  </span>
                }
                description={p.description}
              />
            ))}
        </fieldset>
      ))}
    </div>
  );
}
