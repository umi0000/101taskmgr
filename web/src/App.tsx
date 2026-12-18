import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { AppProvider, useApp } from './context/AppContext';
import { AdminSettingsPage } from './pages/AdminSettingsPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { LoginPage } from './pages/LoginPage';
import { OidcCallbackPage } from './pages/OidcCallbackPage';
import { ResourceFormPage } from './pages/ResourceFormPage';
import { ResourcesPage } from './pages/ResourcesPage';
import { SetupCredentialsPage } from './pages/SetupCredentialsPage';
import { TaskDetailPage } from './pages/TaskDetailPage';
import { TaskFormPage } from './pages/TaskFormPage';
import { TasksPage } from './pages/TasksPage';

function FullPageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-white">
      <div className="flex items-center gap-2.5 text-sm text-[#6B7280]">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#E5E7EB] border-t-brand" />
        <span>加载中...</span>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, requireCredentialSetup, loading } = useApp();
  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (requireCredentialSetup) return <Navigate to="/setup-credentials" replace />;
  return <>{children}</>;
}

function RequireAdminSetupAccess({ children }: { children: ReactNode }) {
  const { user, loading } = useApp();
  if (loading) return <FullPageLoader />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'admin') return <Navigate to="/tasks" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { isAdmin } = useApp();
  if (!isAdmin) return <Navigate to="/tasks" replace />;
  return <>{children}</>;
}

function RequireTaskManage({ children }: { children: ReactNode }) {
  const { canManageTasks } = useApp();
  if (!canManageTasks) return <Navigate to="/tasks" replace />;
  return <>{children}</>;
}

function RequireResourceManage({ children }: { children: ReactNode }) {
  const { canManageResources } = useApp();
  if (!canManageResources) return <Navigate to="/resources" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/oidc/callback" element={<OidcCallbackPage />} />
      <Route
        path="/setup-credentials"
        element={
          <RequireAdminSetupAccess>
            <SetupCredentialsPage />
          </RequireAdminSetupAccess>
        }
      />

      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Navigate to="/tasks" replace />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route
          path="/tasks/new"
          element={
            <RequireTaskManage>
              <TaskFormPage />
            </RequireTaskManage>
          }
        />
        <Route path="/tasks/:id" element={<TaskDetailPage />} />
        <Route
          path="/tasks/:id/edit"
          element={
            <RequireTaskManage>
              <TaskFormPage />
            </RequireTaskManage>
          }
        />

        <Route path="/resources" element={<ResourcesPage />} />
        <Route
          path="/resources/new"
          element={
            <RequireResourceManage>
              <ResourceFormPage />
            </RequireResourceManage>
          }
        />
        <Route
          path="/resources/:id/edit"
          element={
            <RequireResourceManage>
              <ResourceFormPage />
            </RequireResourceManage>
          }
        />

        <Route
          path="/admin/users"
          element={
            <RequireAdmin>
              <AdminUsersPage />
            </RequireAdmin>
          }
        />
        <Route
          path="/admin/settings"
          element={
            <RequireAdmin>
              <AdminSettingsPage />
            </RequireAdmin>
          }
        />
      </Route>

      <Route path="*" element={<Navigate to="/tasks" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <AppRoutes />
      </AppProvider>
    </BrowserRouter>
  );
}
