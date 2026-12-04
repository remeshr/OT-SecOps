import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ALL_MODULES } from '@/config/navigation';
import { get } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';

interface SearchGroup { type: string; label: string; items: { id: string; ref: string; title: string; sub?: string; badge?: string; href: string }[] }

/** Global search across authorised assets, vulnerabilities, incidents, alerts, patches, risks, tasks and reports. */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  const navigate = useNavigate();
  const { can } = useAuth();
  useEffect(() => { const t = setTimeout(() => setDebounced(term.trim()), 220); return () => clearTimeout(t); }, [term]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName) && !(e.target as HTMLElement)?.isContentEditable)) {
        e.preventDefault(); setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const results = useQuery({ queryKey: ['search', debounced], queryFn: () => get<{ groups: SearchGroup[] }>('/search', { q: debounced }), enabled: debounced.length >= 2, staleTime: 15_000 });
  const pages = ALL_MODULES.filter((m) => can(m.perm)).flatMap((m) => m.children.map((c) => ({ ...c, module: m.title, icon: m.icon })))
    .filter((p) => term.length > 0 && (p.title.toLowerCase().includes(term.toLowerCase()) || p.module.toLowerCase().includes(term.toLowerCase()))).slice(0, 6);
  const go = (href: string) => { setOpen(false); setTerm(''); navigate(href); };
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} className="hidden lg:inline-flex h-8.5 w-48 xl:w-60 2xl:w-72 justify-start gap-2 text-muted-foreground font-normal bg-background" aria-label="Search (Ctrl+K)">
        <Search className="size-4" /><span className="flex-1 min-w-0 truncate text-left">Search assets, vulns, incidents…</span><Kbd className="shrink-0">Ctrl K</Kbd>
      </Button>
      <Button variant="ghost" mode="icon" shape="circle" className="lg:hidden hover:[&_svg]:text-primary" onClick={() => setOpen(true)} aria-label="Search"><Search className="size-4.5" /></Button>
      <CommandDialog open={open} onOpenChange={setOpen} shouldFilter={false} className="max-w-[calc(100vw-1rem)] sm:max-w-2xl top-[calc(env(safe-area-inset-top)+0.5rem)] translate-y-0 sm:top-[12vh]">
        <CommandInput placeholder="Search by name, ID, IP, CVE/identifier, title…" value={term} onValueChange={setTerm} />
        <CommandList className="max-h-[50dvh] sm:max-h-[60vh] overscroll-contain">
          {debounced.length < 2 && !pages.length && <div className="px-4 py-8 text-center text-sm text-muted-foreground">Type at least two characters. Results only include records you are authorised to see.</div>}
          {debounced.length >= 2 && !results.isLoading && !results.data?.groups.length && !pages.length && <CommandEmpty>No matching records.</CommandEmpty>}
          {pages.length > 0 && (
            <CommandGroup heading="Pages">
              {pages.map((p) => (
                <CommandItem key={p.path} value={`page:${p.path}`} onSelect={() => go(p.path)}>
                  <p.icon className="size-4 text-muted-foreground" /><span>{p.title}</span><span className="ms-auto text-xs text-muted-foreground">{p.module}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {results.data?.groups.map((g, i) => (
            <div key={g.type}>
              {(i > 0 || pages.length > 0) && <CommandSeparator />}
              <CommandGroup heading={g.label}>
                {g.items.map((it) => (
                  <CommandItem key={it.id} value={`${g.type}:${it.id}`} onSelect={() => go(it.href)} className="gap-3">
                    <span className="font-mono text-[0.6875rem] text-muted-foreground w-20 shrink-0">{it.ref}</span>
                    <span className="flex flex-col min-w-0 flex-1"><span className="truncate">{it.title}</span>{it.sub && <span className="text-xs text-muted-foreground truncate">{it.sub}</span>}</span>
                    {it.badge && (/^(critical|high|medium|low|info|p[1-4])$/.test(it.badge) ? <SeverityBadge value={it.badge} /> : <StatusBadge value={it.badge} />)}
                    <ArrowRight className="size-3.5 text-muted-foreground" />
                  </CommandItem>
                ))}
              </CommandGroup>
            </div>
          ))}
        </CommandList>
        <div className="hidden [@media(pointer:fine)]:flex items-center gap-3 border-t border-border px-3 py-2 text-[0.6875rem] text-muted-foreground">
          <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> navigate</span><span><Kbd>Enter</Kbd> open</span><span><Kbd>Esc</Kbd> close</span>
        </div>
      </CommandDialog>
    </>
  );
}
