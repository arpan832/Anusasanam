import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Code2,
  Flag,
  FolderKanban,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PROJECT_CATEGORIES,
  type Project,
  type ProjectStatus,
} from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ProgressBar } from '@/components/ui/controls';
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
import { useInvalidateRegain, useProjectsQuery, useSettingsQuery } from '@/lib/queries';
import { cn, formatDuration, getUtcDateString } from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const PROJECT_COLORS = ['#2DD4BF', '#34D399', '#60A5FA', '#A78BFA', '#FBBF24', '#38BDF8', '#C084FC'];

export function ProjectsPage() {
  const { data: projects = [] } = useProjectsQuery();
  const { data: settings } = useSettingsQuery();
  const invalidate = useInvalidateRegain();
  const handleReward = useAppStore((s) => s.handleRewardOutcome);
  const launchFocusWith = useAppStore((s) => s.launchFocusWith);

  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Create form
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(PROJECT_CATEGORIES[1]);
  const [color, setColor] = useState('#2DD4BF');
  const [startDate, setStartDate] = useState(getUtcDateString());
  const [targetDate, setTargetDate] = useState('');

  // Selected project inline editors
  const selected: Project | null =
    projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [milestoneDue, setMilestoneDue] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  useEffect(() => {
    setNotesDraft(selected?.notes ?? '');
  }, [selected?.id, selected?.notes]);

  const { data: linkedTasks = [] } = useQuery({
    queryKey: ['tasks', 'project', selected?.id],
    queryFn: () => api.listTasks({ project_id: selected!.id }),
    enabled: Boolean(selected?.id),
  });

  const filtered = projects.filter((p) => (statusFilter === 'all' ? true : p.status === statusFilter));

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Project name is required');
      return;
    }
    try {
      const created = await api.createProject({
        name: name.trim(),
        description: description.trim(),
        category,
        color,
        start_date: startDate || null,
        target_date: targetDate || null,
      });
      setCreateOpen(false);
      setName('');
      setDescription('');
      setTargetDate('');
      if (created?.id) setSelectedId(created.id);
      invalidate();
      toast.success('Project created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create project');
    }
  };

  const addMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !milestoneTitle.trim()) return;
    try {
      await api.createMilestone({
        project_id: selected.id,
        title: milestoneTitle.trim(),
        due_date: milestoneDue || null,
      });
      setMilestoneTitle('');
      setMilestoneDue('');
      invalidate();
      toast.success('Milestone added');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add milestone');
    }
  };

  const toggleMilestone = async (id: string) => {
    try {
      const res = await api.toggleMilestone(id);
      handleReward(res.reward, 'Milestone updated');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to toggle milestone');
    }
  };

  const addLinkedTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !taskTitle.trim()) return;
    try {
      await api.createTask({
        title: taskTitle.trim(),
        scheduled_date: getUtcDateString(),
        project_id: selected.id,
        category: selected.category.includes('JEE')
          ? 'JEE Study'
          : selected.category === 'Digital Art'
            ? 'Digital Art'
            : 'Personal Projects',
        priority: 'medium',
      });
      setTaskTitle('');
      invalidate();
      toast.success('Task added & linked to today');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add task');
    }
  };

  const totalHoursAll = projects.reduce(
    (acc, p) => acc + p.focus_seconds + p.journal_minutes * 60 + p.coding_seconds,
    0,
  );

  return (
    <div className="space-y-5 pb-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'active', 'paused', 'completed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-[12px] font-medium capitalize transition-colors',
                statusFilter === st
                  ? 'border-primary/40 bg-primary/14 text-primary'
                  : 'border-border bg-surface text-muted-foreground hover:text-foreground',
              )}
            >
              {st} ({st === 'all' ? projects.length : projects.filter((p) => p.status === st).length})
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline font-mono text-[11.5px] text-muted-foreground tabular-nums">
            Total tracked: {formatDuration(totalHoursAll)}
          </span>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New Project
          </Button>
        </div>
      </div>

      {projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="No projects yet"
          description="Create workspaces for JEE Preparation, Personal Software Projects, Hardware Projects, Digital Art, or Hack Club builds. Connect focus sessions and journal entries directly to them."
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Create First Project
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Project List */}
          <div className="lg:col-span-5 space-y-2.5">
            {filtered.length === 0 ? (
              <EmptyState
                compact
                icon={FolderKanban}
                title={`No ${statusFilter} projects`}
                description="Switch status filters or create a new project."
              />
            ) : (
              filtered.map((p) => {
                const isSel = selected?.id === p.id;
                const totalSec = p.focus_seconds + p.journal_minutes * 60 + p.coding_seconds;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={cn(
                      'w-full rounded-lg border p-4 text-left transition-all',
                      isSel
                        ? 'border-primary/50 bg-surface-elevated shadow-desktop'
                        : 'border-border bg-surface hover:border-border-strong',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.color }}
                        />
                        <h3 className="truncate text-[14px] font-semibold text-foreground">
                          {p.name}
                        </h3>
                      </div>
                      <Badge
                        variant={
                          p.status === 'completed'
                            ? 'success'
                            : p.status === 'paused'
                              ? 'warning'
                              : 'secondary'
                        }
                        className="capitalize shrink-0"
                      >
                        {p.status}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11.5px] text-muted-foreground truncate">
                      {p.category}
                      {p.target_date ? ` · Due ${p.target_date}` : ''}
                    </p>
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="text-muted-foreground tabular-nums">
                          {p.milestones_completed}/{p.milestones_total} milestones · {p.tasks_completed}/{p.tasks_total} tasks
                        </span>
                        <span className="font-mono font-medium text-foreground tabular-nums">
                          {p.progress_pct}%
                        </span>
                      </div>
                      <ProgressBar value={p.progress_pct} color={p.color} />
                    </div>
                    <div className="mt-2.5 flex items-center gap-3 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {formatDuration(totalSec)}
                      </span>
                      {p.coding_seconds > 0 && (
                        <span className="flex items-center gap-1">
                          <Code2 className="h-3 w-3" /> {formatDuration(p.coding_seconds)} code
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Project Detail Workspace */}
          {selected && (
            <div className="lg:col-span-7 space-y-4">
              <Card>
                <CardHeader>
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: selected.color }}
                      />
                      <CardTitle className="text-[16px] font-semibold truncate">
                        {selected.name}
                      </CardTitle>
                    </div>
                    <CardDescription>
                      {selected.description || selected.category}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <NativeSelect
                      value={selected.status}
                      className="h-7 w-[110px] text-[11.5px]"
                      onChange={async (e) => {
                        await api.updateProject({ id: selected.id, status: e.target.value });
                        invalidate();
                      }}
                    >
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                      <option value="completed">Completed</option>
                      <option value="archived">Archived</option>
                    </NativeSelect>
                    <Button
                      size="sm"
                      onClick={() =>
                        launchFocusWith({
                          title: `${selected.name} Session`,
                          project_id: selected.id,
                          category: selected.category.includes('JEE')
                            ? 'JEE Study'
                            : selected.category === 'Digital Art'
                              ? 'Digital Art'
                              : 'Personal Projects',
                        })
                      }
                    >
                      <Play className="h-3 w-3" /> Focus
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      title="Delete project"
                      onClick={async () => {
                        await api.deleteProject(selected.id);
                        setSelectedId(null);
                        invalidate();
                        toast.success(`Deleted ${selected.name}`);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-md border border-border bg-surface-recessed/50 p-2.5">
                      <p className="text-[10.5px] text-muted-foreground">Focus Time</p>
                      <p className="font-mono text-[15px] font-semibold tabular-nums">
                        {formatDuration(selected.focus_seconds)}
                      </p>
                    </div>
                    <div className="rounded-md border border-border bg-surface-recessed/50 p-2.5">
                      <p className="text-[10.5px] text-muted-foreground">Manual Journal</p>
                      <p className="font-mono text-[15px] font-semibold tabular-nums">
                        {formatDuration(selected.journal_minutes * 60)}
                      </p>
                    </div>
                    <div className="rounded-md border border-border bg-surface-recessed/50 p-2.5">
                      <p className="text-[10.5px] text-muted-foreground">Coding Sync</p>
                      <p className="font-mono text-[15px] font-semibold tabular-nums">
                        {formatDuration(selected.coding_seconds)}
                      </p>
                    </div>
                  </div>

                  {(selected.start_date || selected.target_date) && (
                    <div className="flex items-center gap-4 text-[11.5px] font-mono text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" /> Start: {selected.start_date || '—'}
                      </span>
                      <span>Target: {selected.target_date || '—'}</span>
                    </div>
                  )}

                  {/* Milestones */}
                  <div className="space-y-2 border-t border-border pt-3.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-[12.5px] font-medium">
                        <Flag className="h-3.5 w-3.5 text-primary" /> Milestones ({selected.milestones_completed}/{selected.milestones_total})
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        +{settings?.['gamification.xpProjectMilestone'] ?? 75} XP each
                      </span>
                    </div>
                    <form onSubmit={(e) => void addMilestone(e)} className="flex gap-2">
                      <Input
                        placeholder="Add milestone..."
                        value={milestoneTitle}
                        onChange={(e) => setMilestoneTitle(e.target.value)}
                        className="flex-1"
                      />
                      <Input
                        type="date"
                        value={milestoneDue}
                        onChange={(e) => setMilestoneDue(e.target.value)}
                        className="w-[132px] font-mono text-[11.5px]"
                      />
                      <Button type="submit" size="sm" variant="secondary">
                        Add
                      </Button>
                    </form>
                    <div className="space-y-1.5">
                      {selected.milestones.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed/45 px-2.5 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => void toggleMilestone(m.id)}
                            className="flex items-center gap-2 text-left min-w-0 flex-1"
                          >
                            {m.is_completed ? (
                              <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                            ) : (
                              <Circle className="h-4 w-4 text-muted-foreground shrink-0" />
                            )}
                            <span
                              className={cn(
                                'truncate text-[12.5px]',
                                m.is_completed && 'line-through text-muted-foreground',
                              )}
                            >
                              {m.title}
                            </span>
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            {m.due_date && (
                              <span className="font-mono text-[10.5px] text-muted-foreground">
                                {m.due_date}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await api.deleteMilestone(m.id);
                                invalidate();
                              }}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Linked Tasks */}
                  <div className="space-y-2 border-t border-border pt-3.5">
                    <span className="text-[12.5px] font-medium block">
                      Linked Tasks ({linkedTasks.filter((t) => t.status === 'completed').length}/{linkedTasks.length})
                    </span>
                    <form onSubmit={(e) => void addLinkedTask(e)} className="flex gap-2">
                      <Input
                        placeholder="Quick task linked to this project (scheduled today)..."
                        value={taskTitle}
                        onChange={(e) => setTaskTitle(e.target.value)}
                      />
                      <Button type="submit" size="sm" variant="secondary">
                        Add
                      </Button>
                    </form>
                    <div className="space-y-1 max-h-[160px] overflow-y-auto">
                      {linkedTasks.map((t) => {
                        const done = t.status === 'completed';
                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5 text-[12px]"
                          >
                            <button
                              type="button"
                              onClick={async () => {
                                const next = done ? 'planned' : 'completed';
                                const res = await api.updateTask({ id: t.id, status: next });
                                if (next === 'completed') handleReward(res.reward, 'Task completed');
                                invalidate();
                              }}
                              className="flex items-center gap-2 truncate"
                            >
                              {done ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />
                              ) : (
                                <Circle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                              )}
                              <span className={cn('truncate', done && 'line-through text-muted-foreground')}>
                                {t.title}
                              </span>
                            </button>
                            <span className="font-mono text-[10.5px] text-muted-foreground shrink-0">
                              {t.scheduled_date}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Notes */}
                  <div className="space-y-2 border-t border-border pt-3.5">
                    <div className="flex items-center justify-between">
                      <Label>Project Notes</Label>
                      <Button
                        size="sm"
                        variant="subtle"
                        disabled={notesDraft === (selected.notes ?? '')}
                        onClick={async () => {
                          await api.updateProject({ id: selected.id, notes: notesDraft });
                          invalidate();
                          toast.success('Project notes saved');
                        }}
                      >
                        <Save className="h-3 w-3" /> Save Notes
                      </Button>
                    </div>
                    <Textarea
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      placeholder="Architecture decisions, study syllabus checklist, links, ideas..."
                      className="min-h-[110px]"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Create Project Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Project</DialogTitle>
            <DialogDescription>
              Organize long-term academic preparation, coding builds, art, or hardware projects.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void createProject(e)} className="space-y-3">
            <div className="space-y-1">
              <Label>Project Name</Label>
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. JEE 2027 Physics Mastery" />
            </div>
            <div className="space-y-1">
              <Label>Category</Label>
              <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)}>
                {PROJECT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Description</Label>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Scope and goal of this project..." />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label>Start Date</Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="font-mono text-[12px]" />
              </div>
              <div className="space-y-1">
                <Label>Target Date (optional)</Label>
                <Input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className="font-mono text-[12px]" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Color Marker</Label>
              <div className="flex gap-2">
                {PROJECT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={cn(
                      'h-6 w-6 rounded-full border-2 transition-transform',
                      color === c ? 'border-foreground scale-110' : 'border-transparent',
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit">Create Project</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
