import { Plus, Trash2 } from 'lucide-react';
import { newField } from '../../shared/defaults';
import type { FieldDef, FieldSource, FieldTransform, FieldType } from '../../shared/types';
import { Button } from '../../ui/components';

const TYPES: FieldType[] = ['text', 'number', 'price', 'email', 'phone', 'url', 'image', 'date', 'address'];
const SOURCES: { v: FieldSource; l: string }[] = [
  { v: 'text', l: 'Text' },
  { v: 'href', l: 'Link URL' },
  { v: 'src', l: 'Image URL' },
  { v: 'attr', l: 'Attribute' },
  { v: 'jsonld', l: 'JSON-LD' },
  { v: 'spec', l: 'Spec label' },
];
const ATTR_HINT: Partial<Record<FieldSource, string>> = { attr: 'attribute', jsonld: 'Product:offers.price', spec: 'e.g. Processor' };
const TRANSFORMS: { v: FieldTransform; l: string }[] = [
  { v: 'none', l: 'None' },
  { v: 'lowercase', l: 'lowercase' },
  { v: 'uppercase', l: 'UPPERCASE' },
  { v: 'number', l: 'Number only' },
  { v: 'stripPrefix', l: 'Strip mailto:/tel:/http' },
];

const PICKS: { v: NonNullable<FieldDef['pick']>; l: string }[] = [
  { v: 'first', l: 'First' },
  { v: 'last', l: 'Last' },
  { v: 'min', l: 'Lowest' },
  { v: 'max', l: 'Highest' },
];

export function FieldsEditor({ fields, onChange, selectorLabel = 'CSS selector (inside item)', reserved = [] }: { fields: FieldDef[]; onChange: (f: FieldDef[]) => void; selectorLabel?: string; reserved?: string[] }) {
  const update = (i: number, patch: Partial<FieldDef>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const names = fields.map((f) => f.name.trim().toLowerCase());
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[1080px] text-[13px]">
          <thead>
            <tr className="border-b border-line bg-surface text-left text-xs text-ink-2">
              <th className="w-10 px-3 py-2 font-semibold">On</th>
              <th className="px-2 py-2 font-semibold">Column name</th>
              <th className="px-2 py-2 font-semibold">{selectorLabel}</th>
              <th className="px-2 py-2 font-semibold">Value</th>
              <th className="px-2 py-2 font-semibold">Type</th>
              <th className="px-2 py-2 font-semibold" title="Which number to keep when the text holds several">Pick</th>
              <th className="px-2 py-2 font-semibold">Regex (optional)</th>
              <th className="px-2 py-2 font-semibold">Transform</th>
              <th className="px-2 py-2 font-semibold" title="Skip records where this is empty">Required</th>
              <th className="px-2 py-2 font-semibold" title="Join all matches">All</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {fields.map((f, i) => {
              const dup = f.name.trim() && (names.indexOf(f.name.trim().toLowerCase()) !== i || reserved.some((r) => r.trim().toLowerCase() === f.name.trim().toLowerCase()));
              return (
                <tr key={f.id} className={f.enabled ? '' : 'opacity-55'}>
                  <td className="px-3 py-2">
                    <input type="checkbox" checked={f.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} aria-label={`Enable ${f.name}`} className="accent-teal" />
                  </td>
                  <td className="px-2 py-2">
                    <input className={`input input-sm w-36 ${dup || !f.name.trim() ? 'border-danger' : ''}`} value={f.name} onChange={(e) => update(i, { name: e.target.value })} aria-label="Column name" />
                  </td>
                  <td className="px-2 py-2">
                    <input className="input input-sm w-64 font-mono text-[12px]" value={f.selector} placeholder="(the item itself)" onChange={(e) => update(i, { selector: e.target.value })} aria-label="CSS selector" />
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex gap-1">
                      <select className="input input-sm w-28" value={f.source} onChange={(e) => update(i, { source: e.target.value as FieldSource })} aria-label="Value source">
                        {SOURCES.map((s) => (
                          <option key={s.v} value={s.v}>{s.l}</option>
                        ))}
                      </select>
                      {ATTR_HINT[f.source] && <input className={`input input-sm ${f.source === 'attr' ? 'w-24' : 'w-40'}`} placeholder={ATTR_HINT[f.source]} value={f.attr ?? ''} onChange={(e) => update(i, { attr: e.target.value })} aria-label={f.source === 'jsonld' ? 'JSON-LD path' : f.source === 'spec' ? 'Spec label' : 'Attribute name'} />}
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <select className="input input-sm w-24" value={f.type} onChange={(e) => update(i, { type: e.target.value as FieldType })} aria-label="Data type">
                      {TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    {f.type === 'price' || f.type === 'number' ? (
                      <select className="input input-sm w-28" value={f.pick ?? 'first'} onChange={(e) => update(i, { pick: e.target.value as NonNullable<FieldDef['pick']> })} aria-label="Which number to keep" title="When the text holds several numbers (ranges, old and new price)">
                        {PICKS.map((p) => (
                          <option key={p.v} value={p.v}>{p.l}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-ink-3">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <input className="input input-sm w-36 font-mono text-[12px]" value={f.regex ?? ''} placeholder="e.g. (\d+) reviews" onChange={(e) => update(i, { regex: e.target.value })} aria-label="Regex" />
                  </td>
                  <td className="px-2 py-2">
                    <select className="input input-sm w-32" value={f.transform ?? 'none'} onChange={(e) => update(i, { transform: e.target.value as FieldTransform })} aria-label="Transform">
                      {TRANSFORMS.map((t) => (
                        <option key={t.v} value={t.v}>{t.l}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input type="checkbox" className="accent-teal" checked={!!f.required} onChange={(e) => update(i, { required: e.target.checked })} aria-label="Required" />
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input type="checkbox" className="accent-teal" checked={!!f.multiple} onChange={(e) => update(i, { multiple: e.target.checked })} aria-label="Collect all matches" />
                  </td>
                  <td className="px-2 py-2">
                    <button className="rounded p-1 text-ink-3 hover:bg-danger-soft hover:text-danger" onClick={() => onChange(fields.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
            {fields.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-6 text-center text-ink-3">
                  No fields yet. Analyze the page, use the visual selector, or add a field manually.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-3">
        <Button size="sm" onClick={() => onChange([...fields, newField({ name: `Field ${fields.length + 1}` })])}>
          <Plus size={14} /> Add custom field
        </Button>
      </div>
    </div>
  );
}
