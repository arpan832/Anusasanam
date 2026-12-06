import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  CopyPlus,
  Edit3,
  GripVertical,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  APP_CATEGORIES,
  CATEGORY_COLORS,
  type TaskItem,
  type TaskPriority,
  type TaskStatus,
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
  formatShortDate,
  getUtcDateString,
  hhmmToMinutes,
  minutesToHhmm,
  shiftDate,
} from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const taskSchema = z
  .object({
    title: z.string().trim().min(1, 'Task title is required').max(140),
    description: z.string().max(600).optional(),
    scheduled_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    has_time: z.boolean(),
    start_time: z.string(),
    end_time: z.string(),
    category: z.string().min(1),
    subject_id: z.string().optional(),
    project_id: z.string().optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']),
    is_recurring: z.boolean(),
    notes: z.string().max(800).optional(),
  })
  .refine((v) => !v.has_time || hhmmToMinutes(v.end_time) > hhmmToMinutes(v.start_time), {
    message: 'End time must be after start time',
    path: ['end_time'],
  });

type TaskFormValues = z.infer<typeof taskSchema>;

const PRIORITY_BADGE: Record<TaskPriority, 'outline' | 'secondary' | 'warning' | 'destructive'> = {
  low: 'outline',
  medium: 'secondary',
  high: 'warning',
  critical: 'destructive',
};

