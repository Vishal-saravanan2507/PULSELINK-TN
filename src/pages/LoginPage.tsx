import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { HeartPulse, Lock, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiFetch, ApiError } from '../lib/api';
import type { AuthUser } from '../types';

export function LoginPage() {
  const { user, loading, setAuthenticatedUser } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  useEffect(() => {
    apiFetch<{ needsBootstrap: boolean }>('/api/auth/admin/status')
      .then((res) => setNeedsBootstrap(res.needsBootstrap))
      .catch(() => {});
  }, []);

  if (!loading && user) {
    return <Navigate to={user.role === 'admin' ? '/admin/overview' : '/bank/dashboard'} replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthenticatedUser(res.user);
      showToast(`Signed in to ${res.user.bankName}`, 'success');
      navigate('/bank/dashboard', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to sign in';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-red-700 text-white flex items-center justify-center shrink-0">
            <HeartPulse className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-display font-bold text-slate-900">PulseLink</h1>
            <p className="text-xs text-slate-500">Tamil Nadu Inter-Blood-Bank Redistribution Network</p>
          </div>
        </div>

        {needsBootstrap && (
          <div className="mb-4 bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-950 space-y-2">
            <div className="font-semibold">Initial Setup Required</div>
            <p className="text-xs text-amber-900">
              No administrator or bank passwords have been initialized yet. Open the Administrator setup page to claim your admin password and set bank login passwords.
            </p>
            <Link
              to="/admin/login"
              className="inline-flex items-center px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              Go to First-Run Admin Setup
            </Link>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Blood Bank Sign In</h2>
          <p className="text-sm text-slate-600 mt-1">
            Sign in with your hospital or blood centre credentials issued by the state network.
          </p>

          {errorMsg && (
            <div
              role="alert"
              className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
            >
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="bank-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                Official Bank Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="bank-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="rgggh.chennai@pulselink.tn.gov.in"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-red-700"
                />
              </div>
            </div>

            <div>
              <label htmlFor="bank-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="bank-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-red-700"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors"
            >
              {submitting ? 'Signing in...' : 'Sign In to Blood Bank Portal'}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-col gap-2 text-xs text-slate-500">
            <p>
              Accounts are provisioned by the state blood transfusion coordinator. Repeated failed attempts temporarily lock access for 15 minutes.
            </p>
            <Link to="/admin/login" className="text-slate-700 hover:text-slate-900 font-medium underline underline-offset-2 w-fit">
              State Administrator Portal
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
