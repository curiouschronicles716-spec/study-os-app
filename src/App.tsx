import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { InputAssistProvider } from './context/InputAssistContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { AppShell } from './components/layout/AppShell';
import { FocusOverlay } from './components/focus/FocusOverlay';
import { HomeView } from './views/HomeView';
import { PlannerView } from './views/PlannerView';
import { AcademicsView } from './views/AcademicsView';
import { RevisionView } from './views/RevisionView';
import { AnalyticsView } from './views/AnalyticsView';
import { AIAssistantView } from './views/AIAssistantView';
import { SettingsView } from './views/SettingsView';

const MainWorkspace: React.FC = () => {
  const { activeTab } = useApp();

  return (
    <AppShell>
      {activeTab === 'home' && <HomeView />}
      {activeTab === 'planner' && <PlannerView />}
      {activeTab === 'academics' && <AcademicsView />}
      {activeTab === 'revision' && <RevisionView />}
      {activeTab === 'analytics' && <AnalyticsView />}
      {activeTab === 'assistant' && <AIAssistantView />}
      {activeTab === 'settings' && <SettingsView />}
      <FocusOverlay />
    </AppShell>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthGate>
        {(user) => (
          <AppProvider user={user}>
            <InputAssistProvider>
              <MainWorkspace />
            </InputAssistProvider>
          </AppProvider>
        )}
      </AuthGate>
    </ErrorBoundary>
  );
}
