import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarPlus,
  Check,
  GraduationCap,
  HeartHandshake,
  Lock,
  MessageSquare,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { AiFeatureType, AiMessage, ProposedPlanBlock } from '../../shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, NativeSelect } from '@/components/ui/input';
import { MarkdownView } from '@/components/ui/markdown-view';
import { api } from '@/lib/backend';
import { useInvalidateRegain, useSettingsQuery } from '@/lib/queries';
import { cn, formatLocalDateTime, minutesToHhmm } from '@/lib/utils';
import { useAppStore } from '@/stores/appStore';

const FEATURE_CARDS: {
  id: AiFeatureType;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'daily_review',
    label: 'Daily Review',
    description: 'Completed work, open goals, time split & 1–2 realistic adjustments',
    icon: Sun,
  },
  {
    id: 'weekly_review',
    label: 'Weekly Review',
    description: '7-day trends, strongest day, distraction patterns vs prior week',
    icon: TrendingUp,
  },
  {
    id: 'study_analysis',
    label: 'Study Analysis',
    description: 'Physics, Chemistry & Math hours kept separate from test scores',
    icon: GraduationCap,
  },
  {
    id: 'tomorrow_planner',
    label: 'Tomorrow Planner',
    description: 'Realistic draft schedule requiring your explicit approval',
    icon: CalendarPlus,
  },
  {
    id: 'motivation',
    label: 'Check-In',
    description: 'Calm, grounded encouragement based on real progress—zero guilt',
    icon: HeartHandshake,
  },
];

const SCOPE_TOGGLES: { key: string; label: string }[] = [
  { key: 'ai.scope.focus', label: 'Focus sessions' },
  { key: 'ai.scope.routines', label: 'Routine templates' },
  { key: 'ai.scope.tasks', label: 'Scheduled tasks' },
  { key: 'ai.scope.journal', label: 'Journal entries (excluding locked)' },
  { key: 'ai.scope.subjects', label: 'Subject study hours' },
  { key: 'ai.scope.coding', label: 'Coding activity' },
  { key: 'ai.scope.interruptions', label: 'Distractions & interruptions' },
  { key: 'ai.scope.testScores', label: 'Mock / exam test scores' },
];

