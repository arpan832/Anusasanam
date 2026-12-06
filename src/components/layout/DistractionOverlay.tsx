import { AlertTriangle, Pause, ShieldAlert, Square, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/backend';
import { useInvalidateRegain } from '@/lib/queries';
import { useAppStore } from '@/stores/appStore';

export function DistractionOverlay() {
  const alert = useAppStore((s) => s.distractionAlert);
  const setAlert = useAppStore((s) => s.setDistractionAlert);
  const invalidate = useInvalidateRegain();

  const handleDismiss = async () => {
    if (!alert) return;
    try {
      await api.logInterruption({
        focus_session_id: alert.sessionId,
        process_name: alert.processes[0]?.name ?? '',
        reason: 'Configured distracting app detected',
        action_taken: 'dismissed',
      });
      invalidate();
    } catch {
      // non-blocking
    }
    setAlert(null);
  };

  const handleCloseApp = async (name: string) => {
    if (!alert) return;
    try {
      const res = await api.closeDistractingApp(name, alert.sessionId);
      toast.success(`Closed ${res.closed_count} instance(s) of ${name}`);
      invalidate();
      setAlert(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to close application');
    }
  };

  const handleEmergencyPause = async () => {
    if (!alert?.sessionId) return;
    try {
      await api.pauseFocusSession(alert.sessionId);
      await api.logInterruption({
        focus_session_id: alert.sessionId,
        process_name: alert.processes[0]?.name ?? '',
        reason: 'Emergency pause triggered from focus overlay',
        action_taken: 'paused_session',
      });
      invalidate();
      toast.info('Focus session paused');
      setAlert(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to pause session');
    }
  };

  const handleEndSession = async () => {
    if (!alert?.sessionId) return;
    try {
      await api.abortFocusSession(alert.sessionId, 'Ended from distraction overlay');
      await api.logInterruption({
        focus_session_id: alert.sessionId,
        process_name: alert.processes[0]?.name ?? '',
        reason: 'Session ended from focus overlay',
        action_taken: 'ended_session',
      });
      invalidate();
      toast.info('Focus session ended');
      setAlert(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to end session');
    }
  };

  return (
    <AnimatePresence>
      {alert && alert.processes.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          className="fixed bottom-4 right-4 z-[65] w-[390px] max-w-[calc(100vw-2rem)] rounded-xl border border-amber-500/35 bg-popover p-4 shadow-desktop-lg"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-400">
              <ShieldAlert className="h-4.5 w-4.5 shrink-0" />
              <span className="text-[13px] font-semibold">Distracting App Detected</span>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              className="rounded p-0.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              aria-label="Dismiss distraction alert"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Your active focus session detected an app on your distraction list. You stay in full control—nothing is terminated automatically.
          </p>
          <div className="mt-3 space-y-1.5">
            {alert.processes.map((proc) => (
              <div
                key={`${proc.pid}-${proc.name}`}
                className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface-recessed px-2.5 py-1.5"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="truncate font-mono text-[12px]">{proc.name}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    PID {proc.pid}
                  </Badge>
                </div>
                {alert.canTerminate && (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => void handleCloseApp(proc.name)}
                  >
                    Close App
                  </Button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
            <Button size="sm" variant="secondary" onClick={handleDismiss}>
              Log & Dismiss
            </Button>
            {alert.sessionId && (
              <>
                <Button size="sm" variant="outline" onClick={handleEmergencyPause}>
                  <Pause className="h-3 w-3" /> Pause Focus
                </Button>
                <Button size="sm" variant="ghost" className="text-destructive" onClick={handleEndSession}>
                  <Square className="h-3 w-3" /> End
                </Button>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
