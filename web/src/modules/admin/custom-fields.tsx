import { useState } from 'react';
import { ArrowDown, ArrowUp, ListPlus, Plus, Tags as TagsIcon, Trash2 } from 'lucide-react';
import { humanize } from '@/lib/format';
import { Page } from '@/components/app/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ChipsInput, LastUpdated, ReadOnlyNotice, SaveBar, SettingsCard, SettingsSkeletonRows, useHashScroll, useSettingForm } from './settings-kit';

interface Field { key: string; label: string; type: 'text' | 'number' | 'date' | 'enum' | 'bool'; options?: string[]; required: boolean; help?: string }
const RESOURCES: [string, string][] = [['assets', 'Assets'], ['vulnerabilities', 'Vulnerabilities'], ['risks', 'Risks'], ['incidents', 'Incidents'], ['tasks', 'Tasks']];
const TYPES: [Field['type'], string][] = [['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['enum', 'Choice list'], ['bool', 'Yes / no']];
const toKey = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 40) || 'field';

export default function CustomFieldsPage() {
  const fields = useSettingForm<Record<string, Field[]>>('custom_fields');
  const tags = useSettingForm<any>('tags');
  const [res, setRes] = useState('assets');
  useHashScroll(fields.ready && tags.ready);
  const list: Field[] = fields.draft?.[res] ?? [];
  const setList = (l: Field[]) => fields.set(res, l);
  const up = (i: number, f: Partial<Field>) => setList(list.map((x, j) => (j === i ? { ...x, ...f } : x)));
  const ro = fields.readOnly;
  const tagList: string[] = Array.isArray(tags.draft) ? tags.draft : [];
  const errFor = (i: number) => Object.entries(fields.errors).find(([k]) => k.startsWith(`${res}.${i}.`))?.[1];

  return (
    <Page title="Custom Fields & Tags" description="Capture organisation-specific attributes on records and keep tags consistent across modules." meta={<LastUpdated form={fields} />}>
      <ReadOnlyNotice show={ro} />
      {!fields.ready || !tags.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard id="cf-fields" title="Custom fields" icon={<ListPlus />} description="Additional fields shown on record forms and detail pages, and included in exports. Keys cannot change after records use them."
            actions={!ro && <Button size="sm" variant="outline" disabled={list.length >= 50} onClick={() => setList([...list, { key: `field_${list.length + 1}`, label: '', type: 'text', required: false }])}><Plus className="size-3.5" />Add field</Button>}>
            <div className="px-5 pt-4"><Tabs value={res} onValueChange={setRes}><TabsList>{RESOURCES.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}{fields.draft?.[k]?.length ? <span className="ms-1.5 text-xs text-muted-foreground">{fields.draft[k].length}</span> : null}</TabsTrigger>)}</TabsList></Tabs></div>
            {list.length === 0 ? <p className="px-5 py-6 text-sm text-muted-foreground">No custom fields on {humanize(res).toLowerCase()}. Examples: “Purchase order”, “Vendor support contract”, “Safety integrity level”.</p> : (
              <ul className="flex flex-col gap-3 p-5">
                {list.map((f, i) => (
                  <li key={i} className="rounded-lg border border-border p-3 flex flex-col gap-2">
                    <div className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-center">
                      <Input aria-label={`Field ${i + 1} label`} placeholder="Label" value={f.label} disabled={ro} maxLength={80}
                        onChange={(e) => up(i, { label: e.target.value, key: f.key.startsWith('field_') || f.key === toKey(f.label) ? toKey(e.target.value) : f.key })} />
                      <Input aria-label={`Field ${i + 1} key`} value={f.key} disabled={ro} className="font-mono text-xs" onChange={(e) => up(i, { key: e.target.value.toLowerCase() })} />
                      <Select value={f.type} onValueChange={(v) => up(i, { type: v as Field['type'], options: v === 'enum' ? f.options ?? [] : undefined })} disabled={ro}>
                        <SelectTrigger aria-label={`Field ${i + 1} type`}><SelectValue /></SelectTrigger>
                        <SelectContent>{TYPES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                      </Select>
                      {!ro && (
                        <div className="flex">
                          <Button variant="ghost" mode="icon" size="sm" aria-label="Move up" disabled={i === 0} onClick={() => { const l = [...list]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; setList(l); }}><ArrowUp className="size-4" /></Button>
                          <Button variant="ghost" mode="icon" size="sm" aria-label="Move down" disabled={i === list.length - 1} onClick={() => { const l = [...list]; [l[i + 1], l[i]] = [l[i], l[i + 1]]; setList(l); }}><ArrowDown className="size-4" /></Button>
                          <Button variant="ghost" mode="icon" size="sm" aria-label={`Remove field ${f.label || i + 1}`} onClick={() => setList(list.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                        </div>
                      )}
                    </div>
                    {f.type === 'enum' && <ChipsInput values={f.options ?? []} onChange={(o) => up(i, { options: o })} placeholder="Add a choice and press Enter" disabled={ro} />}
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2 text-xs"><Switch size="sm" checked={f.required} onCheckedChange={(v) => up(i, { required: v })} disabled={ro} />Required</label>
                      <Input aria-label={`Field ${i + 1} help text`} placeholder="Help text (optional)" value={f.help ?? ''} disabled={ro} maxLength={200} className="flex-1 min-w-48 h-7 text-xs" onChange={(e) => up(i, { help: e.target.value || undefined })} />
                    </div>
                    {errFor(i) && <p className="text-xs text-danger">{errFor(i)}</p>}
                  </li>
                ))}
              </ul>
            )}
          </SettingsCard>
          <SettingsCard id="cf-tags" title="Tag catalogue" icon={<TagsIcon />} description="Suggested tags offered when tagging assets, risks and other records. Tags are lower-case."
            actions={tags.dirty && <><Button size="sm" variant="ghost" onClick={tags.reset}>Discard</Button><Button size="sm" onClick={tags.save} disabled={tags.saving || tags.readOnly}>Save tags</Button></>}>
            <div className="p-5">
              <ChipsInput values={tagList} onChange={(v) => tags.setDraft(v)} placeholder="Add tags, separated by commas" lower disabled={tags.readOnly}
                validate={(v) => (/^[a-z0-9][a-z0-9 _.-]{0,39}$/.test(v) ? null : 'Tags use letters, digits, spaces, dots and dashes (max 40)')} />
              <p className="mt-2 text-xs text-muted-foreground">{tagList.length} tag{tagList.length === 1 ? '' : 's'}. Removing a tag here does not remove it from records already tagged.</p>
            </div>
          </SettingsCard>
        </div>
      )}
      <SaveBar form={fields} />
    </Page>
  );
}