function PlanApprovalCard({
  message,
  onDone,
}: {
  message: AiMessage;
  onDone: () => void;
}) {
  const plan = message.proposed_plan;
  const [blocks, setBlocks] = useState<ProposedPlanBlock[]>(plan?.blocks ?? []);
  const [saving, setSaving] = useState(false);

  if (!plan) return null;

  const isPending = message.plan_status === 'pending';

  const approve = async () => {
    if (blocks.length === 0) {
      toast.error('Keep at least one block to apply');
      return;
    }
    setSaving(true);
    try {
      const res = await api.applyProposedPlan(message.id, blocks, plan.target_date);
      toast.success(`Added ${res.created_count} approved block(s) to ${res.target_date}`);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to apply plan');
    } finally {
      setSaving(false);
    }
  };

  const dismiss = async () => {
    setSaving(true);
    try {
      await api.dismissProposedPlan(message.id);
      toast.info('Proposed schedule dismissed — no tasks modified');
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to dismiss plan');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-primary/30 bg-surface-recessed/80 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[12.5px] font-semibold text-foreground">
            Proposed Schedule · <span className="font-mono">{plan.target_date}</span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            Review or remove blocks before approving. Nothing touches your Routine until you approve.
          </p>
        </div>
        {message.plan_status === 'approved' && <Badge variant="success">Approved & Applied</Badge>}
        {message.plan_status === 'dismissed' && <Badge variant="outline">Dismissed</Badge>}
        {isPending && <Badge variant="default">Awaiting Approval</Badge>}
      </div>

      <div className="space-y-1.5">
        {blocks.map((b, idx) => (
          <div
            key={`${b.title}-${idx}`}
            className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11px] text-primary tabular-nums shrink-0">
                {minutesToHhmm(b.start_minute)}–{minutesToHhmm(b.end_minute)}
              </span>
              <span className="truncate font-medium text-foreground">{b.title}</span>
              <Badge variant="outline" className="text-[10px] shrink-0">
                {b.category}
              </Badge>
            </div>
            {isPending && (
              <button
                type="button"
                onClick={() => setBlocks((prev) => prev.filter((_, i) => i !== idx))}
                className="text-muted-foreground hover:text-destructive p-0.5"
                title="Remove block"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {isPending && (
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => void dismiss()}>
            Dismiss
          </Button>
          <Button size="sm" disabled={saving || blocks.length === 0} onClick={() => void approve()}>
            <Check className="h-3.5 w-3.5" /> Approve & Apply ({blocks.length})
          </Button>
        </div>
      )}
    </div>
  );
}

export function AiPage() {
  const { data: settings } = useSettingsQuery();
  const qc = useQueryClient();
  const invalidate = useInvalidateRegain();
  const setSection = useAppStore((s) => s.setActiveSection);

  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  const { data: conversations = [] } = useQuery({
    queryKey: ['ai', 'conversations'],
    queryFn: api.listAiConversations,
  });

  const activeConvId = selectedConvId ?? conversations[0]?.id ?? null;

  const { data: messages = [] } = useQuery({
    queryKey: ['ai', 'messages', activeConvId],
    queryFn: () => api.getAiMessages(activeConvId!),
    enabled: Boolean(activeConvId),
  });

  const aiEnabled = settings?.['ai.enabled'] !== false;
  const activeProvider = settings?.['ai.provider'] ?? 'offline';
  const enabledScopeCount = SCOPE_TOGGLES.filter((s) => settings?.[s.key] !== false).length;

  const runFeature = async (feature: AiFeatureType, customPrompt?: string, newThread = true) => {
    setRunning(true);
    try {
      const res = await api.runAiFeature({
        feature_type: feature,
        prompt: customPrompt,
        conversation_id: newThread ? null : activeConvId,
        provider: activeProvider,
      });
      setSelectedConvId(res.conversation_id);
      setPrompt('');
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Anusasanam AI request failed');
    } finally {
      setRunning(false);
    }
  };

  const toggleSetting = async (key: string, value: unknown) => {
    await api.updateSettings({ [key]: value });
    qc.invalidateQueries({ queryKey: ['settings'] });
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Top Status & Privacy Bar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={aiEnabled ? 'default' : 'destructive'}>
            {aiEnabled ? 'AI Analyst Active' : 'AI Disabled'}
          </Badge>
          <NativeSelect
            value={activeProvider}
            onChange={(e) => void toggleSetting('ai.provider', e.target.value)}
            className="h-7 w-[210px] text-[12px]"
          >
            <option value="offline">Offline Rule-Based Summary</option>
            <option value="ollama">Local Ollama ({settings?.['ai.ollamaModel'] || 'llama3.2'})</option>
            <option value="openai">OpenAI ({settings?.['ai.openaiModel'] || 'gpt-4.1-mini'})</option>
          </NativeSelect>
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-[11.5px] text-muted-foreground hover:border-border-strong hover:text-foreground"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            Privacy: {enabledScopeCount}/{SCOPE_TOGGLES.length} scopes
          </button>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setSection('settings')}>
            <Settings className="h-3.5 w-3.5" /> API Credentials
          </Button>
          {conversations.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={async () => {
                await api.clearAllAiHistory();
                setSelectedConvId(null);
                invalidate();
                toast.success('Deleted all AI conversation history');
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear History
            </Button>
          )}
        </div>
      </div>

      {/* 5 One-Click Analyst Features */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        {FEATURE_CARDS.map((fc) => {
          const Icon = fc.icon;
          return (
            <button
              key={fc.id}
              type="button"
              disabled={running || !aiEnabled}
              onClick={() => void runFeature(fc.id, undefined, true)}
              className="group flex flex-col items-start gap-1.5 rounded-lg border border-border bg-surface p-3 text-left transition-all hover:border-primary/40 hover:bg-surface-elevated disabled:opacity-45"
            >
              <div className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-surface-recessed text-primary group-hover:border-primary/40">
                <Icon className="h-3.5 w-3.5" />
              </div>
              <p className="text-[12.5px] font-semibold text-foreground">{fc.label}</p>
              <p className="text-[11px] leading-snug text-muted-foreground line-clamp-2">
                {fc.description}
              </p>
            </button>
          );
        })}
      </div>

      {/* Main Workspace: Threads + Transcript */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 min-h-[460px]">
        {/* History Rail */}
        <Card className="lg:col-span-3 flex flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-[12.5px]">Conversations</CardTitle>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={() => setSelectedConvId('__new__')}
            >
              + New
            </Button>
          </CardHeader>
          <CardContent className="flex-1 overflow-y-auto space-y-1 max-h-[430px]">
            {conversations.length === 0 ? (
              <p className="py-8 text-center text-[11.5px] text-muted-foreground">
                No history yet.
              </p>
            ) : (
              conversations.map((c) => (
                <div
                  key={c.id}
                  className={cn(
                    'group flex items-center justify-between gap-1 rounded-md px-2.5 py-2 text-left transition-colors',
                    activeConvId === c.id
                      ? 'bg-primary/12 text-foreground border border-primary/25'
                      : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground border border-transparent',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedConvId(c.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-[12px] font-medium">{c.title}</p>
                    <p className="font-mono text-[10px] text-muted-foreground capitalize">
                      {c.provider === 'offline' ? 'offline' : c.provider} · {c.message_count ?? 0} msg
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteAiConversation(c.id);
                      if (selectedConvId === c.id) setSelectedConvId(null);
                      invalidate();
                    }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground hover:text-destructive"
                    title="Delete thread"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Conversation Transcript */}
        <Card className="lg:col-span-9 flex flex-col">
          <div className="flex-1 overflow-y-auto p-4 space-y-4 max-h-[440px]">
            {!aiEnabled ? (
              <EmptyState
                icon={Lock}
                title="Anusasanam AI is disabled"
                description="No data is summarized or transmitted. Re-enable AI anytime inside Privacy Controls."
                action={
                  <Button size="sm" onClick={() => setPrivacyOpen(true)}>
                    Open Privacy Controls
                  </Button>
                }
              />
            ) : !activeConvId || activeConvId === '__new__' || messages.length === 0 ? (
              <EmptyState
                icon={Sparkles}
                title="Personal Performance Analyst"
                description={
                  activeProvider === 'offline'
                    ? 'Currently in Offline Rule-Based mode (no external LLM). Click any of the 5 review cards above to inspect your real SQLite records—or connect OpenAI / local Ollama in Settings.'
                    : `Connected provider: ${activeProvider}. Only authorized data scopes are shared, and journal entries marked private are strictly excluded.`
                }
              />
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    'rounded-lg border p-3.5',
                    m.role === 'user'
                      ? 'ml-8 border-border bg-surface-elevated/80'
                      : 'mr-2 border-border bg-surface-recessed/40',
                  )}
                >
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground flex items-center gap-1.5">
                      {m.role === 'user' ? (
                        <>
                          <MessageSquare className="h-3 w-3" /> You
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3 w-3 text-primary" />
                          {m.context_summary?.is_offline_deterministic
                            ? 'Anusasanam · Offline Snapshot (No LLM)'
                            : `Anusasanam AI · ${m.context_summary?.provider_used ?? 'assistant'}`}
                        </>
                      )}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums">
                      {formatLocalDateTime(m.created_at)}
                    </span>
                  </div>
                  {m.role === 'user' ? (
                    <p className="text-[13px] text-foreground">{m.content}</p>
                  ) : (
                    <>
                      <MarkdownView content={m.content} />
                      {m.context_summary && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-[10.5px] text-muted-foreground">
                          <ShieldCheck className="h-3 w-3 text-primary" />
                          <span>Shared:</span>
                          {m.context_summary.scopes_shared.map((sc) => (
                            <Badge key={sc} variant="outline" className="text-[9.5px] font-mono">
                              {sc}
                            </Badge>
                          ))}
                          {m.context_summary.excluded_journal_count > 0 && (
                            <Badge variant="warning" className="text-[9.5px] font-mono">
                              {m.context_summary.excluded_journal_count} private excluded
                            </Badge>
                          )}
                        </div>
                      )}
                      {m.proposed_plan && (
                        <PlanApprovalCard message={m} onDone={() => invalidate()} />
                      )}
                    </>
                  )}
                </div>
              ))
            )}
            {running && (
              <div className="rounded-lg border border-primary/25 bg-primary/[0.04] px-3.5 py-3 text-[12.5px] text-primary animate-pulse">
                Analyzing authorized SQLite records...
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!prompt.trim() || running || !aiEnabled) return;
              void runFeature('chat', prompt.trim(), activeConvId === '__new__' || !activeConvId);
            }}
            className="flex items-center gap-2 border-t border-border p-3"
          >
            <Input
              value={prompt}
              disabled={running || !aiEnabled}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                activeProvider === 'offline'
                  ? 'Ask or click a review card above (configure OpenAI / Ollama for full chat)...'
                  : 'Ask Anusasanam AI about your focus patterns, study balance, or tomorrow’s plan...'
              }
              className="flex-1"
            />
            <Button type="submit" disabled={running || !aiEnabled || !prompt.trim()}>
              <Send className="h-3.5 w-3.5" /> Send
            </Button>
          </form>
        </Card>
      </div>

      {/* Privacy & Data Authorization Dialog */}
      <Dialog open={privacyOpen} onOpenChange={setPrivacyOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anusasanam AI Privacy & Data Scopes</DialogTitle>
            <DialogDescription>
              Control exactly which local SQLite tables Anusasanam AI may read. Individual journal entries locked with the privacy icon are always excluded.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="flex items-center justify-between rounded-md border border-border bg-surface-recessed px-3 py-2.5">
              <div>
                <p className="text-[13px] font-medium text-foreground">Enable Anusasanam AI</p>
                <p className="text-[11px] text-muted-foreground">Turn off to block all AI features completely</p>
              </div>
              <Switch
                checked={aiEnabled}
                onCheckedChange={(v) => void toggleSetting('ai.enabled', v)}
              />
            </label>

            <label className="flex items-center justify-between rounded-md border border-amber-500/25 bg-amber-500/[0.04] px-3 py-2.5">
              <div>
                <p className="text-[13px] font-medium text-foreground">External AI Consent (OpenAI)</p>
                <p className="text-[11px] text-muted-foreground">
                  Required before sending authorized summaries to external OpenAI API
                </p>
              </div>
              <Switch
                checked={Boolean(settings?.['ai.externalConsent'])}
                onCheckedChange={(v) => void toggleSetting('ai.externalConsent', v)}
              />
            </label>

            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Authorized Data Categories
              </p>
              {SCOPE_TOGGLES.map((sc) => (
                <label
                  key={sc.key}
                  className="flex items-center justify-between rounded-md border border-border/70 px-3 py-1.5 text-[12.5px]"
                >
                  <span>{sc.label}</span>
                  <Switch
                    checked={settings?.[sc.key] !== false}
                    onCheckedChange={(v) => void toggleSetting(sc.key, v)}
                  />
                </label>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => setPrivacyOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
