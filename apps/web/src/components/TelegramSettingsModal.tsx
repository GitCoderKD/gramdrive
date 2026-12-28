import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  KeyRound,
  Lock,
  Palette,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  bytesToHex,
  decodeKeyBackup,
  encodeKeyBackup,
  generateContentKey,
  type StorageChannelInfo,
} from '@gramdrive/core';
import {
  completePhoneLogin,
  ensureStorageChannel,
  listStorageChannels,
  startPhoneLogin,
} from '../lib/telegramClient';

export type AccentTheme = 'blue' | 'teal' | 'violet' | 'emerald' | 'rose' | 'amber';
export type ThemeMode = 'light' | 'dark' | 'system';

interface TelegramSettingsModalProps {
  initialTab?: 'telegram' | 'encryption' | 'appearance' | 'cloudflare';
  mode: 'demo' | 'telegram';
  userName?: string;
  userHandle?: string;
  activeChannel?: StorageChannelInfo | null;
  themeMode: ThemeMode;
  accent: AccentTheme;
  encryptUploads: boolean;
  hasEncryptionKey: boolean;
  workerUrl: string;
  ownerToken: string;
  onThemeChange: (mode: ThemeMode) => void;
  onAccentChange: (accent: AccentTheme) => void;
  onToggleEncryptUploads: (enabled: boolean) => void;
  onSetEncryptionKey: (key: Uint8Array | null) => Promise<void>;
  onSaveCloudflare: (workerUrl: string, ownerToken: string) => Promise<void>;
  onConnected: (channel: StorageChannelInfo, userName: string, userHandle: string) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const ACCENTS: Array<{ id: AccentTheme; label: string; color: string }> = [
  { id: 'blue', label: 'Google Blue', color: '#0b57d0' },
  { id: 'teal', label: 'Teal', color: '#006a6a' },
  { id: 'violet', label: 'Material Violet', color: '#6750a4' },
  { id: 'emerald', label: 'Emerald', color: '#146c2e' },
  { id: 'rose', label: 'Rose', color: '#b3265e' },
  { id: 'amber', label: 'Amber', color: '#995500' },
];

export const TelegramSettingsModal: React.FC<TelegramSettingsModalProps> = ({
  initialTab = 'telegram',
  mode,
  userName,
  userHandle,
  activeChannel,
  themeMode,
  accent,
  encryptUploads,
  hasEncryptionKey,
  workerUrl,
  ownerToken,
  onThemeChange,
  onAccentChange,
  onToggleEncryptUploads,
  onSetEncryptionKey,
  onSaveCloudflare,
  onConnected,
  onDisconnect,
  onSyncNow,
  onToast,
  onClose,
}) => {
  const [tab, setTab] = useState(initialTab);

  // Telegram auth state
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password2fa, setPassword2fa] = useState('');
  const [phoneCodeHash, setPhoneCodeHash] = useState('');
  const [step, setStep] = useState<'creds' | 'code' | '2fa'>('creds');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [channels, setChannels] = useState<StorageChannelInfo[]>([]);

  // Encryption state
  const [passphrase, setPassphrase] = useState('');
  const [hint, setHint] = useState('');
  const [encBusy, setEncBusy] = useState(false);
  const [keyExportHex, setKeyExportHex] = useState('');

  // Cloudflare state
  const [cfUrl, setCfUrl] = useState(workerUrl);
  const [cfToken, setCfToken] = useState(ownerToken);
  const [cfStatus, setCfStatus] = useState('');

