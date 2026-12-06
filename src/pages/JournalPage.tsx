import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  Bell,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Heart,
  Lock,
  Merge,
  Moon,
  Plus,
  Scissors,
  Search,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  APP_CATEGORIES,
  CATEGORY_COLORS,
  type JournalEntry,
  type MoodType,
} from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label, NativeSelect, Textarea } from '@/components/ui/input';
import { api } from '@/lib/backend';
import {
  useInvalidateRegain,
  useProjectsQuery,
  useSettingsQuery,
  useSubjectsQuery,
} from '@/lib/queries';
import {
  cn,
  formatMinutes,
  formatReadableDate,
  getUtcDateString,
  hhmmToMinutes,
  minutesToHhmm,
  shiftDate,
} from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const MOODS: { value: MoodType; label: string }[] = [
  { value: 'focused', label: 'Focused' },
  { value: 'energized', label: 'Energized' },
  { value: 'calm', label: 'Calm' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'tired', label: 'Tired' },
  { value: 'stressed', label: 'Stressed' },
];

const entrySchema = z
  .object({
    entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start_time: z.string().regex(/^\d{2}:\d{2}$/),
    end_time: z.string().regex(/^\d{2}:\d{2}$/),
    title: z.string().trim().min(1, 'Activity title is required').max(140),
    description: z.string().max(1500).optional(),
    notes: z.string().max(1500).optional(),
    category: z.string().min(1),
    subject_id: z.string().optional(),
    project_id: z.string().optional(),
    mood: z.string().optional(),
    tagsText: z.string().optional(),
    exclude_from_ai: z.boolean(),
  })
  .refine((v) => hhmmToMinutes(v.end_time) > hhmmToMinutes(v.start_time), {
    message: 'End time must be after start time',
    path: ['end_time'],
  });

type EntryFormValues = z.infer<typeof entrySchema>;

