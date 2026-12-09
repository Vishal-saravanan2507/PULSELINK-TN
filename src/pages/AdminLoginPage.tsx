import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiFetch, ApiError } from '../lib/api';
import type { AuthUser } from '../types';

export function AdminLoginPage() {
  const { user, loading, setAuthenticatedUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [statusLoading, setStatusLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  const [name, setName] = useState('State Blood Transfusion Administrator');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [demoBankPassword, setDemoBankPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ needsBootstrap: boolean }>('/api/auth/admin/status')
      .then((res) => setNeedsBootstrap(res.needsBootstrap))
      .catch(() => setNeedsBootstrap(false))
      .finally(() => setStatusLoading(false));
  }, []);

  if (!loading && user) {
    return <Navigate to={user.role === 'admin' ? '/admin/overview' : '/bank/dashboard'} replace />;
  }

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthenticatedUser(res.user);
      showToast('Signed in to Administrator Console', 'success');
      navigate('/admin/overview', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to sign in';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/admin/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          demoBankPassword: demoBankPassword.trim() || undefined,
        }),
      });
      setAuthenticatedUser(res.user);
      showToast('Administrator account initialized and signed in', 'success');
      navigate('/admin/overview', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Initialization failed';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-display font-bold text-white">PulseLink State Control</h1>
            <p className="text-xs text-slate-400">Single Administrator Oversight Portal</p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-lg">
          {statusLoading ? (
            <div className="py-8 text-center text-sm text-slate-500">Checking administrator status...</div>
          ) : needsBootstrap ? (
            <>
              <h2 className="text-lg font-semibold text-slate-900">First-Run Administrator Setup</h2>
              <p className="text-sm text-slate-600 mt-1">
                No administrator credentials are configured in the environment yet. Claim the single state administrator account below; this setup locks permanently once completed.
              </p>

              {errorMsg && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleBootstrap} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="setup-name" className="block text-sm font-medium text-slate-700 mb-1">
                    Administrator Name
                  </label>
                  <input
                    id="setup-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="setup-email" className="block text-sm font-medium text-slate-700 mb-1">
                    Administrator Email
                  </label>
                  <input
                    id="setup-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@pulselink.tn.gov.in"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="setup-password" className="block text-sm font-medium text-slate-700 mb-1">
                    Administrator Password (min 8 chars)
                  </label>
                  <input
                    id="setup-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="setup-bank-pass" className="block text-sm font-medium text-slate-700 mb-1">
                    Optional: Initial Password for Seeded Tamil Nadu Banks
                  </label>
                  <input
                    id="setup-bank-pass"
                    type="password"
                    minLength={8}
                    value={demoBankPassword}
                    onChange={(e) => setDemoBankPassword(e.target.value)}
                    placeholder="Leave blank to configure per bank later"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg"
                >
                  {submitting ? 'Initializing...' : 'Claim Single Admin Account'}
                </button>
              </form>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-slate-900">Administrator Sign In</h2>
              <p className="text-sm text-slate-600 mt-1">
                Restricted to the single state network administrator.
              </p>

              {errorMsg && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleLogin} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="admin-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Administrator Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@pulselink.tn.gov.in"
                      className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="admin-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg"
                >
                  {submitting ? 'Verifying...' : 'Sign In as Administrator'}
                </button>
              </form>
            </>
          )}
          <div className="mt-5 pt-4 border-t border-slate-200 text-xs">
            <Link to="/login" className="text-slate-600 hover:text-slate-900 font-medium underline underline-offset-2">
              Go to Blood Bank Sign In
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
