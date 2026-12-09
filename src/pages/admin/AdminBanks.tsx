import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { jsPDF } from 'jspdf';
import { Check, Copy, FileDown, KeyRound, Plus, Power, RefreshCw, Wand2 } from 'lucide-react';
import { ErrorState, LoadingState } from '../../components/StateViews';
import { StatusBadge } from '../../components/StatusBadge';
import { useToast } from '../../context/ToastContext';
import { apiFetch, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { BankSummary, BankType } from '../../types';

interface CredentialRow {
  bankName: string;
  city: string;
  district: string;
  type: string;
  email: string;
  password: string;
}

function downloadCredentialsSheetPdf(payload: {
  adminEmail: string;
  generatedAt: string;
  credentials: CredentialRow[];
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 36;
  const origin = window.location.origin;

  const drawHeader = (pageNum: number) => {
    doc.setFillColor(185, 28, 28);
    doc.rect(0, 0, pageWidth, 54, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('PulseLink Tamil Nadu — Login Credentials Sheet', margin, 26);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(
      `Generated: ${new Date(payload.generatedAt).toLocaleString()}   |   Confidential: Distribute securely to authorized bank officers only   |   Page ${pageNum}`,
      margin,
      42,
    );
  };

  drawHeader(1);

  let y = 74;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 48, 4, 4, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Portal Access Information', margin + 12, y + 17);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Blood Bank Portal: ${origin}/login`, margin + 12, y + 32);
  doc.text(
    `Admin Portal: ${origin}/admin/login   |   Admin Email: ${payload.adminEmail}   |   Admin Password: Managed separately by Network Admin`,
    margin + 250,
    y + 32,
  );

  y += 66;

  const colWidths = [255, 105, 240, pageWidth - margin * 2 - 600];
  const headers = ['Blood Bank Name', 'City', 'Login Email', 'Password'];

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, topY, pageWidth - margin * 2, 24, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    let x = margin + 8;
    for (let i = 0; i < headers.length; i++) {
      doc.text(headers[i], x, topY + 15);
      x += colWidths[i];
    }
    return topY + 24;
  };

  y = drawTableHeader(y);
  let pageNum = 1;

  for (let idx = 0; idx < payload.credentials.length; idx++) {
    const row = payload.credentials[idx];
    const bankLines = doc.splitTextToSize(row.bankName, colWidths[0] - 14) as string[];
    const rowHeight = Math.max(24, bankLines.length * 12 + 10);

    if (y + rowHeight > pageHeight - 34) {
      doc.addPage();
      pageNum += 1;
      drawHeader(pageNum);
      y = drawTableHeader(72);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, pageWidth - margin * 2, rowHeight, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    let x = margin + 8;
    doc.text(bankLines, x, y + 14);
    x += colWidths[0];
    doc.text(row.city, x, y + 14);
    x += colWidths[1];
    doc.setFont('courier', 'normal');
    doc.text(row.email, x, y + 14);
    x += colWidths[2];
    doc.setFont('courier', 'bold');
    doc.text(row.password, x, y + 14);

    y += rowHeight;
  }

  doc.save('pulselink-bank-credentials.pdf');
}

function downloadSingleBankSlipPdf(bankName: string, email: string, password: string) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 48;
  const origin = window.location.origin;

  doc.setFillColor(185, 28, 28);
  doc.rect(0, 0, pageWidth, 64, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('PulseLink Tamil Nadu — Blood Bank Access Slip', margin, 30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Issued: ${new Date().toLocaleString()}`, margin, 48);

  let y = 100;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 165, 6, 6, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(bankName, margin + 18, y + 28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Portal URL:  ${origin}/login`, margin + 18, y + 60);
  doc.text('Login Email:', margin + 18, y + 88);
  doc.setFont('courier', 'bold');
  doc.text(email, margin + 100, y + 88);

  doc.setFont('helvetica', 'normal');
  doc.text('Password:', margin + 18, y + 116);
  doc.setFont('courier', 'bold');
  doc.text(password, margin + 100, y + 116);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('Keep this credential private. Contact the Tamil Nadu Network Admin for password resets.', margin + 18, y + 146);

  const safeSlug = email.split('@')[0].replace(/[^a-z0-9._-]/gi, '_');
  doc.save(`pulselink-login-${safeSlug}.pdf`);
}

function generateRandomPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%';
  const all = upper + lower + digits + symbols;
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }
  return chars.join('');
}

interface AdminBankRow extends BankSummary {
  account: {
    userId: string;
    name: string;
    email: string;
    isActive: boolean;
    lastLoginAt: string | null;
    isLocked: boolean;
  } | null;
}

export function AdminBanks() {
  const { showToast } = useToast();
  const [banks, setBanks] = useState<AdminBankRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<BankType>('Government');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [lat, setLat] = useState(11.0);
  const [lng, setLng] = useState(78.0);
  const [officerName, setOfficerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [resetTarget, setResetTarget] = useState<AdminBankRow | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmPdfOpen, setConfirmPdfOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const copyText = async (text: string, label: string, idKey?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      if (idKey) {
        setCopiedId(idKey);
        setTimeout(() => setCopiedId((prev) => (prev === idKey ? null : prev)), 2000);
      }
      showToast(`${label} copied to clipboard`, 'success');
    } catch {
      showToast('Clipboard copy failed — copy manually', 'error');
    }
  };

  const loadBanks = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<{ banks: AdminBankRow[] }>('/api/admin/banks');
      setBanks(res.banks);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load banks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBanks();
  }, [loadBanks]);

  const handleCreateBank = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/admin/banks', {
        method: 'POST',
        body: JSON.stringify({
          name,
          type,
          city,
          district,
          address,
          phone,
          lat: Number(lat),
          lng: Number(lng),
          officerName,
          email,
          password,
        }),
      });
      showToast(`Created bank account for ${name}`, 'success');
      setCreateOpen(false);
      setName('');
      setCity('');
      setDistrict('');
      setAddress('');
      setPhone('');
      setOfficerName('');
      setEmail('');
      setPassword('');
      loadBanks();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to create bank', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (b: AdminBankRow) => {
    try {
      await apiFetch(`/api/admin/banks/${b._id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !b.isActive }),
      });
      showToast(`${b.name} ${b.isActive ? 'deactivated' : 'activated'}`, 'info');
      loadBanks();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Status update failed', 'error');
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/banks/${resetTarget._id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      showToast(`Password reset for ${resetTarget.name}`, 'success');
      setResetTarget(null);
      setNewPassword('');
      loadBanks();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Password reset failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotateAndDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      const res = await apiFetch<{
        adminEmail: string;
        generatedAt: string;
        credentials: CredentialRow[];
      }>('/api/admin/banks/rotate-all-passwords', {
        method: 'POST',
      });
      downloadCredentialsSheetPdf(res);
      setConfirmPdfOpen(false);
      showToast('Fresh bank passwords generated and PDF downloaded', 'success');
      loadBanks();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to export credentials PDF', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  if (loading) return <LoadingState rows={6} />;
  if (error) return <ErrorState message={error} onRetry={loadBanks} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Connected Blood Banks ({banks.length})</h2>
          <p className="text-sm text-slate-500">
            Provision bank accounts, toggle active participation, reset passwords, or export a fresh credentials PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadBanks}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setConfirmPdfOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            <FileDown className="w-3.5 h-3.5" />
            Rotate &amp; Download PDF
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Bank Account
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Blood Bank</th>
                <th className="py-3 px-4">Type &amp; Location</th>
                <th className="py-3 px-4">Login Account</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {banks.map((b) => (
                <tr key={b._id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">{b.name}</div>
                    <div className="text-xs text-slate-500">{b.phone}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    <div className="font-medium text-slate-800">
                      {b.city}, {b.district}
                    </div>
                    <div>
                      {b.type} · <span className="font-mono">{b.lat.toFixed(3)}, {b.lng.toFixed(3)}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {b.account ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-slate-900">{b.account.email}</span>
                          <button
                            type="button"
                            onClick={() => copyText(b.account!.email, 'Login email', b._id)}
                            className="p-1 text-slate-400 hover:text-slate-700 rounded"
                            title="Copy login email"
                            aria-label={`Copy email for ${b.name}`}
                          >
                            {copiedId === b._id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <div className="text-slate-500">
                          Last login: {formatDateTime(b.account.lastLoginAt)}
                          {b.account.isLocked && ' · Locked'}
                        </div>
                      </>
                    ) : (
                      <span className="text-amber-700">No login account configured</span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <StatusBadge status={b.isActive ? 'active' : 'inactive'} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {b.account && (
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(b);
                            setNewPassword('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Reset Password
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                      >
                        <Power className="w-3.5 h-3.5" />
                        {b.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Bank Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-semibold text-slate-900">Create Blood Bank &amp; Login Account</h3>
            <form onSubmit={handleCreateBank} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Blood Bank Name</label>
                  <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                  <select value={type} onChange={(e) => setType(e.target.value as BankType)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    <option value="Government">Government</option>
                    <option value="Red Cross">Red Cross</option>
                    <option value="Private">Private</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input type="text" required value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input type="text" required value={city} onChange={(e) => setCity(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">District</label>
                  <input type="text" required value={district} onChange={(e) => setDistrict(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Address</label>
                  <input type="text" required value={address} onChange={(e) => setAddress(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Latitude (TN)</label>
                  <input type="number" step="any" required value={lat} onChange={(e) => setLat(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Longitude (TN)</label>
                  <input type="number" step="any" required value={lng} onChange={(e) => setLng(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Officer Name</label>
                  <input type="text" required value={officerName} onChange={(e) => setOfficerName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Login Email</label>
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">Initial Password (min 8 chars)</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPassword(generateRandomPassword())}
                        className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800"
                      >
                        <Wand2 className="w-3 h-3" />
                        Generate
                      </button>
                      {email && password && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(`Bank: ${name || 'PulseLink'}\nEmail: ${email}\nPassword: ${password}`, 'Credentials')
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                          >
                            <Copy className="w-3 h-3" />
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadSingleBankSlipPdf(name || 'PulseLink Blood Bank', email, password)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                          >
                            <FileDown className="w-3 h-3" />
                            PDF Slip
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg">
                  {submitting ? 'Creating...' : 'Create Bank Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Reset Bank Password</h3>
            <p className="text-xs text-slate-500 mt-1">
              {resetTarget.name} ({resetTarget.account?.email})
            </p>
            <form onSubmit={handleResetPassword} className="mt-4 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">New Password (min 8 chars)</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setNewPassword(generateRandomPassword())}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800"
                    >
                      <Wand2 className="w-3 h-3" />
                      Generate
                    </button>
                    {newPassword && resetTarget.account?.email && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              `Bank: ${resetTarget.name}\nEmail: ${resetTarget.account!.email}\nPassword: ${newPassword}`,
                              'Credentials',
                            )
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                        >
                          <Copy className="w-3 h-3" />
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadSingleBankSlipPdf(resetTarget.name, resetTarget.account!.email, newPassword)
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                        >
                          <FileDown className="w-3 h-3" />
                          PDF Slip
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setResetTarget(null)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg">
                  Cancel
                </button>
                <button type="submit" disabled={submitting} className="px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">
                  {submitting ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rotate & Download Credentials PDF Modal */}
      {confirmPdfOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Generate &amp; Download Credentials PDF</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              For security, existing passwords are encrypted and cannot be read back. Clicking below will assign fresh, unique strong passwords to all {banks.length} connected blood bank accounts and download a formatted PDF sheet ready to hand out to bank officers. Your Admin password will remain unchanged.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => setConfirmPdfOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleRotateAndDownloadPdf}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg"
              >
                <FileDown className="w-4 h-4" />
                {exportingPdf ? 'Generating PDF...' : 'Generate & Download PDF'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