const HOUR_PX = 52;
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function RoutinePage() {
  const today = getUtcDateString();
  const [date, setDate] = useState(today);
  const { data: settings } = useSettingsQuery();
  const { data: subjects = [] } = useSubjectsQuery();
  const { data: projects = [] } = useProjectsQuery();
  const invalidate = useInvalidateRegain();
  const handleReward = useAppStore((s) => s.handleRewardOutcome);
  const launchFocusWith = useAppStore((s) => s.launchFocusWith);

  const dayStartHour = Math.max(0, Math.min(10, Number(settings?.['routine.dayStartHour'] ?? 6)));
  const dayEndHour = Math.max(18, Math.min(24, Number(settings?.['routine.dayEndHour'] ?? 23)));
  const totalHours = dayEndHour - dayStartHour;

  // Week range (Mon-Sun containing `date`)
  const weekDates = useMemo(() => {
    const [y, m, d] = date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dow = dt.getUTCDay();
    const monOffset = dow === 0 ? -6 : 1 - dow;
    const mon = shiftDate(date, monOffset);
    return Array.from({ length: 7 }, (_, i) => shiftDate(mon, i));
  }, [date]);

  const { data: dayTasks = [] } = useQuery({
    queryKey: ['tasks', date],
    queryFn: () => api.listTasks({ date }),
  });

  const { data: weekTasks = [] } = useQuery({
    queryKey: ['tasks', 'week', weekDates[0], weekDates[6]],
    queryFn: () => api.listTasks({ start_date: weekDates[0], end_date: weekDates[6] }),
  });

  const { data: dayJournal = [] } = useQuery({
    queryKey: ['journal', date],
    queryFn: () => api.listJournalEntries(date),
  });

  const { data: routines = [] } = useQuery({
    queryKey: ['routines'],
    queryFn: api.listRoutines,
  });

  // Task Modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);

  const form = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      title: '',
      description: '',
      scheduled_date: date,
      has_time: true,
      start_time: '09:00',
      end_time: '10:00',
      category: 'JEE Study',
      subject_id: '',
      project_id: '',
      priority: 'medium',
      is_recurring: false,
      notes: '',
    },
  });

  // Drag-and-drop timeline state
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const [dragInfo, setDragInfo] = useState<{
    id: string;
    duration: number;
    previewStart: number;
  } | null>(null);

  // Routine Template Modal
  const [routineModalOpen, setRoutineModalOpen] = useState(false);
  const [routineName, setRoutineName] = useState('');
  const [routineDesc, setRoutineDesc] = useState('');
  const [routineDays, setRoutineDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);

  const [blockRoutineId, setBlockRoutineId] = useState<string | null>(null);
  const [blockTitle, setBlockTitle] = useState('');
  const [blockStart, setBlockStart] = useState('07:00');
  const [blockEnd, setBlockEnd] = useState('08:30');
  const [blockCat, setBlockCat] = useState<string>('JEE Study');
  const [blockSubj, setBlockSubj] = useState('');
  const [blockPrio, setBlockPrio] = useState<TaskPriority>('medium');

  const openCreateTask = (startMin?: number) => {
    setEditingTask(null);
    const sm = startMin ?? 9 * 60;
    form.reset({
      title: '',
      description: '',
      scheduled_date: date,
      has_time: true,
      start_time: minutesToHhmm(sm),
      end_time: minutesToHhmm(Math.min(1440, sm + 60)),
      category: 'JEE Study',
      subject_id: '',
      project_id: '',
      priority: 'medium',
      is_recurring: false,
      notes: '',
    });
    setTaskModalOpen(true);
  };

  const openEditTask = (t: TaskItem) => {
    setEditingTask(t);
    form.reset({
      title: t.title,
      description: t.description ?? '',
      scheduled_date: t.scheduled_date,
      has_time: t.start_minute !== null && t.end_minute !== null,
      start_time: t.start_minute !== null ? minutesToHhmm(t.start_minute) : '09:00',
      end_time: t.end_minute !== null ? minutesToHhmm(t.end_minute) : '10:00',
      category: t.category,
      subject_id: t.subject_id ?? '',
      project_id: t.project_id ?? '',
      priority: t.priority,
      is_recurring: Boolean(t.is_recurring),
      notes: t.notes ?? '',
    });
    setTaskModalOpen(true);
  };

  const submitTask = form.handleSubmit(async (vals) => {
    try {
      const payload = {
        title: vals.title,
        description: vals.description ?? '',
        scheduled_date: vals.scheduled_date,
        start_minute: vals.has_time ? hhmmToMinutes(vals.start_time) : null,
        end_minute: vals.has_time ? hhmmToMinutes(vals.end_time) : null,
        category: vals.category,
        subject_id: vals.subject_id || null,
        project_id: vals.project_id || null,
        priority: vals.priority,
        is_recurring: vals.is_recurring,
        notes: vals.notes ?? '',
      };
      if (editingTask) {
        await api.updateTask({ id: editingTask.id, ...payload });
        toast.success('Task updated');
      } else {
        await api.createTask(payload);
        toast.success('Task scheduled');
      }
      setTaskModalOpen(false);
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save task');
    }
  });

  const setTaskStatus = async (t: TaskItem, status: TaskStatus) => {
    try {
      const res = await api.updateTask({ id: t.id, status });
      if (status === 'completed') handleReward(res.reward, `Completed: ${t.title}`);
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  const removeTask = async (id: string) => {
    try {
      await api.deleteTask(id);
      toast.success('Task deleted');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete task');
    }
  };

  const shiftBlockDuration = async (t: TaskItem, deltaMin: number) => {
    if (t.start_minute === null || t.end_minute === null) return;
    const nextEnd = Math.max(t.start_minute + 15, Math.min(1440, t.end_minute + deltaMin));
    if (nextEnd === t.end_minute) return;
    try {
      await api.updateTask({ id: t.id, start_minute: t.start_minute, end_minute: nextEnd });
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not resize block');
    }
  };

  const rescheduleUnfinished = async () => {
    const nextDay = shiftDate(date, 1);
    try {
      const res = await api.rescheduleMissedTasks({ from_date: date, to_date: nextDay });
      if (res.moved_count === 0) {
        toast.info('No unfinished tasks to reschedule on this day');
      } else {
        toast.success(`Moved ${res.moved_count} unfinished task(s) to ${formatShortDate(nextDay)} — clean slate.`);
        invalidate();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reschedule failed');
    }
  };

  const createRoutineTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routineName.trim()) return;
    try {
      await api.createRoutine({
        name: routineName.trim(),
        description: routineDesc.trim(),
        days_of_week: routineDays,
      });
      setRoutineName('');
      setRoutineDesc('');
      setRoutineModalOpen(false);
      invalidate();
      toast.success('Routine template created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create routine');
    }
  };

  const addBlockToRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockRoutineId || !blockTitle.trim()) return;
    const sm = hhmmToMinutes(blockStart);
    const em = hhmmToMinutes(blockEnd);
    if (em <= sm) {
      toast.error('End time must be after start time');
      return;
    }
    try {
      await api.addRoutineTask({
        routine_id: blockRoutineId,
        title: blockTitle.trim(),
        start_minute: sm,
        end_minute: em,
        category: blockCat,
        subject_id: blockSubj || null,
        priority: blockPrio,
      });
      setBlockTitle('');
      invalidate();
      toast.success('Added recurring block to template');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add block');
    }
  };

  // Summary metrics
  const plannedMin = dayTasks.reduce(
    (sum, t) =>
      t.start_minute !== null && t.end_minute !== null && t.status !== 'rest'
        ? sum + (t.end_minute - t.start_minute)
        : sum,
    0,
  );
  const actualMin = dayJournal.reduce((sum, j) => sum + (j.end_minute - j.start_minute), 0);
  const completedCnt = dayTasks.filter((t) => t.status === 'completed').length;
  const unfinishedCnt = dayTasks.filter((t) => t.status === 'planned' || t.status === 'missed').length;
  const timedTasks = dayTasks.filter((t) => t.start_minute !== null && t.end_minute !== null);
  const untimedTasks = dayTasks.filter((t) => t.start_minute === null || t.end_minute === null);

  const clientYToMinute = (clientY: number) => {
    const el = timelineRef.current;
    if (!el) return dayStartHour * 60;
    const rect = el.getBoundingClientRect();
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const rawMin = dayStartHour * 60 + (relY / HOUR_PX) * 60;
    return Math.round(rawMin / 15) * 15;
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Button size="icon-sm" variant="secondary" onClick={() => setDate(shiftDate(date, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant={date === today ? 'subtle' : 'secondary'}
            onClick={() => setDate(today)}
          >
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

        <div className="flex flex-wrap items-center gap-2">
          {unfinishedCnt > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void rescheduleUnfinished()}
              title="Missed tasks never mean a failed day — smoothly move open blocks to tomorrow"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reschedule Open ({unfinishedCnt}) →
            </Button>
          )}
          <Button size="sm" onClick={() => openCreateTask()}>
            <Plus className="h-3.5 w-3.5" /> New Task
          </Button>
        </div>
      </div>

      {/* Planned vs Actual Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Planned Time</p>
            <p className="mt-1 font-mono text-[19px] font-semibold tabular-nums">
              {formatMinutes(plannedMin)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Actual Recorded</p>
            <p className="mt-1 font-mono text-[19px] font-semibold tabular-nums text-primary">
              {formatMinutes(actualMin)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Tasks Done</p>
            <p className="mt-1 font-mono text-[19px] font-semibold tabular-nums">
              {completedCnt} / {dayTasks.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11.5px] text-muted-foreground">Schedule Adherence</p>
            <p className="mt-1 font-mono text-[19px] font-semibold tabular-nums">
              {plannedMin > 0 ? `${Math.min(200, Math.round((actualMin / plannedMin) * 100))}%` : '—'}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="day" className="space-y-4">
        <TabsList>
          <TabsTrigger value="day">
            <CalendarClock className="h-3.5 w-3.5" /> Day Timeline
          </TabsTrigger>
          <TabsTrigger value="week">
            <CalendarDays className="h-3.5 w-3.5" /> Weekly View
          </TabsTrigger>
          <TabsTrigger value="templates">
            <Repeat className="h-3.5 w-3.5" /> Routine Templates ({routines.length})
          </TabsTrigger>
        </TabsList>

        {/* DAY TIMELINE: Planned (Drag & Drop) vs Actual */}
        <TabsContent value="day">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-8">
              <CardHeader>
                <div>
                  <CardTitle>Planned vs Actual Timeline</CardTitle>
                  <CardDescription>
                    Drag planned blocks vertically to reschedule in 15-minute steps, or click any hour slot to add a block.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-primary/40 border border-primary" /> Planned
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-sky-400/25 border border-dashed border-sky-400" /> Actual Journal
                  </span>
                </div>
              </CardHeader>
              <CardContent className="pt-1">
                <div className="grid grid-cols-[54px_1fr_1fr] gap-2 border-b border-border pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  <span>Time</span>
                  <span>Planned Schedule (Drag)</span>
                  <span>Actual Recorded (Journal / Focus)</span>
                </div>
                <div className="max-h-[600px] overflow-y-auto pr-1 mt-1">
                  <div
                    ref={timelineRef}
                    className="relative grid grid-cols-[54px_1fr_1fr] gap-2 select-none"
                    style={{ height: totalHours * HOUR_PX }}
                    onDragOver={(e) => {
                      if (!dragInfo) return;
                      e.preventDefault();
                      const m = clientYToMinute(e.clientY);
                      const clamped = Math.max(
                        dayStartHour * 60,
                        Math.min(dayEndHour * 60 - dragInfo.duration, m),
                      );
                      if (clamped !== dragInfo.previewStart) {
                        setDragInfo({ ...dragInfo, previewStart: clamped });
                      }
                    }}
                    onDrop={async (e) => {
                      e.preventDefault();
                      if (!dragInfo) return;
                      const info = dragInfo;
                      setDragInfo(null);
                      try {
                        await api.updateTask({
                          id: info.id,
                          start_minute: info.previewStart,
                          end_minute: info.previewStart + info.duration,
                        });
                        invalidate();
                        toast.success(`Rescheduled to ${minutesToHhmm(info.previewStart)}`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Failed to move block');
                      }
                    }}
                  >
                    {/* Hour labels */}
                    <div className="relative">
                      {Array.from({ length: totalHours + 1 }, (_, i) => (
                        <div
                          key={i}
                          className="absolute left-0 font-mono text-[10.5px] text-muted-foreground tabular-nums -translate-y-2"
                          style={{ top: i * HOUR_PX }}
                        >
                          {String(dayStartHour + i).padStart(2, '0')}:00
                        </div>
                      ))}
                    </div>

                    {/* Planned Column */}
                    <div className="relative rounded-md border border-border/70 bg-surface-recessed/35">
                      {Array.from({ length: totalHours }, (_, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => openCreateTask((dayStartHour + i) * 60)}
                          className="block w-full border-b border-border/40 text-left transition-colors hover:bg-primary/[0.04]"
                          style={{ height: HOUR_PX }}
                          title={`Click to add task at ${String(dayStartHour + i).padStart(2, '0')}:00`}
                        />
                      ))}

                      {dragInfo && (
                        <div
                          className="pointer-events-none absolute left-1 right-1 z-20 rounded-md border-2 border-dashed border-primary bg-primary/15 px-2 py-1 font-mono text-[10.5px] text-primary"
                          style={{
                            top: ((dragInfo.previewStart - dayStartHour * 60) / 60) * HOUR_PX,
                            height: Math.max(24, (dragInfo.duration / 60) * HOUR_PX),
                          }}
                        >
                          Drop at {minutesToHhmm(dragInfo.previewStart)}–
                          {minutesToHhmm(dragInfo.previewStart + dragInfo.duration)}
                        </div>
                      )}

                      {timedTasks.map((t) => {
                        const sm = t.start_minute!;
                        const em = t.end_minute!;
                        const top = ((Math.max(sm, dayStartHour * 60) - dayStartHour * 60) / 60) * HOUR_PX;
                        const height = Math.max(28, ((em - sm) / 60) * HOUR_PX - 2);
                        const color = CATEGORY_COLORS[t.category] ?? '#2DD4BF';
                        const done = t.status === 'completed';
                        return (
                          <div
                            key={t.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', t.id);
                              setDragInfo({ id: t.id, duration: em - sm, previewStart: sm });
                            }}
                            onDragEnd={() => setDragInfo(null)}
                            style={{
                              top,
                              height,
                              borderLeftColor: color,
                              backgroundColor: done ? 'hsl(var(--surface-elevated) / 0.7)' : `${color}18`,
                            }}
                            className={cn(
                              'group absolute left-1 right-1 z-10 overflow-hidden rounded-md border border-border/90 border-l-[3px] px-2 py-1 cursor-grab active:cursor-grabbing transition-shadow hover:shadow-desktop',
                              done && 'opacity-65',
                              dragInfo?.id === t.id && 'opacity-30',
                            )}
                          >
                            <div className="flex items-start justify-between gap-1">
                              <div className="flex items-center gap-1 min-w-0">
                                <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground/70" />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void setTaskStatus(t, done ? 'planned' : 'completed');
                                  }}
                                  className="shrink-0"
                                >
                                  {done ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                                  ) : (
                                    <Circle className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground" />
                                  )}
                                </button>
                                <span
                                  className={cn(
                                    'truncate text-[12px] font-medium text-foreground',
                                    done && 'line-through text-muted-foreground',
                                  )}
                                >
                                  {t.title}
                                </span>
                              </div>
                              <div className="hidden group-hover:flex items-center gap-0.5 shrink-0 bg-popover/90 rounded px-0.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void shiftBlockDuration(t, -15);
                                  }}
                                  className="px-1 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                                  title="Shorten 15m"
                                >
                                  -15
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void shiftBlockDuration(t, 15);
                                  }}
                                  className="px-1 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                                  title="Extend 15m"
                                >
                                  +15
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditTask(t);
                                  }}
                                  className="p-0.5 text-muted-foreground hover:text-foreground"
                                  title="Edit task"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                            {height >= 40 && (
                              <p className="mt-0.5 pl-4 font-mono text-[10px] text-muted-foreground tabular-nums truncate">
                                {minutesToHhmm(sm)}–{minutesToHhmm(em)} · {t.category}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Actual Recorded Column */}
                    <div className="relative rounded-md border border-border/70 bg-surface-recessed/25">
                      {Array.from({ length: totalHours }, (_, i) => (
                        <div
                          key={i}
                          className="w-full border-b border-border/35"
                          style={{ height: HOUR_PX }}
                        />
                      ))}
                      {dayJournal.map((j) => {
                        const top =
                          ((Math.max(j.start_minute, dayStartHour * 60) - dayStartHour * 60) / 60) *
                          HOUR_PX;
                        const height = Math.max(24, ((j.end_minute - j.start_minute) / 60) * HOUR_PX - 2);
                        const isAuto = j.source !== 'manual';
                        return (
                          <div
                            key={j.id}
                            style={{ top, height }}
                            className={cn(
                              'absolute left-1 right-1 overflow-hidden rounded-md border px-2 py-1',
                              isAuto
                                ? 'border-dashed border-sky-400/45 bg-sky-500/10'
                                : 'border-primary/35 bg-primary/10',
                            )}
                          >
                            <p className="truncate text-[11.5px] font-medium text-foreground">
                              {j.title}
                            </p>
                            {height >= 36 && (
                              <p className="font-mono text-[10px] text-muted-foreground tabular-nums truncate">
                                {j.start_time}–{j.end_time} · {isAuto ? 'Auto' : 'Manual'}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Right Task List & Untimed Queue */}
            <div className="lg:col-span-4 space-y-4">
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>All Tasks ({dayTasks.length})</CardTitle>
                    <CardDescription>Toggle, edit, focus, or mark missed</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  {dayTasks.length === 0 ? (
                    <EmptyState
                      compact
                      icon={CalendarClock}
                      title="No blocks planned"
                      description="Add a task or click an hour slot on the timeline."
                      action={
                        <Button size="sm" variant="secondary" onClick={() => openCreateTask()}>
                          <Plus className="h-3.5 w-3.5" /> Add Task
                        </Button>
                      }
                    />
                  ) : (
                    <div className="space-y-2 max-h-[460px] overflow-y-auto pr-0.5">
                      {dayTasks.map((t) => {
                        const done = t.status === 'completed';
                        return (
                          <div
                            key={t.id}
                            className="rounded-md border border-border bg-surface-recessed/50 p-2.5 space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => void setTaskStatus(t, done ? 'planned' : 'completed')}
                                className="flex items-start gap-2 text-left min-w-0 flex-1"
                              >
                                {done ? (
                                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                                ) : (
                                  <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                                )}
                                <div className="min-w-0">
                                  <p
                                    className={cn(
                                      'text-[12.5px] font-medium leading-snug',
                                      done && 'line-through text-muted-foreground',
                                    )}
                                  >
                                    {t.title}
                                  </p>
                                  <p className="text-[11px] text-muted-foreground">
                                    {t.start_minute !== null && t.end_minute !== null
                                      ? `${minutesToHhmm(t.start_minute)}–${minutesToHhmm(t.end_minute)} · `
                                      : 'Flexible · '}
                                    {t.category}
                                  </p>
                                </div>
                              </button>
                              <Badge variant={PRIORITY_BADGE[t.priority]} className="capitalize shrink-0">
                                {t.priority}
                              </Badge>
                            </div>
                            <div className="flex items-center justify-between pt-0.5">
                              <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                                {t.rescheduled_from_date && (
                                  <Badge variant="outline" className="text-[10px]">
                                    Moved from {formatShortDate(t.rescheduled_from_date)}
                                  </Badge>
                                )}
                                {t.status === 'missed' && <Badge variant="warning">Missed</Badge>}
                              </div>
                              <div className="flex items-center gap-0.5">
                                {!done && (
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    title="Start focus session"
                                    onClick={() =>
                                      launchFocusWith({
                                        title: t.title,
                                        category: t.category,
                                        subject_id: t.subject_id,
                                        project_id: t.project_id,
                                        task_id: t.id,
                                        durationMin:
                                          t.start_minute !== null && t.end_minute !== null
                                            ? Math.min(180, Math.max(15, t.end_minute - t.start_minute))
                                            : 45,
                                      })
                                    }
                                  >
                                    <Play className="h-3 w-3 text-primary" />
                                  </Button>
                                )}
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  title="Move to tomorrow"
                                  onClick={async () => {
                                    await api.rescheduleMissedTasks({
                                      from_date: date,
                                      to_date: shiftDate(date, 1),
                                      task_ids: [t.id],
                                    });
                                    invalidate();
                                    toast.success('Moved task to tomorrow');
                                  }}
                                >
                                  <ArrowRight className="h-3 w-3" />
                                </Button>
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  title="Edit"
                                  onClick={() => openEditTask(t)}
                                >
                                  <Edit3 className="h-3 w-3" />
                                </Button>
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  title="Delete"
                                  onClick={() => void removeTask(t.id)}
                                >
                                  <Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                                </Button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              {untimedTasks.length > 0 && (
                <p className="text-[11.5px] text-muted-foreground px-1">
                  {untimedTasks.length} flexible (untimed) task{untimedTasks.length === 1 ? '' : 's'} shown in the list above.
                </p>
              )}

              <Card className="border-border/80 bg-surface-recessed/35">
                <CardContent className="p-3.5 text-[12px] text-muted-foreground leading-relaxed">
                  <span className="font-medium text-foreground">Sustainable pacing:</span> Missing a
                  planned block never means a failed day. Use <span className="text-foreground">Reschedule Open</span> to carry work forward without guilt or XP loss.
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* WEEKLY VIEW */}
        <TabsContent value="week">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-7">
            {weekDates.map((d) => {
              const items = weekTasks.filter((t) => t.scheduled_date === d);
              const done = items.filter((t) => t.status === 'completed').length;
              const isSelected = d === date;
              const isToday = d === today;
              const dt = new Date(`${d}T00:00:00Z`);
              return (
                <Card
                  key={d}
                  className={cn(
                    'flex flex-col min-h-[260px] transition-colors',
                    isSelected && 'border-primary/50',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setDate(d)}
                    className="flex items-center justify-between border-b border-border px-2.5 py-2 text-left hover:bg-surface-hover/50"
                  >
                    <div>
                      <p className={cn('text-[11px] font-medium', isToday ? 'text-primary' : 'text-muted-foreground')}>
                        {DAY_LABELS[dt.getUTCDay()]}
                      </p>
                      <p className="font-mono text-[13px] font-semibold tabular-nums">
                        {d.slice(8)}
                      </p>
                    </div>
                    {items.length > 0 && (
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {done}/{items.length}
                      </Badge>
                    )}
                  </button>
                  <div className="flex-1 p-2 space-y-1.5 overflow-y-auto">
                    {items.length === 0 ? (
                      <p className="py-6 text-center text-[11px] text-muted-foreground/70">Open</p>
                    ) : (
                      items.map((t) => {
                        const c = CATEGORY_COLORS[t.category] ?? '#2DD4BF';
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => openEditTask(t)}
                            style={{ borderLeftColor: c }}
                            className={cn(
                              'w-full rounded border border-border border-l-2 bg-surface-recessed/70 px-2 py-1.5 text-left hover:border-border-strong',
                              t.status === 'completed' && 'opacity-55 line-through',
                            )}
                          >
                            <p className="truncate text-[11.5px] font-medium text-foreground">
                              {t.title}
                            </p>
                            {t.start_minute !== null && (
                              <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                {minutesToHhmm(t.start_minute)}
                              </p>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        {/* RECURRING ROUTINE TEMPLATES */}
        <TabsContent value="templates" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[14px] font-semibold">Reusable Routine Templates</h3>
              <p className="text-[12px] text-muted-foreground">
                Build weekday, weekend, or exam-sprint blueprints and apply them to any date in one click.
              </p>
            </div>
            <Button size="sm" onClick={() => setRoutineModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> New Template
            </Button>
          </div>

          {routines.length === 0 ? (
            <EmptyState
              icon={Repeat}
              title="No routine templates yet"
              description="Create a template like 'Weekday JEE Schedule' or 'Sunday Revision & Coding' and apply it whenever needed."
              action={
                <Button size="sm" onClick={() => setRoutineModalOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Create Routine Template
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {routines.map((rt) => (
                <Card key={rt.id}>
                  <CardHeader>
                    <div>
                      <CardTitle>{rt.name}</CardTitle>
                      <CardDescription>
                        {rt.description || `${rt.tasks.length} recurring block(s)`} ·{' '}
                        {rt.days_of_week.map((d) => DAY_LABELS[d]).join(', ')}
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="subtle"
                        onClick={async () => {
                          const res = await api.applyRoutineToDate(rt.id, date);
                          invalidate();
                          toast.success(
                            res.created_count > 0
                              ? `Applied ${res.created_count} block(s) to ${formatShortDate(date)}`
                              : `All blocks already exist on ${formatShortDate(date)}`,
                          );
                        }}
                      >
                        <CopyPlus className="h-3.5 w-3.5" /> Apply to {formatShortDate(date)}
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={async () => {
                          await api.deleteRoutine(rt.id);
                          invalidate();
                          toast.success('Template deleted');
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    {rt.tasks.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed/50 px-3 py-1.5 text-[12.5px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[11px] text-primary tabular-nums shrink-0">
                            {minutesToHhmm(b.start_minute)}–{minutesToHhmm(b.end_minute)}
                          </span>
                          <span className="truncate font-medium">{b.title}</span>
                          <Badge variant="outline" className="text-[10px] shrink-0">
                            {b.category}
                          </Badge>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteRoutineTask(b.id);
                            invalidate();
                          }}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full"
                      onClick={() => setBlockRoutineId(rt.id)}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Time Block
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Create / Edit Task Modal (React Hook Form + Zod) */}
      <Dialog open={taskModalOpen} onOpenChange={setTaskModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingTask ? 'Edit Task' : 'Schedule Task'}</DialogTitle>
            <DialogDescription>
              Assign time window, category, subject, project, and priority.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitTask(e)} className="space-y-3">
            <div className="space-y-1">
              <Label>Title</Label>
              <Input {...form.register('title')} placeholder="e.g. Organic Chemistry — Reaction Mechanisms" />
              {form.formState.errors.title && (
                <p className="text-[11px] text-destructive">{form.formState.errors.title.message}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" {...form.register('scheduled_date')} className="font-mono text-[12px]" />
              </div>
              <div className="space-y-1">
                <Label>Priority</Label>
                <NativeSelect {...form.register('priority')}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </NativeSelect>
              </div>
            </div>

            <label className="flex items-center gap-2 text-[12.5px]">
              <Switch
                checked={form.watch('has_time')}
                onCheckedChange={(v) => form.setValue('has_time', v)}
              />
              Assign specific time block on timeline
            </label>

            {form.watch('has_time') && (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label>Start Time</Label>
                  <Input type="time" {...form.register('start_time')} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label>End Time</Label>
                  <Input type="time" {...form.register('end_time')} className="font-mono" />
                  {form.formState.errors.end_time && (
                    <p className="text-[11px] text-destructive">
                      {form.formState.errors.end_time.message}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Category</Label>
                <NativeSelect {...form.register('category')}>
                  {APP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label>Subject</Label>
                <NativeSelect {...form.register('subject_id')}>
                  <option value="">None</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Project</Label>
              <NativeSelect {...form.register('project_id')}>
                <option value="">None</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1">
              <Label>Notes (optional)</Label>
              <Textarea {...form.register('notes')} placeholder="Key pages, target problem count, or links..." />
            </div>

            <DialogFooter>
              {editingTask && (
                <Button
                  type="button"
                  variant="destructive"
                  className="mr-auto"
                  onClick={async () => {
                    await removeTask(editingTask.id);
                    setTaskModalOpen(false);
                  }}
                >
                  Delete
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => setTaskModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">{editingTask ? 'Save Changes' : 'Create Task'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Routine Template Dialog */}
      <Dialog open={routineModalOpen} onOpenChange={setRoutineModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Routine Template</DialogTitle>
            <DialogDescription>Choose which days this routine normally applies to.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void createRoutineTemplate(e)} className="space-y-3">
            <div className="space-y-1">
              <Label>Template Name</Label>
              <Input
                autoFocus
                placeholder="e.g. School + JEE Weekday"
                value={routineName}
                onChange={(e) => setRoutineName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Description (optional)</Label>
              <Input
                placeholder="Balanced study, classes, coding, and rest"
                value={routineDesc}
                onChange={(e) => setRoutineDesc(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Active Days</Label>
              <div className="flex flex-wrap gap-1.5">
                {DAY_LABELS.map((lbl, idx) => {
                  const active = routineDays.includes(idx);
                  return (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() =>
                        setRoutineDays((prev) =>
                          active ? prev.filter((x) => x !== idx) : [...prev, idx].sort(),
                        )
                      }
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors',
                        active
                          ? 'border-primary/40 bg-primary/14 text-primary'
                          : 'border-border bg-surface-recessed text-muted-foreground',
                      )}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRoutineModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create Template</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Block to Routine Template Dialog */}
      <Dialog open={Boolean(blockRoutineId)} onOpenChange={(o) => !o && setBlockRoutineId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Recurring Block</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void addBlockToRoutine(e)} className="space-y-3">
            <div className="space-y-1">
              <Label>Block Title</Label>
              <Input
                autoFocus
                placeholder="e.g. Morning Physics Problem Solving"
                value={blockTitle}
                onChange={(e) => setBlockTitle(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Start</Label>
                <Input type="time" value={blockStart} onChange={(e) => setBlockStart(e.target.value)} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>End</Label>
                <Input type="time" value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)} className="font-mono" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>Category</Label>
                <NativeSelect value={blockCat} onChange={(e) => setBlockCat(e.target.value)}>
                  {APP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label>Subject</Label>
                <NativeSelect value={blockSubj} onChange={(e) => setBlockSubj(e.target.value)}>
                  <option value="">None</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label>Priority</Label>
                <NativeSelect value={blockPrio} onChange={(e) => setBlockPrio(e.target.value as TaskPriority)}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </NativeSelect>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setBlockRoutineId(null)}>
                Done
              </Button>
              <Button type="submit">Add Block</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
