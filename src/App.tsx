import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { useSettingsQuery } from '@/lib/queries';
import { AchievementsPage } from '@/pages/AchievementsPage';
import { AiPage } from '@/pages/AiPage';
import { AnalyticsPage } from '@/pages/AnalyticsPage';
import { FocusPage } from '@/pages/FocusPage';
import { JournalPage } from '@/pages/JournalPage';
import { OverviewPage } from '@/pages/OverviewPage';
import { ProjectsPage } from '@/pages/ProjectsPage';
import { RoutinePage } from '@/pages/RoutinePage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useAppStore } from '@/stores/appStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected UI error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center bg-background p-6 text-center text-foreground">
          <h1 className="text-[18px] font-semibold">Something went wrong in Anusasanam</h1>
          <p className="mt-2 max-w-md text-[13px] text-muted-foreground">{this.state.message}</p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            Your SQLite database was not modified silently.
          </p>
          <Button
            className="mt-5"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              window.location.reload();
            }}
          >
            Reload Interface
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

function ActiveView() {
  const section = useAppStore((s) => s.activeSection);
  switch (section) {
    case 'overview':
      return <OverviewPage />;
    case 'focus':
      return <FocusPage />;
    case 'routine':
      return <RoutinePage />;
    case 'journal':
      return <JournalPage />;
    case 'analytics':
      return <AnalyticsPage />;
    case 'projects':
      return <ProjectsPage />;
    case 'achievements':
      return <AchievementsPage />;
    case 'ai':
      return <AiPage />;
    case 'settings':
      return <SettingsPage />;
    default:
      return <OverviewPage />;
  }
}

function ThemedToaster() {
  const { data: settings } = useSettingsQuery();
  const theme = settings?.['appearance.theme'] === 'light' ? 'light' : 'dark';
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast: 'border border-border-strong bg-popover text-popover-foreground shadow-desktop-lg text-[12.5px]',
        },
      }}
    />
  );
}

export function App() {
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AppShell>
          <ActiveView />
        </AppShell>
        <ThemedToaster />
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}

export default App;
