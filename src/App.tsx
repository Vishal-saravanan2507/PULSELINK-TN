import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { AdminLayout } from './layouts/AdminLayout';
import { BankLayout } from './layouts/BankLayout';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { LoginPage } from './pages/LoginPage';
import { AdminAnalytics } from './pages/admin/AdminAnalytics';
import { AdminAuditLogs } from './pages/admin/AdminAuditLogs';
import { AdminBanks } from './pages/admin/AdminBanks';
import { AdminInventory } from './pages/admin/AdminInventory';
import { AdminOverview } from './pages/admin/AdminOverview';
import { AdminRequests } from './pages/admin/AdminRequests';
import { AdminSettings } from './pages/admin/AdminSettings';
import { AdminTransfers } from './pages/admin/AdminTransfers';
import { BankDashboard } from './pages/bank/BankDashboard';
import { BankInventory } from './pages/bank/BankInventory';
import { BankRecommendations } from './pages/bank/BankRecommendations';
import { BankRequests } from './pages/bank/BankRequests';
import { BankSettings } from './pages/bank/BankSettings';
import { BankTransfers } from './pages/bank/BankTransfers';

function RequireRole({ role, children }: { role: 'admin' | 'bank'; children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        Verifying session...
      </div>
    );
  }
  if (!user) {
    return <Navigate to={role === 'admin' ? '/admin/login' : '/login'} replace />;
  }
  if (user.role !== role) {
    return <Navigate to={user.role === 'admin' ? '/admin/overview' : '/bank/dashboard'} replace />;
  }
  return <>{children}</>;
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading PulseLink...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.role === 'admin' ? '/admin/overview' : '/bank/dashboard'} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/admin/login" element={<AdminLoginPage />} />

            {/* Blood Bank Module */}
            <Route
              path="/bank"
              element={
                <RequireRole role="bank">
                  <BankLayout />
                </RequireRole>
              }
            >
              <Route index element={<Navigate to="/bank/dashboard" replace />} />
              <Route path="dashboard" element={<BankDashboard />} />
              <Route path="inventory" element={<BankInventory />} />
              <Route path="recommendations" element={<BankRecommendations />} />
              <Route path="requests" element={<BankRequests />} />
              <Route path="transfers" element={<BankTransfers />} />
              <Route path="settings" element={<BankSettings />} />
            </Route>

            {/* Single Admin Module */}
            <Route
              path="/admin"
              element={
                <RequireRole role="admin">
                  <AdminLayout />
                </RequireRole>
              }
            >
              <Route index element={<Navigate to="/admin/overview" replace />} />
              <Route path="overview" element={<AdminOverview />} />
              <Route path="banks" element={<AdminBanks />} />
              <Route path="inventory" element={<AdminInventory />} />
              <Route path="transfers" element={<AdminTransfers />} />
              <Route path="requests" element={<AdminRequests />} />
              <Route path="analytics" element={<AdminAnalytics />} />
              <Route path="settings" element={<AdminSettings />} />
              <Route path="audit-logs" element={<AdminAuditLogs />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
