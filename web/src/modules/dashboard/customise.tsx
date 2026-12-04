import { ArrowDown, ArrowUp, Check, GripVertical, Plus, RotateCcw, Settings2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useAuth } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sortable, SortableItem, SortableItemHandle } from '@/components/ui/sortable';
import { PRESETS } from './presets';
import type { LayoutItem, WidgetSize } from './types';
import { WIDGETS, widgetDef } from './widgets';

const SIZES: { value: WidgetSize; label: string }[] = [
  { value: 'sm', label: 'Small (⅓)' }, { value: 'md', label: 'Medium (½)' }, { value: 'lg', label: 'Large (⅔)' }, { value: 'xl', label: 'Full width' },
];

/**
 * Inline customise mode shown at the top of the dashboard (no pop-up or side sheet): reorder (drag handle or arrow
 * buttons for keyboard users), resize, add and remove widgets. Changes preview live on the dashboard below and are only
 * persisted on Save.
 */
export function CustomisePanel({ open, draft, setDraft, presetKey, onApplyPreset, onSave, saving, onCancel }: {
  open: boolean; draft: LayoutItem[]; setDraft: (l: LayoutItem[]) => void;
  presetKey: string; onApplyPreset: (key: string) => void; onSave: () => void; saving: boolean; onCancel: () => void;
}) {
  const { canAny } = useAuth();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [open]);
  if (!open) return null;
  const available = WIDGETS.filter((w) => canAny(...w.perms) && !draft.some((d) => d.widget === w.key));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= draft.length) return;
    const next = [...draft];
    [next[i], next[j]] = [next[j], next[i]];
    setDraft(next);
  };
  const actions = (
    <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
      <Button variant="outline" onClick={onCancel}><X className="size-4" />Cancel</Button>
      <Button onClick={onSave} disabled={saving}><Check className="size-4" />{saving ? 'Saving…' : 'Save layout'}</Button>
    </div>
  );
  return (
    <section ref={ref} role="region" aria-label="Customise dashboard" className="ots-fade scroll-mt-24 rounded-xl border border-primary/30 bg-card shadow-[var(--shadow-card)]">
      <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 px-4 sm:px-5 py-4 border-b border-border">
        <div className="flex items-start gap-3 min-w-0">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden><Settings2 className="size-4" /></span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-mono">Customise dashboard</h2>
            <p className="text-xs text-muted-foreground mt-0.5">Choose, order and size widgets. The dashboard below previews your changes; nothing is saved until you select Save.</p>
          </div>
        </div>
        <div className="hidden sm:block shrink-0">{actions}</div>
      </header>

      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2 min-w-0">
          <h3 className="text-sm font-medium">Widgets on your dashboard ({draft.length})</h3>
          {!draft.length && <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border p-4 text-center">No widgets selected. Add widgets or apply a preset.</p>}
          <Sortable value={draft} onValueChange={setDraft} getItemValue={(i) => i.widget} className="flex flex-col gap-2">
            {draft.map((item, i) => {
              const w = widgetDef(item.widget);
              if (!w) return null;
              return (
                <SortableItem key={item.widget} value={item.widget} className="rounded-lg border border-border bg-card">
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-2 py-2">
                    <SortableItemHandle className="p-1 text-muted-foreground hover:text-foreground"><GripVertical className="size-4" aria-label={`Drag to reorder ${w.title}`} /></SortableItemHandle>
                    <div className="min-w-0 flex-1 basis-40">
                      <div className="text-[0.8125rem] font-medium truncate">{w.title}</div>
                      <div className="text-[0.6875rem] text-muted-foreground truncate">{w.description}</div>
                    </div>
                    <div className="flex items-center gap-1 ms-auto">
                      <Select value={item.size ?? w.defaultSize} onValueChange={(v) => setDraft(draft.map((d) => (d.widget === item.widget ? { ...d, size: v as WidgetSize } : d)))}>
                        <SelectTrigger size="sm" className="w-28" aria-label={`Size of ${w.title}`}><SelectValue /></SelectTrigger>
                        <SelectContent>{SIZES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                      </Select>
                      <Button variant="ghost" mode="icon" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${w.title} up`}><ArrowUp className="size-3.5" /></Button>
                      <Button variant="ghost" mode="icon" size="sm" disabled={i === draft.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${w.title} down`}><ArrowDown className="size-3.5" /></Button>
                      <Button variant="ghost" mode="icon" size="sm" onClick={() => setDraft(draft.filter((d) => d.widget !== item.widget))} aria-label={`Remove ${w.title}`}><X className="size-3.5" /></Button>
                    </div>
                  </div>
                </SortableItem>
              );
            })}
          </Sortable>
        </div>

        <div className="flex flex-col gap-5 min-w-0">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="cust-preset" className="text-sm font-medium">Start from a preset</label>
            <div className="flex gap-2">
              <Select value={presetKey} onValueChange={onApplyPreset}>
                <SelectTrigger id="cust-preset" className="flex-1 min-w-0"><SelectValue /></SelectTrigger>
                <SelectContent>{PRESETS.map((p) => <SelectItem key={p.key} value={p.key}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
              <Button variant="outline" size="sm" className="h-8.5 shrink-0" onClick={() => onApplyPreset(presetKey)} aria-label="Reset widgets to the selected preset"><RotateCcw className="size-3.5" />Reset</Button>
            </div>
            <p className="text-xs text-muted-foreground">{PRESETS.find((p) => p.key === presetKey)?.description}</p>
          </div>
          {available.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Add widgets</h3>
              <ul className="flex flex-col gap-1.5 max-h-80 overflow-y-auto pe-1">
                {available.map((w) => (
                  <li key={w.key} className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[0.8125rem] font-medium truncate">{w.title}</div>
                      <div className="text-[0.6875rem] text-muted-foreground truncate">{w.description}</div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setDraft([...draft, { widget: w.key, size: w.defaultSize }])} aria-label={`Add ${w.title}`}><Plus className="size-3.5" />Add</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Widgets for modules you cannot view are not offered. Key indicators are always shown at the top.</p>
        </div>
      </div>
      <footer className="px-4 sm:px-5 py-3 border-t border-border sm:hidden">{actions}</footer>
    </section>
  );
}