export function JournalPage() {
  const today = getUtcDateString();
  const [date, setDate] = useState(today);
  const [tab, setTab] = useState('timeline');
  const [calMonth, setCalMonth] = useState(today.slice(0, 7));

  const { data: settings } = useSettingsQuery();
  const { data: subjects = [] } = useSubjectsQuery();
  const { data: projects = [] } = useProjectsQuery();
  const invalidate = useInvalidateRegain();
  const qc = useQueryClient();
  const handleReward = useAppStore((s) => s.handleRewardOutcome);

  const { data: entries = [] } = useQuery({
    queryKey: ['journal', date],
    queryFn: () => api.listJournalEntries(date),
  });

  const { data: reflection } = useQuery({
    queryKey: ['reflection', date],
    queryFn: () => api.getDailyReflection(date),
  });

  const { data: calDays = [] } = useQuery({
    queryKey: ['journal', 'calendar', calMonth],
    queryFn: () => api.getJournalCalendar(calMonth),
  });

  // Search archive state
  const [searchQ, setSearchQ] = useState('');
  const [searchCat, setSearchCat] = useState('');
  const [searchSource, setSearchSource] = useState('');
  const { data: archiveEntries = [] } = useQuery({
    queryKey: ['journal', 'search', searchQ, searchCat, searchSource],
    queryFn: () =>
      api.searchJournalEntries({
        query: searchQ,
        category: searchCat || null,
        source: searchSource || null,
      }),
    enabled: tab === 'archive',
  });

  // Create / Edit Entry Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<JournalEntry | null>(null);

  // Split Modal
  const [splitTarget, setSplitTarget] = useState<JournalEntry | null>(null);
  const [splitTime, setSplitTime] = useState('');
  const [splitTitle, setSplitTitle] = useState('');

  // Inline note editing
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [inlineNote, setInlineNote] = useState('');

  // End-of-day reflection state
  const [accomplished, setAccomplished] = useState('');
  const [wentWell, setWentWell] = useState('');
  const [distractedMe, setDistractedMe] = useState('');
  const [improveTomorrow, setImproveTomorrow] = useState('');
  const [moodRating, setMoodRating] = useState<number>(0);
  const [isRestDay, setIsRestDay] = useState(false);
  const [reflExcludeAi, setReflExcludeAi] = useState(false);
  const [savingRefl, setSavingRefl] = useState(false);

  useEffect(() => {
    setAccomplished(reflection?.accomplished ?? '');
    setWentWell(reflection?.went_well ?? '');
    setDistractedMe(reflection?.distracted_me ?? '');
    setImproveTomorrow(reflection?.improve_tomorrow ?? '');
    setMoodRating(reflection?.mood_rating ?? 0);
    setIsRestDay(Boolean(reflection?.is_rest_day));
    setReflExcludeAi(Boolean(reflection?.exclude_from_ai));
  }, [reflection, date]);

  const form = useForm<EntryFormValues>({
    resolver: zodResolver(entrySchema),
    defaultValues: {
      entry_date: date,
      start_time: '09:00',
      end_time: '10:00',
      title: '',
      description: '',
      notes: '',
      category: 'JEE Study',
      subject_id: '',
      project_id: '',
      mood: '',
      tagsText: '',
      exclude_from_ai: false,
    },
  });

  const openCreate = () => {
    setEditing(null);
    const lastEnd = entries.length > 0 ? entries[entries.length - 1].end_minute : 9 * 60;
    const sm = Math.min(23 * 60, lastEnd);
    const em = Math.min(24 * 60, sm + 60);
    form.reset({
      entry_date: date,
      start_time: minutesToHhmm(sm),
      end_time: minutesToHhmm(em),
      title: '',
      description: '',
      notes: '',
      category: 'JEE Study',
      subject_id: '',
      project_id: '',
      mood: '',
      tagsText: '',
      exclude_from_ai: false,
    });
    setModalOpen(true);
  };

  const openEdit = (entry: JournalEntry) => {
    setEditing(entry);
    form.reset({
      entry_date: entry.entry_date,
      start_time: entry.start_time,
      end_time: entry.end_time,
      title: entry.title,
      description: entry.description ?? '',
      notes: entry.notes ?? '',
      category: entry.category,
      subject_id: entry.subject_id ?? '',
      project_id: entry.project_id ?? '',
      mood: entry.mood ?? '',
      tagsText: entry.tags.join(', '),
      exclude_from_ai: Boolean(entry.exclude_from_ai),
    });
    setModalOpen(true);
  };

  const submitEntry = form.handleSubmit(async (vals) => {
    try {
      const tags = (vals.tagsText ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const payload = {
        entry_date: vals.entry_date,
        start_time: vals.start_time,
        end_time: vals.end_time,
        title: vals.title,
        description: vals.description ?? '',
        notes: vals.notes ?? '',
        category: vals.category,
        subject_id: vals.subject_id || null,
        project_id: vals.project_id || null,
        mood: vals.mood || null,
        tags,
        exclude_from_ai: vals.exclude_from_ai,
      };
      if (editing) {
        await api.updateJournalEntry({ id: editing.id, ...payload });
        toast.success('Journal entry updated');
      } else {
        const res = await api.createJournalEntry(payload);
        handleReward(res.reward, 'Journal entry saved');
      }
      setModalOpen(false);
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save entry');
    }
  });

  const handleMerge = async (first: JournalEntry, second: JournalEntry) => {
    try {
      await api.mergeJournalEntries(first.id, second.id);
      invalidate();
      toast.success(`Merged "${first.title}" and "${second.title}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Merge failed');
    }
  };

  const handleSplit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!splitTarget) return;
    try {
      await api.splitJournalEntry(splitTarget.id, splitTime, splitTitle.trim() || undefined);
      setSplitTarget(null);
      invalidate();
      toast.success('Entry split into two blocks');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Split failed');
    }
  };

  const saveReflection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRefl(true);
    try {
      const res = await api.saveDailyReflection({
        reflection_date: date,
        accomplished,
        went_well: wentWell,
        distracted_me: distractedMe,
        improve_tomorrow: improveTomorrow,
        mood_rating: moodRating > 0 ? moodRating : null,
        is_rest_day: isRestDay,
        exclude_from_ai: reflExcludeAi,
      });
      handleReward(res.reward, isRestDay ? 'Rest day & reflection saved' : 'Daily reflection saved');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save reflection');
    } finally {
      setSavingRefl(false);
    }
  };

  const toggleHourlyReminder = async (enabled: boolean) => {
    await api.updateSettings({ 'notifications.hourlyJournalReminder': enabled });
    qc.invalidateQueries({ queryKey: ['settings'] });
    toast.success(enabled ? 'Optional hourly journal reminders enabled' : 'Hourly reminders turned off');
  };

  // Totals
  const manualMin = entries
    .filter((e) => e.source === 'manual')
    .reduce((a, e) => a + (e.end_minute - e.start_minute), 0);
  const autoMin = entries
    .filter((e) => e.source !== 'manual')
    .reduce((a, e) => a + (e.end_minute - e.start_minute), 0);

  // Calendar grid cells
  const calendarGrid = useMemo(() => {
    const [y, m] = calMonth.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const startPad = first.getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const map = new Map(calDays.map((d) => [d.date, d]));
    const cells: ({ date: string; day: number; info?: (typeof calDays)[number] } | null)[] = [];
    for (let i = 0; i < startPad; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${calMonth}-${String(d).padStart(2, '0')}`;
      cells.push({ date: iso, day: d, info: map.get(iso) });
    }
    return cells;
  }, [calMonth, calDays]);

  const shiftMonth = (delta: number) => {
    const [y, m] = calMonth.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
    setCalMonth(dt.toISOString().slice(0, 7));
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Button size="icon-sm" variant="secondary" onClick={() => setDate(shiftDate(date, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="sm" variant={date === today ? 'subtle' : 'secondary'} onClick={() => setDate(today)}>
            Today
          </Button>
          <Button size="icon-sm" variant="secondary" onClick={() => setDate(shiftDate(date, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="h-8 w-[142px] font-mono text-[12px]"
          />
          <span className="hidden md:inline text-[12.5px] text-muted-foreground ml-1">
            {formatReadableDate(date)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 text-[11.5px] text-muted-foreground">
            <Bell className="h-3.5 w-3.5" />
            <span>Hourly ping</span>
            <Switch
              checked={Boolean(settings?.['notifications.hourlyJournalReminder'])}
              onCheckedChange={(v) => void toggleHourlyReminder(v)}
            />
          </label>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> Log Activity
          </Button>
        </div>
      </div>

      {/* 24-Hour Horizontal Ribbon (Hackatime-inspired visual coverage bar) */}
      <Card>
        <CardContent className="p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex items-center gap-3">
              <span className="font-medium text-foreground">
                Logged coverage:{' '}
                <span className="font-mono text-primary tabular-nums">
                  {formatMinutes(manualMin + autoMin)}
                </span>
              </span>
              <span className="text-muted-foreground font-mono text-[11px] tabular-nums">
                Manual: {formatMinutes(manualMin)} · Auto-tracked: {formatMinutes(autoMin)}
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Manual
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-sky-400 bg-sky-400/35" /> Auto-tracked
              </span>
            </div>
          </div>
          <div className="relative h-6 w-full overflow-hidden rounded-md border border-border bg-surface-recessed">
            {[6, 12, 18].map((h) => (
              <div
                key={h}
                className="absolute top-0 bottom-0 w-px bg-border/80"
                style={{ left: `${(h / 24) * 100}%` }}
              />
            ))}
            {entries.map((e) => {
              const left = (e.start_minute / 1440) * 100;
              const width = Math.max(0.6, ((e.end_minute - e.start_minute) / 1440) * 100);
              const isAuto = e.source !== 'manual';
              const color = CATEGORY_COLORS[e.category] ?? '#2DD4BF';
              return (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => openEdit(e)}
                  title={`${e.start_time}–${e.end_time} · ${e.title} (${isAuto ? 'Auto' : 'Manual'})`}
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                    backgroundColor: isAuto ? 'rgba(56, 189, 248, 0.35)' : color,
                  }}
                  className={cn(
                    'absolute top-0.5 bottom-0.5 rounded-[3px] transition-transform hover:brightness-110',
                    isAuto && 'border border-dashed border-sky-300',
                  )}
                />
              );
            })}
          </div>
          <div className="flex justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>24:00</span>
          </div>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="timeline">
            <BookOpen className="h-3.5 w-3.5" /> Timeline ({entries.length})
          </TabsTrigger>
          <TabsTrigger value="reflection">
            <Moon className="h-3.5 w-3.5" /> Daily Reflection
          </TabsTrigger>
          <TabsTrigger value="calendar">
            <Calendar className="h-3.5 w-3.5" /> Calendar
          </TabsTrigger>
          <TabsTrigger value="archive">
            <Search className="h-3.5 w-3.5" /> Archive
          </TabsTrigger>
        </TabsList>

        {/* TIMELINE TAB */}
        <TabsContent value="timeline">
          {entries.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={`No journal blocks for ${date}`}
              description="You never have to log every hour. Record meaningful study, project, or rest blocks manually—or let completed focus sessions auto-log here."
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" /> Add First Entry
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry, idx) => {
                const next = entries[idx + 1];
                const isAuto = entry.source !== 'manual';
                const color = CATEGORY_COLORS[entry.category] ?? '#2DD4BF';
                const duration = entry.end_minute - entry.start_minute;
                const isExpanded = expandedId === entry.id;
                return (
                  <div key={entry.id} className="space-y-1.5">
                    <div
                      style={{ borderLeftColor: color }}
                      className={cn(
                        'rounded-lg border border-l-[3px] p-3.5 transition-colors',
                        isAuto
                          ? 'border-dashed border-sky-500/35 bg-sky-500/[0.03]'
                          : 'border-border bg-surface',
                      )}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[12px] font-medium text-primary tabular-nums">
                              {entry.start_time} – {entry.end_time}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                              ({formatMinutes(duration)})
                            </span>
                            <Badge variant={isAuto ? 'auto' : 'secondary'}>
                              {entry.source === 'auto_focus'
                                ? 'Auto · Focus'
                                : entry.source === 'auto_tracker'
                                  ? 'Auto · Tracker'
                                  : 'Manual'}
                            </Badge>
                            <Badge variant="outline">{entry.category}</Badge>
                            {entry.subject_name && <Badge variant="outline">{entry.subject_name}</Badge>}
                            {entry.project_name && <Badge variant="outline">{entry.project_name}</Badge>}
                            {entry.mood && (
                              <Badge variant="secondary" className="capitalize">
                                {entry.mood}
                              </Badge>
                            )}
                            {Boolean(entry.exclude_from_ai) && (
                              <Badge variant="outline" className="gap-1 text-amber-400 border-amber-500/30">
                                <Lock className="h-2.5 w-2.5" /> Excluded from AI
                              </Badge>
                            )}
                          </div>
                          <h4 className="text-[14px] font-medium text-foreground">{entry.title}</h4>
                          {entry.description && (
                            <p className="text-[12.5px] text-muted-foreground whitespace-pre-line">
                              {entry.description}
                            </p>
                          )}
                          {entry.notes && !isExpanded && (
                            <p className="rounded bg-surface-recessed/70 border border-border/60 px-2.5 py-1.5 text-[12px] text-foreground/85 whitespace-pre-line">
                              Note: {entry.notes}
                            </p>
                          )}
                          {entry.tags.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              <Tag className="h-3 w-3 text-muted-foreground" />
                              {entry.tags.map((tg) => (
                                <span
                                  key={tg}
                                  className="rounded bg-surface-recessed px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                                >
                                  #{tg}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (isExpanded) {
                                setExpandedId(null);
                              } else {
                                setExpandedId(entry.id);
                                setInlineNote(entry.notes ?? '');
                              }
                            }}
                          >
                            Note
                          </Button>
                          {duration >= 10 && (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="Split entry"
                              onClick={() => {
                                setSplitTarget(entry);
                                setSplitTime(
                                  minutesToHhmm(Math.floor((entry.start_minute + entry.end_minute) / 2)),
                                );
                                setSplitTitle(`${entry.title} (Part 2)`);
                              }}
                            >
                              <Scissors className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            title={entry.exclude_from_ai ? 'Allow AI access' : 'Exclude from AI'}
                            onClick={async () => {
                              await api.updateJournalEntry({
                                id: entry.id,
                                exclude_from_ai: !entry.exclude_from_ai,
                              });
                              invalidate();
                              toast.success(
                                entry.exclude_from_ai
                                  ? 'Entry included in authorized AI context'
                                  : 'Entry marked private (excluded from AI)',
                              );
                            }}
                          >
                            <Lock
                              className={cn(
                                'h-3.5 w-3.5',
                                entry.exclude_from_ai ? 'text-amber-400' : 'text-muted-foreground',
                              )}
                            />
                          </Button>
                          <Button size="icon-sm" variant="ghost" title="Edit" onClick={() => openEdit(entry)}>
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            title="Delete"
                            onClick={async () => {
                              await api.deleteJournalEntry(entry.id);
                              invalidate();
                              toast.success('Journal entry deleted');
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
                          <Textarea
                            value={inlineNote}
                            onChange={(e) => setInlineNote(e.target.value)}
                            placeholder="Attach extra thoughts, formulas, or follow-ups to this block..."
                            className="min-h-[64px]"
                          />
                          <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setExpandedId(null)}>
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              onClick={async () => {
                                await api.updateJournalEntry({ id: entry.id, notes: inlineNote });
                                setExpandedId(null);
                                invalidate();
                                toast.success('Note saved');
                              }}
                            >
                              Save Note
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>

                    {next && (
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => void handleMerge(entry, next)}
                          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-surface-recessed px-2.5 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                        >
                          <Merge className="h-2.5 w-2.5" /> Merge adjacent blocks
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* END-OF-DAY REFLECTION TAB */}
        <TabsContent value="reflection">
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-primary" /> End-of-Day Reflection · {date}
                </CardTitle>
                <CardDescription>
                  Close out the day calmly. Completing a reflection awards +{settings?.['gamification.xpDailyReflection'] ?? 15} XP once per day.
                </CardDescription>
              </div>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Heart className={cn('h-3.5 w-3.5', isRestDay && 'text-primary')} />
                  Rest day
                  <Switch checked={isRestDay} onCheckedChange={setIsRestDay} />
                </label>
                <label className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Lock className={cn('h-3.5 w-3.5', reflExcludeAi && 'text-amber-400')} />
                  Private
                  <Switch checked={reflExcludeAi} onCheckedChange={setReflExcludeAi} />
                </label>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void saveReflection(e)} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>What did I accomplish?</Label>
                    <Textarea
                      value={accomplished}
                      onChange={(e) => setAccomplished(e.target.value)}
                      placeholder="Concrete topics completed, problems solved, commits shipped..."
                      className="min-h-[110px]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>What went well?</Label>
                    <Textarea
                      value={wentWell}
                      onChange={(e) => setWentWell(e.target.value)}
                      placeholder="Energy rhythms, environment choices, moments of smooth focus..."
                      className="min-h-[110px]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>What distracted me?</Label>
                    <Textarea
                      value={distractedMe}
                      onChange={(e) => setDistractedMe(e.target.value)}
                      placeholder="Specific apps, fatigue windows, unclear task scope..."
                      className="min-h-[110px]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>What should I improve tomorrow?</Label>
                    <Textarea
                      value={improveTomorrow}
                      onChange={(e) => setImproveTomorrow(e.target.value)}
                      placeholder="One or two realistic adjustments for tomorrow..."
                      className="min-h-[110px]"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-muted-foreground">Overall energy / mood:</span>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setMoodRating(moodRating === n ? 0 : n)}
                        className={cn(
                          'h-7 w-7 rounded-md border font-mono text-[12px] transition-colors',
                          moodRating === n
                            ? 'border-primary bg-primary/18 text-primary font-semibold'
                            : 'border-border bg-surface-recessed text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                  <Button type="submit" disabled={savingRefl}>
                    {savingRefl ? 'Saving...' : 'Save Reflection'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* CALENDAR TAB */}
        <TabsContent value="calendar">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Button size="icon-sm" variant="secondary" onClick={() => shiftMonth(-1)}>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <CardTitle className="font-mono">{calMonth}</CardTitle>
                <Button size="icon-sm" variant="secondary" onClick={() => shiftMonth(1)}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              <CardDescription>Click any date to inspect or edit its timeline</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-muted-foreground mb-2">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {calendarGrid.map((cell, i) => {
                  if (!cell) return <div key={`empty-${i}`} className="h-20" />;
                  const info = cell.info;
                  const active = cell.date === date;
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => {
                        setDate(cell.date);
                        setTab('timeline');
                      }}
                      className={cn(
                        'flex h-20 flex-col justify-between rounded-md border p-2 text-left transition-colors',
                        active
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-surface-recessed/40 hover:border-border-strong',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            'font-mono text-[12px] tabular-nums',
                            cell.date === today ? 'font-semibold text-primary' : 'text-foreground',
                          )}
                        >
                          {cell.day}
                        </span>
                        <div className="flex items-center gap-1">
                          {info?.is_rest_day && <Heart className="h-2.5 w-2.5 text-primary" />}
                          {info?.has_reflection && (
                            <span className="h-1.5 w-1.5 rounded-full bg-primary" title="Reflection saved" />
                          )}
                        </div>
                      </div>
                      {info && info.entry_count > 0 ? (
                        <div className="space-y-0.5">
                          <p className="font-mono text-[10.5px] font-medium text-primary tabular-nums">
                            {formatMinutes(info.total_minutes)}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {info.entry_count} log{info.entry_count === 1 ? '' : 's'}
                          </p>
                        </div>
                      ) : (
                        <span className="text-[10px] text-muted-foreground/45">—</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* SEARCHABLE ARCHIVE TAB */}
        <TabsContent value="archive" className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <div className="relative sm:col-span-6">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="Search title, description, notes, or tags..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
              />
            </div>
            <NativeSelect
              className="sm:col-span-3"
              value={searchCat}
              onChange={(e) => setSearchCat(e.target.value)}
            >
              <option value="">All categories</option>
              {APP_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </NativeSelect>
            <NativeSelect
              className="sm:col-span-3"
              value={searchSource}
              onChange={(e) => setSearchSource(e.target.value)}
            >
              <option value="">Manual & Auto</option>
              <option value="manual">Manual only</option>
              <option value="auto_focus">Auto · Focus</option>
              <option value="auto_tracker">Auto · Tracker</option>
            </NativeSelect>
          </div>

          {archiveEntries.length === 0 ? (
            <EmptyState
              compact
              icon={Search}
              title="No matching journal records"
              description="Adjust your filters or log activity blocks on the Timeline tab."
            />
          ) : (
            <Card>
              <CardContent className="p-0 divide-y divide-border/70">
                {archiveEntries.map((e) => (
                  <div
                    key={e.id}
                    className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between hover:bg-surface-hover/35"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-primary tabular-nums">
                          {e.entry_date} · {e.start_time}–{e.end_time}
                        </span>
                        <Badge variant={e.source === 'manual' ? 'secondary' : 'auto'}>
                          {e.source === 'manual' ? 'Manual' : 'Auto'}
                        </Badge>
                        <Badge variant="outline">{e.category}</Badge>
                      </div>
                      <p className="mt-0.5 text-[13px] font-medium text-foreground">{e.title}</p>
                      {e.description && (
                        <p className="text-[12px] text-muted-foreground line-clamp-2">{e.description}</p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0"
                      onClick={() => {
                        setDate(e.entry_date);
                        setTab('timeline');
                      }}
                    >
                      Open Day
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* Create / Edit Entry Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Journal Entry' : 'Log Hourly Activity'}</DialogTitle>
            <DialogDescription>
              Saved directly to local SQLite. You can exclude sensitive entries from Anusasanam AI anytime.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitEntry(e)} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" {...form.register('entry_date')} className="font-mono text-[12px]" />
              </div>
              <div className="space-y-1">
                <Label>Start</Label>
                <Input type="time" {...form.register('start_time')} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>End</Label>
                <Input type="time" {...form.register('end_time')} className="font-mono" />
              </div>
            </div>
            {form.formState.errors.end_time && (
              <p className="text-[11px] text-destructive">{form.formState.errors.end_time.message}</p>
            )}

            <div className="space-y-1">
              <Label>Activity Title</Label>
              <Input {...form.register('title')} placeholder="e.g. Solved JEE Advanced integration sheet" />
              {form.formState.errors.title && (
                <p className="text-[11px] text-destructive">{form.formState.errors.title.message}</p>
              )}
            </div>

            <div className="space-y-1">
              <Label>Detailed Description</Label>
              <Textarea {...form.register('description')} placeholder="What actually happened during this block?" />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Category</Label>
                <NativeSelect {...form.register('category')}>
                  {APP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label>Mood (optional)</Label>
                <NativeSelect {...form.register('mood')}>
                  <option value="">None</option>
                  {MOODS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </NativeSelect>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Subject</Label>
                <NativeSelect {...form.register('subject_id')}>
                  <option value="">None</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label>Project</Label>
                <NativeSelect {...form.register('project_id')}>
                  <option value="">None</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </NativeSelect>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Tags (comma-separated)</Label>
              <Input {...form.register('tagsText')} placeholder="calculus, pyq, deep-work" />
            </div>

            <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <Switch
                checked={form.watch('exclude_from_ai')}
                onCheckedChange={(v) => form.setValue('exclude_from_ai', v)}
              />
              Exclude this entry from Anusasanam AI analysis
            </label>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">{editing ? 'Update Entry' : 'Save Entry'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Split Entry Dialog */}
      <Dialog open={Boolean(splitTarget)} onOpenChange={(o) => !o && setSplitTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Split Journal Entry</DialogTitle>
            <DialogDescription>
              Split “{splitTarget?.title}” ({splitTarget?.start_time}–{splitTarget?.end_time}) into two contiguous entries.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSplit(e)} className="space-y-3">
            <div className="space-y-1">
              <Label>Split Time (HH:MM)</Label>
              <Input type="time" value={splitTime} onChange={(e) => setSplitTime(e.target.value)} className="font-mono" />
            </div>
            <div className="space-y-1">
              <Label>Second Entry Title</Label>
              <Input value={splitTitle} onChange={(e) => setSplitTitle(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setSplitTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Split Entry</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
