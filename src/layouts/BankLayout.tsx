import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Droplets,
  ArrowLeftRight,
  Sparkles,
  ClipboardList,
  Settings,
  LogOut,
  HeartPulse,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const BANK_NAV = [
  { to: '/bank/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/bank/inventory', label: 'Inventory', icon: Droplets },
  { to: '/bank/recommendations', label: 'Recommendations', icon: Sparkles },
  { to: '/bank/requests', label: 'Requests & Offers', icon: ClipboardList },
  { to: '/bank/transfers', label: 'Transfers', icon: ArrowLeftRight },
  { to: '/bank/settings', label: 'Profile & Target Stock', icon: Settings },
];

export function BankLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-red-700 text-white flex items-center justify-center shrink-0">
            <HeartPulse className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight text-slate-900 whitespace-nowrap">
            PulseLink
          </span>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible flex-1">
          {BANK_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-red-50 text-red-800 border border-red-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 hidden lg:block">
          <div className="text-xs font-semibold text-slate-900 truncate">{user?.bankName}</div>
          <div className="text-xs text-slate-500 truncate mt-0.5">{user?.email}</div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-500">Tamil Nadu Blood Bank Portal</p>
            <h1 className="text-base font-semibold text-slate-900 truncate">
              {user?.bankName || 'Blood Bank Operations'}
            </h1>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-600">{user?.name}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 md:p-6 max-w-[1400px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