  const handleSendCode = async () => {
    setAuthError('');
    const numId = Number(apiId.trim());
    if (!Number.isInteger(numId) || numId <= 0 || !apiHash.trim() || !phone.trim()) {
      setAuthError('Enter a valid numeric api_id, api_hash, and phone number (with country code).');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await startPhoneLogin(numId, apiHash.trim(), phone.trim());
      setPhoneCodeHash(res.phoneCodeHash);
      setStep('code');
      onToast('Verification code sent to your Telegram app.');
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : String(e));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCompleteLogin = async () => {
    setAuthError('');
    setAuthBusy(true);
    try {
      const res = await completePhoneLogin(
        Number(apiId.trim()),
        apiHash.trim(),
        phone.trim(),
        phoneCodeHash,
        code.trim(),
        step === '2fa' ? password2fa : undefined,
      );
      const ch = await ensureStorageChannel();
      await onConnected(ch, res.userName, res.userHandle);
      onToast(`Connected as ${res.userName}!`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === '2FA_REQUIRED') {
        setStep('2fa');
        setAuthError('Two-step verification enabled — enter your Telegram cloud password.');
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoadChannels = async () => {
    try {
      const list = await listStorageChannels();
      setChannels(list);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Failed to list channels');
    }
  };

  const handleSetupEncryption = async () => {
    if (passphrase.length < 6) {
      onToast('Passphrase must be at least 6 characters.');
      return;
    }
    setEncBusy(true);
    try {
      const key = generateContentKey();
      const backup = await encodeKeyBackup(key, passphrase, hint);
      await onSetEncryptionKey(key);
      onToggleEncryptUploads(true);
      setKeyExportHex(bytesToHex(key));

      // Trigger downloadable TDKB recovery file
      const blob = new Blob([backup.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'teledrive.keybackup';
      a.click();
      URL.revokeObjectURL(url);
      onToast('AES-256-GCM encryption enabled & teledrive.keybackup downloaded!');
    } finally {
      setEncBusy(false);
    }
  };

  const handleRestoreKeyBackup = async (file: File) => {
    if (!passphrase) {
      onToast('Enter your recovery passphrase first.');
      return;
    }
    setEncBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const key = await decodeKeyBackup(bytes, passphrase);
      await onSetEncryptionKey(key);
      onToast('Content key restored from TDKB backup!');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Invalid passphrase or backup file.');
    } finally {
      setEncBusy(false);
    }
  };

  const handleTestWorker = async () => {
    if (!cfUrl.trim()) {
      setCfStatus('Enter your deployed Worker URL first.');
      return;
    }
    try {
      const res = await fetch(`${cfUrl.trim().replace(/\/$/, '')}/api/health`);
      const json = (await res.json()) as { ok?: boolean; botStreamingEnabled?: boolean };
      if (json.ok) {
        setCfStatus(
          `Connected! Bot API streaming: ${json.botStreamingEnabled ? 'Enabled (≤20 MB direct)' : 'Disabled (MTProto only)'}`,
        );
      } else {
        setCfStatus('Worker responded without ok=true.');
      }
    } catch (e) {
      setCfStatus(`Connection failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="gd-backdrop" onClick={onClose}>
      <div className="gd-dialog wide" onClick={(e) => e.stopPropagation()}>
        <div className="gd-dialog-head">
          <h2 className="gd-dialog-title">Settings &amp; Storage</h2>
          <button className="gd-icon-btn sm" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="gd-dialog-body">
          <div className="gd-settings-tabs">
            <button className={`gd-settings-tab ${tab === 'telegram' ? 'active' : ''}`} onClick={() => setTab('telegram')}>
              <Send size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
              Telegram
            </button>
            <button className={`gd-settings-tab ${tab === 'encryption' ? 'active' : ''}`} onClick={() => setTab('encryption')}>
              <Lock size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
              Encryption
            </button>
            <button className={`gd-settings-tab ${tab === 'appearance' ? 'active' : ''}`} onClick={() => setTab('appearance')}>
              <Palette size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
              Material 3
            </button>
            <button className={`gd-settings-tab ${tab === 'cloudflare' ? 'active' : ''}`} onClick={() => setTab('cloudflare')}>
              <Cloud size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
              Cloudflare
            </button>
          </div>

          {tab === 'telegram' && (
            <div>
              {mode === 'telegram' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div
                    style={{
                      background: 'var(--md-success-container)',
                      color: 'var(--md-on-surface)',
                      padding: 16,
                      borderRadius: 16,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    <CheckCircle2 size={24} color="var(--md-success)" />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600 }}>Connected to Telegram ({userName})</div>
                      <div className="md-hint">
                        {userHandle} · Active drive channel: <strong>{activeChannel?.title || 'TeleDrive'}</strong>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="md-btn md-btn-tonal" onClick={onSyncNow}>
                      <RefreshCw size={16} /> Sync now
                    </button>
                    <button className="md-btn md-btn-outlined" onClick={handleLoadChannels}>
                      Switch Drive Channel
                    </button>
                    <button
                      className="md-btn md-btn-text"
                      style={{ color: 'var(--md-error)', marginLeft: 'auto' }}
                      onClick={onDisconnect}
                    >
                      Disconnect &amp; return to Sandbox
                    </button>
                  </div>

                  {channels.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="md-label">Select Telegram Storage Channel</div>
                      {channels.map((ch) => (
                        <button
                          key={ch.id}
                          className={`gd-nav-item ${activeChannel?.id === ch.id ? 'active' : ''}`}
                          onClick={() => onConnected(ch, userName || 'Telegram User', userHandle || '')}
                        >
                          <Cloud size={16} />
                          <span className="gd-nav-item-label">{ch.title}</span>
                          {ch.isDefault && <span className="gd-nav-badge">Drive</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <div
                    style={{
                      background: 'var(--md-surface-container-low)',
                      padding: 14,
                      borderRadius: 14,
                      fontSize: 13,
                      lineHeight: 1.5,
                      marginBottom: 16,
                    }}
                  >
                    <strong>Bring your own Telegram API keys</strong> (100% private — stored only in your browser IndexedDB and sent solely to Telegram over WSS). Get them free at{' '}
                    <a href="https://my.telegram.org" target="_blank" rel="noreferrer">
                      my.telegram.org
                    </a>{' '}
                    → <em>API development tools</em>.
                  </div>

                  {authError && (
                    <div style={{ background: 'var(--md-error-container)', color: 'var(--md-on-error-container)', padding: '10px 14px', borderRadius: 12, fontSize: 13, marginBottom: 12 }}>
                      {authError}
                    </div>
                  )}

                  {step === 'creds' && (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
                        <div className="md-field">
                          <label className="md-label">api_id</label>
                          <input className="md-input" placeholder="12345678" value={apiId} onChange={(e) => setApiId(e.target.value)} />
                        </div>
                        <div className="md-field">
                          <label className="md-label">api_hash</label>
                          <input className="md-input" placeholder="0123456789abcdef..." value={apiHash} onChange={(e) => setApiHash(e.target.value)} />
                        </div>
                      </div>
                      <div className="md-field">
                        <label className="md-label">Phone number (international format)</label>
                        <input className="md-input" placeholder="+1 555 019 2834" value={phone} onChange={(e) => setPhone(e.target.value)} />
                      </div>
                      <button className="md-btn md-btn-filled" onClick={handleSendCode} disabled={authBusy}>
                        <Send size={15} /> {authBusy ? 'Connecting…' : 'Send login code'}
                      </button>
                    </>
                  )}

                  {(step === 'code' || step === '2fa') && (
                    <>
                      <div className="md-field">
                        <label className="md-label">Telegram login code</label>
                        <input className="md-input" placeholder="12345" value={code} onChange={(e) => setCode(e.target.value)} />
                      </div>
                      {step === '2fa' && (
                        <div className="md-field">
                          <label className="md-label">Two-step verification password</label>
                          <input type="password" className="md-input" value={password2fa} onChange={(e) => setPassword2fa(e.target.value)} />
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="md-btn md-btn-text" onClick={() => setStep('creds')}>Back</button>
                        <button className="md-btn md-btn-filled" onClick={handleCompleteLogin} disabled={authBusy}>
                          {authBusy ? 'Signing in…' : 'Sign in & create TeleDrive channel'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'encryption' && (
            <div>
              <div
                style={{
                  background: 'var(--md-surface-container-low)',
                  padding: 14,
                  borderRadius: 14,
                  fontSize: 13,
                  lineHeight: 1.5,
                  marginBottom: 16,
                  display: 'flex',
                  gap: 10,
                }}
              >
                <ShieldCheck size={20} color="#9334e6" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Zero-knowledge TeleDrive-compatible encryption.</strong> Uses AES-256-GCM 1 MiB streaming blocks (<code>TDE1</code>), encrypted captions (<code>tde1:</code>), sealed folder trees (<code>TDFS</code>), and PBKDF2-HMAC-SHA256 key backups (<code>TDKB</code>, 310k iterations).
                </div>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  border: '1px solid var(--md-outline-variant)',
                  borderRadius: 12,
                  marginBottom: 16,
                  cursor: 'pointer',
                }}
              >
                <div>
                  <div style={{ fontWeight: 500 }}>Encrypt new uploads by default</div>
                  <div className="md-hint">
                    {hasEncryptionKey ? 'Content key loaded in browser.' : 'Generate or restore a key below first.'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={encryptUploads}
                  disabled={!hasEncryptionKey}
                  onChange={(e) => onToggleEncryptUploads(e.target.checked)}
                  style={{ width: 18, height: 18, accentColor: 'var(--md-primary)' }}
                />
              </label>

              <div className="md-field">
                <label className="md-label">Recovery Passphrase (min 6 characters)</label>
                <input
                  type="password"
                  className="md-input"
                  placeholder="Enter a strong recovery passphrase"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
              </div>
              <div className="md-field">
                <label className="md-label">Optional hint (never include your passphrase)</label>
                <input
                  className="md-input"
                  placeholder="e.g. Childhood street + favorite year"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button className="md-btn md-btn-filled" onClick={handleSetupEncryption} disabled={encBusy}>
                  <KeyRound size={15} /> {hasEncryptionKey ? 'Rotate & Export TDKB' : 'Generate Key & Enable'}
                </button>
                <label className="md-btn md-btn-outlined" style={{ cursor: 'pointer' }}>
                  Restore .keybackup
                  <input
                    type="file"
                    accept=".keybackup,application/octet-stream"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleRestoreKeyBackup(f);
                    }}
                  />
                </label>
              </div>
              {keyExportHex && (
                <div className="md-hint" style={{ marginTop: 12, fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>
                  Key fingerprint: {keyExportHex.slice(0, 16)}… (backup saved as teledrive.keybackup)
                </div>
              )}
            </div>
          )}

          {tab === 'appearance' && (
            <div>
              <div className="md-field">
                <label className="md-label">Theme mode</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {(['light', 'dark', 'system'] as ThemeMode[]).map((m) => (
                    <button
                      key={m}
                      className={`md-btn ${themeMode === m ? 'md-btn-tonal' : 'md-btn-outlined'} md-btn-sm`}
                      style={{ textTransform: 'capitalize' }}
                      onClick={() => onThemeChange(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="md-field" style={{ marginTop: 18 }}>
                <label className="md-label">Material You Accent Color</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                  {ACCENTS.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => onAccentChange(a.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: accent === a.id ? `2px solid ${a.color}` : '1px solid var(--md-outline-variant)',
                        background: accent === a.id ? 'var(--md-surface-container-low)' : 'transparent',
                        fontSize: 13,
                        fontWeight: 500,
                      }}
                    >
                      <span style={{ width: 20, height: 20, borderRadius: '50%', background: a.color, flexShrink: 0 }} />
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'cloudflare' && (
            <div>
              <p className="md-hint" style={{ marginBottom: 14 }}>
                Deploy <code>apps/worker</code> free to Cloudflare Workers + D1 for password-protected public share links and encrypted index sync snapshots.
              </p>
              <div className="md-field">
                <label className="md-label">Cloudflare Worker Base URL</label>
                <input
                  className="md-input"
                  placeholder="https://gramdrive-worker.yourname.workers.dev"
                  value={cfUrl}
                  onChange={(e) => setCfUrl(e.target.value)}
                />
              </div>
              <div className="md-field">
                <label className="md-label">Owner Token (sent as X-Owner-Token)</label>
                <input
                  type="password"
                  className="md-input"
                  placeholder="Min 8 characters — keeps your shares private"
                  value={cfToken}
                  onChange={(e) => setCfToken(e.target.value)}
                />
              </div>
              {cfStatus && (
                <div className="md-hint" style={{ marginBottom: 12, color: 'var(--md-primary)', fontWeight: 500 }}>
                  {cfStatus}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="md-btn md-btn-filled"
                  onClick={async () => {
                    await onSaveCloudflare(cfUrl.trim().replace(/\/$/, ''), cfToken.trim());
                    onToast('Cloudflare settings saved.');
                  }}
                >
                  Save Worker config
                </button>
                <button className="md-btn md-btn-outlined" onClick={handleTestWorker}>
                  Test connection
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="gd-dialog-foot">
          <button className="md-btn md-btn-filled" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
};
