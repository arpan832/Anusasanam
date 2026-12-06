import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  DatabaseBackup,
  Download,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Timer,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { ACCENT_PRESETS, type AccentKey } from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/controls';
import { Input, Label, NativeSelect } from '@/components/ui/input';
import { api } from '@/lib/backend';
import {
  useInvalidateRegain,
  useRuntimeInfoQuery,
  useSettingsQuery,
  useSubjectsQuery,
  useUserQuery,
} from '@/lib/queries';
import { cn, downloadTextFile, formatBytes, formatLocalDateTime } from '@/lib/utils';

const CSV_TABLES = [
  'journal_entries',
  'focus_sessions',
  'tasks',
  'projects',
  'project_milestones',
  'coding_activity',
  'interruptions',
  'app_usage',
  'daily_reflections',
  'xp_transactions',
  'test_scores',
];

export function SettingsPage() {
  const { data: settings } = useSettingsQuery();
  const { data: user } = useUserQuery();
  const { data: subjects = [] } = useSubjectsQuery();
  const { data: runtimeInfo } = useRuntimeInfoQuery();
  const { data: backups = [] } = useQuery({
    queryKey: ['backups'],
    queryFn: api.listBackups,
  });

  const qc = useQueryClient();
  const invalidate = useInvalidateRegain();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Profile fields
  const [displayName, setDisplayName] = useState('');
  const [examTarget, setExamTarget] = useState('');
  const [focusGoalMin, setFocusGoalMin] = useState('240');
  const [studyGoalMin, setStudyGoalMin] = useState('180');
  const [restAllow, setRestAllow] = useState('1');

  // New subject
  const [subjName, setSubjName] = useState('');
  const [subjCode, setSubjCode] = useState('');
  const [subjTarget, setSubjTarget] = useState('8');
  const [subjColor, setSubjColor] = useState('#2DD4BF');

  // AI credential & Ollama models
  const [openaiKey, setOpenaiKey] = useState('');
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [checkingOllama, setCheckingOllama] = useState(false);

  // CSV export table & Danger zone
  const [csvTable, setCsvTable] = useState('journal_entries');
  const [deleteConfirm, setDeleteConfirm] = useState('');

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.display_name);
    setExamTarget(user.exam_target ?? '');
    setFocusGoalMin(String(user.daily_focus_goal_min));
    setStudyGoalMin(String(user.daily_study_goal_min));
    setRestAllow(String(user.weekly_rest_allowance));
  }, [user]);

  const setPref = async (key: string, value: unknown, showToast = false) => {
    try {
      await api.updateSettings({ [key]: value });
      qc.invalidateQueries({ queryKey: ['settings'] });
      if (showToast) toast.success('Setting saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save setting');
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateUser({
        display_name: displayName.trim() || 'Student',
        exam_target: examTarget.trim(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        daily_focus_goal_min: Number(focusGoalMin) || 240,
        daily_study_goal_min: Number(studyGoalMin) || 180,
        weekly_rest_allowance: Number(restAllow) || 1,
      });
      invalidate();
      toast.success('Profile & daily goals updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save profile');
    }
  };

  const addSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjName.trim()) return;
    try {
      await api.createSubject({
        name: subjName.trim(),
        code: subjCode.trim() || undefined,
        target_hours_week: Number(subjTarget) || 6,
        color: subjColor,
      });
      setSubjName('');
      setSubjCode('');
      qc.invalidateQueries({ queryKey: ['subjects'] });
      invalidate();
      toast.success('Subject added');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add subject');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const res = await api.importData(content);
      invalidate();
      toast.success(`Imported ${res.imported_rows} record(s) (safety backup taken first)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <Tabs defaultValue="appearance" className="space-y-4">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="appearance">
            <Palette className="h-3.5 w-3.5" /> Appearance
          </TabsTrigger>
          <TabsTrigger value="profile">
            <User className="h-3.5 w-3.5" /> Profile & Subjects
          </TabsTrigger>
          <TabsTrigger value="focus">
            <Timer className="h-3.5 w-3.5" /> Focus & Routine
          </TabsTrigger>
          <TabsTrigger value="monitoring">
            <Shield className="h-3.5 w-3.5" /> Monitoring
          </TabsTrigger>
          <TabsTrigger value="gamification">
            <Award className="h-3.5 w-3.5" /> XP Rules
          </TabsTrigger>
          <TabsTrigger value="ai">
            <Sparkles className="h-3.5 w-3.5" /> AI & Privacy
          </TabsTrigger>
          <TabsTrigger value="data">
            <DatabaseBackup className="h-3.5 w-3.5" /> Backup & Data
          </TabsTrigger>
        </TabsList>

        {/* APPEARANCE */}
        <TabsContent value="appearance">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Appearance & Motion</CardTitle>
                <CardDescription>Persisted immediately in local SQLite</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <Label>Theme</Label>
                <div className="grid grid-cols-2 gap-3 max-w-sm">
                  {(['dark', 'light'] as const).map((mode) => {
                    const active = (settings?.['appearance.theme'] ?? 'dark') === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => void setPref('appearance.theme', mode)}
                        className={cn(
                          'flex flex-col items-start gap-2 rounded-lg border p-3 text-left transition-colors',
                          active ? 'border-primary bg-primary/10' : 'border-border bg-surface-recessed hover:border-border-strong',
                        )}
                      >
                        <div
                          className={cn(
                            'h-8 w-full rounded border',
                            mode === 'dark' ? 'bg-[#0B0C0E] border-zinc-800' : 'bg-[#F6F7F9] border-zinc-300',
                          )}
                        />
                        <span className="text-[12.5px] font-medium capitalize">{mode} mode</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label>Accent Color (Single Consistent Accent)</Label>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(ACCENT_PRESETS) as AccentKey[]).map((key) => {
                    const preset = ACCENT_PRESETS[key];
                    const active = (settings?.['appearance.accent'] ?? 'mint') === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => void setPref('appearance.accent', key)}
                        className={cn(
                          'inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
                          active ? 'border-primary bg-primary/12 text-foreground' : 'border-border bg-surface-recessed text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.hex }} />
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5 max-w-xl border-t border-border pt-4">
                <label className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[13px] font-medium">Reduced Motion</p>
                    <p className="text-[11.5px] text-muted-foreground">
                      Disables page and micro-interaction transitions (OS reduced-motion is always honored too)
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(settings?.['appearance.reducedMotion'])}
                    onCheckedChange={(v) => void setPref('appearance.reducedMotion', v)}
                  />
                </label>
                <label className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[13px] font-medium">Compact Card Density</p>
                    <p className="text-[11.5px] text-muted-foreground">Tighter padding for dense desktop layouts</p>
                  </div>
                  <Switch
                    checked={Boolean(settings?.['appearance.compactDensity'])}
                    onCheckedChange={(v) => void setPref('appearance.compactDensity', v)}
                  />
                </label>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* PROFILE & SUBJECTS */}
        <TabsContent value="profile" className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Student Profile & Daily Targets</CardTitle>
                <CardDescription>Stored locally — never leaves your device</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void saveProfile(e)} className="grid grid-cols-1 gap-3.5 max-w-xl sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Display Name</Label>
                  <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label>Primary Goal / Exam Target</Label>
                  <Input value={examTarget} onChange={(e) => setExamTarget(e.target.value)} placeholder="e.g. JEE Advanced 2027" />
                </div>
                <div className="space-y-1">
                  <Label>Daily Focus Goal (minutes)</Label>
                  <Input type="number" min={15} max={960} value={focusGoalMin} onChange={(e) => setFocusGoalMin(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label>Daily Academic Study Goal (minutes)</Label>
                  <Input type="number" min={0} max={960} value={studyGoalMin} onChange={(e) => setStudyGoalMin(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label>Weekly Rest Day Allowance (0–3)</Label>
                  <Input type="number" min={0} max={3} value={restAllow} onChange={(e) => setRestAllow(e.target.value)} className="font-mono" />
                </div>
                <div className="flex items-end">
                  <Button type="submit" className="w-full">Save Profile</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Academic Subjects</CardTitle>
                <CardDescription>Customize subjects used across Focus, Routine, Journal, and Study Analysis</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 max-w-2xl">
              <form onSubmit={(e) => void addSubject(e)} className="grid grid-cols-12 gap-2">
                <Input className="col-span-5" placeholder="Subject name (e.g. English)" value={subjName} onChange={(e) => setSubjName(e.target.value)} />
                <Input className="col-span-2 font-mono" placeholder="Code" maxLength={5} value={subjCode} onChange={(e) => setSubjCode(e.target.value)} />
                <Input className="col-span-2 font-mono" type="number" min={0} max={80} placeholder="Hrs/wk" value={subjTarget} onChange={(e) => setSubjTarget(e.target.value)} />
                <Input className="col-span-1 p-1 h-8" type="color" value={subjColor} onChange={(e) => setSubjColor(e.target.value)} />
                <Button type="submit" className="col-span-2"><Plus className="h-3.5 w-3.5" /> Add</Button>
              </form>
              <div className="divide-y divide-border/70 rounded-md border border-border">
                {subjects.map((s) => (
                  <div key={s.id} className="flex items-center justify-between px-3 py-2 text-[12.5px]">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                      <span className="font-medium">{s.name}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">{s.code}</Badge>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11.5px] text-muted-foreground">{s.target_hours_week}h / wk</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteSubject(s.id);
                          qc.invalidateQueries({ queryKey: ['subjects'] });
                          invalidate();
                        }}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* FOCUS, ROUTINE & NOTIFICATIONS */}
        <TabsContent value="focus">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Focus, Routine & Journal Reminders</CardTitle>
                <CardDescription>Configure timer defaults, timeline bounds, and optional notifications</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 max-w-xl">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Default Focus Mode</Label>
                  <NativeSelect
                    value={settings?.['focus.defaultMode'] ?? 'countdown'}
                    onChange={(e) => void setPref('focus.defaultMode', e.target.value, true)}
                  >
                    <option value="countdown">Countdown</option>
                    <option value="stopwatch">Stopwatch</option>
                  </NativeSelect>
                </div>
                <div className="space-y-1">
                  <Label>Default Focus (min)</Label>
                  <Input
                    type="number"
                    min={5}
                    max={240}
                    defaultValue={settings?.['focus.defaultDurationMin'] ?? 45}
                    onBlur={(e) => void setPref('focus.defaultDurationMin', Math.max(5, Number(e.target.value) || 45), true)}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Default Break (min)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    defaultValue={settings?.['focus.defaultBreakMin'] ?? 10}
                    onBlur={(e) => void setPref('focus.defaultBreakMin', Math.max(1, Number(e.target.value) || 10), true)}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Min Minutes for Focus XP</Label>
                  <Input
                    type="number"
                    min={1}
                    max={120}
                    defaultValue={settings?.['focus.minMinutesForXp'] ?? 10}
                    onBlur={(e) => void setPref('focus.minMinutesForXp', Math.max(1, Number(e.target.value) || 10), true)}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Routine Timeline Start Hour</Label>
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    defaultValue={settings?.['routine.dayStartHour'] ?? 6}
                    onBlur={(e) => void setPref('routine.dayStartHour', Math.max(0, Math.min(10, Number(e.target.value) || 6)), true)}
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Routine Timeline End Hour</Label>
                  <Input
                    type="number"
                    min={18}
                    max={24}
                    defaultValue={settings?.['routine.dayEndHour'] ?? 23}
                    onBlur={(e) => void setPref('routine.dayEndHour', Math.max(18, Math.min(24, Number(e.target.value) || 23)), true)}
                    className="font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2.5 border-t border-border pt-3">
                <label className="flex items-center justify-between">
                  <span className="text-[13px]">Auto-log completed focus sessions to Hourly Journal</span>
                  <Switch
                    checked={settings?.['focus.autoLogJournal'] !== false}
                    onCheckedChange={(v) => void setPref('focus.autoLogJournal', v)}
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span className="text-[13px]">Soft completion chime sound</span>
                  <Switch
                    checked={settings?.['focus.soundOnComplete'] !== false}
                    onCheckedChange={(v) => void setPref('focus.soundOnComplete', v)}
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span className="text-[13px]">Enable in-app notifications</span>
                  <Switch
                    checked={settings?.['notifications.enabled'] !== false}
                    onCheckedChange={(v) => void setPref('notifications.enabled', v)}
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span className="text-[13px]">Optional hourly journal reminder</span>
                  <Switch
                    checked={Boolean(settings?.['notifications.hourlyJournalReminder'])}
                    onCheckedChange={(v) => void setPref('notifications.hourlyJournalReminder', v)}
                  />
                </label>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* APPLICATION MONITORING */}
        <TabsContent value="monitoring">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Transparent Application Monitoring</CardTitle>
                <CardDescription>
                  Anusasanam never hides its process, installs hidden persistence, modifies OS security, or terminates system processes.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 max-w-xl">
              <label className="flex items-center justify-between">
                <span className="text-[13px]">Enable distracting application monitoring</span>
                <Switch
                  checked={settings?.['monitoring.enabled'] !== false}
                  onCheckedChange={(v) => void setPref('monitoring.enabled', v)}
                />
              </label>
              <label className="flex items-center justify-between">
                <span className="text-[13px]">Monitor only during active focus sessions (recommended)</span>
                <Switch
                  checked={settings?.['monitoring.onlyDuringFocus'] !== false}
                  onCheckedChange={(v) => void setPref('monitoring.onlyDuringFocus', v)}
                />
              </label>
              <label className="flex items-center justify-between">
                <span className="text-[13px]">Show focus reminder overlay when blocked app runs</span>
                <Switch
                  checked={settings?.['monitoring.showOverlay'] !== false}
                  onCheckedChange={(v) => void setPref('monitoring.showOverlay', v)}
                />
              </label>
              <div className="space-y-1 max-w-xs">
                <Label>Polling Interval (seconds, min 5s)</Label>
                <Input
                  type="number"
                  min={5}
                  max={120}
                  defaultValue={settings?.['monitoring.pollIntervalSec'] ?? 5}
                  onBlur={(e) => void setPref('monitoring.pollIntervalSec', Math.max(5, Number(e.target.value) || 5), true)}
                  className="font-mono"
                />
              </div>
              <div className="rounded-md border border-border bg-surface-recessed/60 p-3 text-[12px] text-muted-foreground">
                Protected Windows/OS processes (<code className="font-mono">explorer.exe</code>,{' '}
                <code className="font-mono">lsass.exe</code>, <code className="font-mono">svchost.exe</code>,{' '}
                <code className="font-mono">dwm.exe</code>, <code className="font-mono">csrss.exe</code>, etc.)
                are hard-blocked at the backend layer in both Rust (<code className="font-mono">src-tauri/src/monitor.rs</code>) and preview mode.
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* GAMIFICATION XP RULES */}
        <TabsContent value="gamification">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Configurable XP Reward Rules</CardTitle>
                <CardDescription>
                  Tailor progression to your rhythm. Duplicate reward claims and negative XP are disabled at the database layer.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 max-w-2xl">
              {[
                { key: 'gamification.xpFocusSession', label: 'Complete Focus Session (XP)', def: 20 },
                { key: 'gamification.xpDailyJournal', label: 'Daily Journal Logged (XP)', def: 15 },
                { key: 'gamification.xpDailyReflection', label: 'End-of-Day Reflection (XP)', def: 15 },
                { key: 'gamification.xpDailyMission', label: 'Complete Daily Quest (XP)', def: 30 },
                { key: 'gamification.xpWeeklyRoutine', label: 'Consistent Weekly Mission (XP)', def: 100 },
                { key: 'gamification.xpProjectMilestone', label: 'Complete Project Milestone (XP)', def: 75 },
                { key: 'gamification.xpTaskCompleted', label: 'Complete Scheduled Task (XP)', def: 10 },
              ].map((rule) => (
                <div key={rule.key} className="space-y-1">
                  <Label>{rule.label}</Label>
                  <Input
                    type="number"
                    min={0}
                    max={1000}
                    defaultValue={Number(settings?.[rule.key] ?? rule.def)}
                    onBlur={(e) =>
                      void setPref(rule.key, Math.max(0, Math.min(1000, Number(e.target.value) || 0)), true)
                    }
                    className="font-mono"
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        {/* AI & PRIVACY */}
        <TabsContent value="ai" className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>AI Provider Configuration</CardTitle>
                <CardDescription>
                  API keys are stored securely inside the backend (Windows Credential Manager in Tauri; AES-256-GCM in web preview).
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-5 max-w-2xl">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Active Provider</Label>
                  <NativeSelect
                    value={settings?.['ai.provider'] ?? 'offline'}
                    onChange={(e) => void setPref('ai.provider', e.target.value, true)}
                  >
                    <option value="offline">Offline Rule-Based Snapshot (No LLM)</option>
                    <option value="ollama">Local Ollama (Private / On-Device)</option>
                    <option value="openai">OpenAI Responses API</option>
                  </NativeSelect>
                </div>
                <label className="flex items-center justify-between rounded-md border border-border bg-surface-recessed px-3 py-2 self-end h-8">
                  <span className="text-[12px]">AI Enabled</span>
                  <Switch
                    checked={settings?.['ai.enabled'] !== false}
                    onCheckedChange={(v) => void setPref('ai.enabled', v)}
                  />
                </label>
              </div>

              {/* OpenAI Responses API */}
              <div className="space-y-3 rounded-lg border border-border bg-surface-recessed/40 p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-semibold">OpenAI Responses API</p>
                  <Badge variant={runtimeInfo?.openai_credential.configured ? 'success' : 'outline'}>
                    {runtimeInfo?.openai_credential.configured
                      ? `Key saved (${runtimeInfo.openai_credential.hint})`
                      : 'Not configured'}
                  </Badge>
                </div>
                <div className="flex gap-2">
                  <Input
                    type="password"
                    value={openaiKey}
                    onChange={(e) => setOpenaiKey(e.target.value)}
                    placeholder="sk-... (never echoed back after saving)"
                  />
                  <Button
                    size="sm"
                    disabled={!openaiKey.trim()}
                    onClick={async () => {
                      await api.saveAiCredential(openaiKey.trim());
                      setOpenaiKey('');
                      invalidate();
                      toast.success('OpenAI API key stored securely');
                    }}
                  >
                    Save Key
                  </Button>
                  {runtimeInfo?.openai_credential.configured && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={async () => {
                        await api.clearAiCredential();
                        invalidate();
                        toast.success('OpenAI key removed');
                      }}
                    >
                      Clear
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label>Model</Label>
                    <Input
                      defaultValue={settings?.['ai.openaiModel'] ?? 'gpt-4.1-mini'}
                      onBlur={(e) => void setPref('ai.openaiModel', e.target.value.trim() || 'gpt-4.1-mini', true)}
                      className="font-mono text-[12px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Base URL</Label>
                    <Input
                      defaultValue={settings?.['ai.openaiBaseUrl'] ?? 'https://api.openai.com/v1'}
                      onBlur={(e) => void setPref('ai.openaiBaseUrl', e.target.value.trim() || 'https://api.openai.com/v1', true)}
                      className="font-mono text-[12px]"
                    />
                  </div>
                </div>
                <label className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[12px] text-muted-foreground">
                    I consent to sending ONLY authorized non-excluded summary data to OpenAI when OpenAI is selected
                  </span>
                  <Switch
                    checked={Boolean(settings?.['ai.externalConsent'])}
                    onCheckedChange={(v) => void setPref('ai.externalConsent', v)}
                  />
                </label>
              </div>

              {/* Local Ollama */}
              <div className="space-y-3 rounded-lg border border-border bg-surface-recessed/40 p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-semibold">Local Ollama Server</p>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={checkingOllama}
                    onClick={async () => {
                      setCheckingOllama(true);
                      try {
                        const models = await api.listOllamaModels();
                        setOllamaModels(models);
                        toast.success(`Found ${models.length} local Ollama model(s)`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Ollama unreachable');
                      } finally {
                        setCheckingOllama(false);
                      }
                    }}
                  >
                    <RefreshCw className={cn('h-3 w-3', checkingOllama && 'animate-spin')} /> Fetch Models
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label>Ollama Base URL</Label>
                    <Input
                      defaultValue={settings?.['ai.ollamaBaseUrl'] ?? 'http://127.0.0.1:11434'}
                      onBlur={(e) => void setPref('ai.ollamaBaseUrl', e.target.value.trim() || 'http://127.0.0.1:11434', true)}
                      className="font-mono text-[12px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Model Name</Label>
                    {ollamaModels.length > 0 ? (
                      <NativeSelect
                        value={settings?.['ai.ollamaModel'] ?? ollamaModels[0]}
                        onChange={(e) => void setPref('ai.ollamaModel', e.target.value, true)}
                      >
                        {ollamaModels.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <Input
                        defaultValue={settings?.['ai.ollamaModel'] ?? 'llama3.2'}
                        onBlur={(e) => void setPref('ai.ollamaModel', e.target.value.trim() || 'llama3.2', true)}
                        className="font-mono text-[12px]"
                      />
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* BACKUP, EXPORT, IMPORT & DATA ERASURE */}
        <TabsContent value="data" className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Local SQLite Storage & Snapshots</CardTitle>
                <CardDescription>
                  Runtime: <span className="font-mono">{runtimeInfo?.runtime ?? '—'}</span> · Schema v
                  {runtimeInfo?.schema_version ?? 0} · Size:{' '}
                  {runtimeInfo ? formatBytes(runtimeInfo.db_size_bytes) : '—'}
                </CardDescription>
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  const b = await api.createBackup();
                  invalidate();
                  toast.success(`Backup created: ${b.filename}`);
                }}
              >
                <DatabaseBackup className="h-3.5 w-3.5" /> Create Backup
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              {runtimeInfo && (
                <p className="rounded-md border border-border bg-surface-recessed px-3 py-1.5 font-mono text-[11px] text-muted-foreground break-all">
                  {runtimeInfo.db_path}
                </p>
              )}
              {backups.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No database backup snapshots created yet.</p>
              ) : (
                <div className="divide-y divide-border/70 rounded-md border border-border">
                  {backups.map((b) => (
                    <div key={b.filename} className="flex items-center justify-between px-3 py-2 text-[12px]">
                      <div>
                        <p className="font-mono font-medium text-foreground">{b.filename}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatBytes(b.size_bytes)} · {formatLocalDateTime(b.created_at)}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.restoreBackup(b.filename);
                          invalidate();
                          toast.success(`Restored backup: ${b.filename}`);
                        }}
                      >
                        <RotateCcw className="h-3 w-3" /> Restore
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Export & Import</CardTitle>
                <CardDescription>Own your data completely in portable JSON and CSV formats</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const out = await api.exportData('json');
                    downloadTextFile(out.filename, out.content, out.mime);
                    toast.success(`Downloaded ${out.filename}`);
                  }}
                >
                  <Download className="h-3.5 w-3.5" /> Export Full JSON
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handleImportFile(e)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" /> Import JSON
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <NativeSelect
                  value={csvTable}
                  onChange={(e) => setCsvTable(e.target.value)}
                  className="h-8 w-[170px] font-mono text-[11.5px]"
                >
                  {CSV_TABLES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </NativeSelect>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const out = await api.exportData('csv', csvTable);
                    downloadTextFile(out.filename, out.content, out.mime);
                    toast.success(`Downloaded ${out.filename}`);
                  }}
                >
                  <Download className="h-3.5 w-3.5" /> Export CSV
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Danger Zone */}
          <Card className="border-destructive/35">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-1.5 text-destructive">
                  <AlertTriangle className="h-4 w-4" /> Delete All Personal Data
                </CardTitle>
                <CardDescription>
                  Erases all sessions, tasks, routines, journal entries, projects, coding logs, AI history, and resets XP/streaks to zero. An automatic safety backup snapshot is saved beforehand.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5 sm:flex-row sm:items-center max-w-xl">
              <Input
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="Type DELETE ANUSASANAM DATA to confirm"
                className="font-mono text-[12px]"
              />
              <Button
                variant="destructive"
                disabled={deleteConfirm !== 'DELETE ANUSASANAM DATA'}
                onClick={async () => {
                  try {
                    await api.deleteAllPersonalData(deleteConfirm);
                    setDeleteConfirm('');
                    invalidate();
                    toast.success('All personal records cleared (safety backup preserved)');
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Failed to erase data');
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Wipe Data
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
