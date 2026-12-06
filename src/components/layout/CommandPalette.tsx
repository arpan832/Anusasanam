import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Award,
  BarChart3,
  BookOpen,
  CalendarClock,
  Code2,
  DatabaseBackup,
  FolderKanban,
  Heart,
  LayoutDashboard,
  Moon,
  Play,
  Search,
  Settings,
  Sparkles,
  Sun,
  Timer,
} from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Kbd } from '@/components/ui/empty-state';
import { api } from '@/lib/backend';
import { useInvalidateRegain, useSettingsQuery } from '@/lib/queries';
import { cn, getUtcDateString } from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

interface PaletteItem {
  id: string;
  group: 'Navigation' | 'Actions' | 'Appearance & Data';
  label: string;
  hint?: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void | Promise<void>;
}

export function CommandPalette() {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setSection = useAppStore((s) => s.setActiveSection);
  const setAnalyticsTab = useAppStore((s) => s.setAnalyticsTab);
  const launchFocusWith = useAppStore((s) => s.launchFocusWith);
  const handleReward = useAppStore((s) => s.handleRewardOutcome);
  const { data: settings } = useSettingsQuery();
  const qc = useQueryClient();
  const invalidate = useInvalidateRegain();

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  const items = useMemo<PaletteItem[]>(
    () => [
      { id: 'nav-overview', group: 'Navigation', label: 'Go to Overview', shortcut: 'Ctrl+1', icon: LayoutDashboard, run: () => setSection('overview') },
      { id: 'nav-focus', group: 'Navigation', label: 'Go to Focus Engine', shortcut: 'Ctrl+2', icon: Timer, run: () => setSection('focus') },
      { id: 'nav-routine', group: 'Navigation', label: 'Go to Routine Builder', shortcut: 'Ctrl+3', icon: CalendarClock, run: () => setSection('routine') },
      { id: 'nav-journal', group: 'Navigation', label: 'Go to Hourly Journal', shortcut: 'Ctrl+4', icon: BookOpen, run: () => setSection('journal') },
      { id: 'nav-analytics', group: 'Navigation', label: 'Go to Analytics', shortcut: 'Ctrl+5', icon: BarChart3, run: () => { setAnalyticsTab('overview'); setSection('analytics'); } },
      { id: 'nav-coding', group: 'Navigation', label: 'Open Coding Activity (Hackatime / WakaTime / GitHub)', icon: Code2, run: () => { setAnalyticsTab('coding'); setSection('analytics'); } },
      { id: 'nav-projects', group: 'Navigation', label: 'Go to Projects', shortcut: 'Ctrl+6', icon: FolderKanban, run: () => setSection('projects') },
      { id: 'nav-achievements', group: 'Navigation', label: 'Go to Achievements & Quests', shortcut: 'Ctrl+7', icon: Award, run: () => setSection('achievements') },
      { id: 'nav-ai', group: 'Navigation', label: 'Go to Anusasanam AI Analyst', shortcut: 'Ctrl+8', icon: Sparkles, run: () => setSection('ai') },
      { id: 'nav-settings', group: 'Navigation', label: 'Go to Settings', shortcut: 'Ctrl+9', icon: Settings, run: () => setSection('settings') },

      {
        id: 'act-focus-45',
        group: 'Actions',
        label: 'Prepare 45m Countdown Focus Session',
        hint: 'Opens Focus with 45m preset',
        icon: Play,
        run: () => launchFocusWith({ mode: 'countdown', durationMin: 45 }),
      },
      {
        id: 'act-focus-sw',
        group: 'Actions',
        label: 'Prepare Open Stopwatch Session',
        hint: 'Track deep work freely',
        icon: Timer,
        run: () => launchFocusWith({ mode: 'stopwatch' }),
      },
      {
        id: 'act-rest-day',
        group: 'Actions',
        label: 'Mark Today as Intentional Rest Day',
        hint: 'Preserves streak without guilt',
        icon: Heart,
        run: async () => {
          const res = await api.saveDailyReflection({
            reflection_date: getUtcDateString(),
            is_rest_day: true,
          });
          handleReward(res.reward, 'Today marked as a recovery / rest day');
          invalidate();
        },
      },
      {
        id: 'act-ai-daily',
        group: 'Actions',
        label: 'Run Daily Performance Review',
        hint: 'Opens Anusasanam AI',
        icon: Sparkles,
        run: async () => {
          setSection('ai');
          try {
            await api.runAiFeature({ feature_type: 'daily_review' });
            invalidate();
            toast.success('Daily review generated');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to run review');
          }
        },
      },
      {
        id: 'app-theme',
        group: 'Appearance & Data',
        label: settings?.['appearance.theme'] === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme',
        icon: settings?.['appearance.theme'] === 'light' ? Moon : Sun,
        run: async () => {
          const next = settings?.['appearance.theme'] === 'light' ? 'dark' : 'light';
          await api.updateSettings({ 'appearance.theme': next });
          qc.invalidateQueries({ queryKey: ['settings'] });
          toast.success(`Switched to ${next} theme`);
        },
      },
      {
        id: 'app-backup',
        group: 'Appearance & Data',
        label: 'Create SQLite Database Backup Now',
        hint: 'Safe online snapshot',
        icon: DatabaseBackup,
        run: async () => {
          const b = await api.createBackup();
          invalidate();
          toast.success(`Backup saved: ${b.filename}`);
        },
      },
    ],
    [settings, setSection, setAnalyticsTab, launchFocusWith, handleReward, invalidate, qc],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint && i.hint.toLowerCase().includes(q)),
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
    }
  }, [open]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  const execute = async (item: PaletteItem) => {
    setOpen(false);
    try {
      await item.run();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const groups = ['Navigation', 'Actions', 'Appearance & Data'] as const;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose className="p-0 max-w-[540px] overflow-hidden top-[36%]">
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search className="h-4 w-4 text-muted-foreground shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(filtered.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === 'Enter' && filtered[cursor]) {
                e.preventDefault();
                void execute(filtered[cursor]);
              }
            }}
            placeholder="Jump to section or run a command..."
            className="w-full bg-transparent text-[13.5px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <Kbd>Esc</Kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-[12.5px] text-muted-foreground">
              No matching commands for “{query}”.
            </p>
          ) : (
            groups.map((grp) => {
              const groupItems = filtered.filter((i) => i.group === grp);
              if (groupItems.length === 0) return null;
              return (
                <div key={grp} className="mb-1.5 last:mb-0">
                  <p className="px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground/80">
                    {grp}
                  </p>
                  {groupItems.map((item) => {
                    const flatIdx = filtered.indexOf(item);
                    const active = flatIdx === cursor;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setCursor(flatIdx)}
                        onClick={() => void execute(item)}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left transition-colors',
                          active ? 'bg-primary/14 text-foreground' : 'text-foreground/85 hover:bg-surface-hover',
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} />
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium">{item.label}</p>
                            {item.hint && (
                              <p className="truncate text-[11px] text-muted-foreground">{item.hint}</p>
                            )}
                          </div>
                        </div>
                        {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border bg-surface-recessed/60 px-3.5 py-1.5 text-[11px] text-muted-foreground">
          <span>Use ↑↓ to navigate · Enter to run</span>
          <span className="font-mono">Anusasanam Command</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
