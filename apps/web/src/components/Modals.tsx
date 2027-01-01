import React, { useState } from 'react';
import { Copy, Check, Link2, Lock, X, Keyboard } from 'lucide-react';
import {
  wouldCreateFolderCycle,
  type DriveFile,
  type DriveFolder,
  type ShareRecord,
} from '@gramdrive/core';
import { FolderGlyph } from './FileIcons';

/* ---------------- Text Prompt Modal (New Folder / Rename / New Doc) ---------------- */
interface TextPromptModalProps {
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

export const TextPromptModal: React.FC<TextPromptModalProps> = ({
  title,
  label,
  initialValue = '',
  placeholder,
  confirmLabel,
  onConfirm,
  onClose,
}) => {
  const [value, setValue] = useState(initialValue);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onConfirm(trimmed);
  };

  return (
    <div className="gd-backdrop" onClick={onClose}>
      <form className="gd-dialog" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="gd-dialog-head">
          <h2 className="gd-dialog-title">{title}</h2>
          <button type="button" className="gd-icon-btn sm" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="gd-dialog-body">
          <div className="md-field" style={{ marginBottom: 4 }}>
            <label className="md-label">{label}</label>
            <input
              autoFocus
              className="md-input"
              value={value}
              placeholder={placeholder}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        </div>
        <div className="gd-dialog-foot">
          <button type="button" className="md-btn md-btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="md-btn md-btn-filled" disabled={!value.trim()}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
};

/* ---------------- Move To Folder Modal ---------------- */
interface MoveModalProps {
  folders: DriveFolder[];
  movingFolderIds: string[];
  currentFolderId: string | null;
  itemLabel: string;
  onMove: (targetFolderId: string | null) => void;
  onClose: () => void;
}

export const MoveModal: React.FC<MoveModalProps> = ({
  folders,
  movingFolderIds,
  currentFolderId,
  itemLabel,
  onMove,
  onClose,
}) => {
  const [selectedTarget, setSelectedTarget] = useState<string | null>(currentFolderId);
  const available = folders.filter(
    (f) =>
      !f.trashedAt &&
      !movingFolderIds.includes(f.id) &&
      movingFolderIds.every((mid) => !wouldCreateFolderCycle(mid, f.id, folders)),
  );

  return (
    <div className="gd-backdrop" onClick={onClose}>
      <div className="gd-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="gd-dialog-head">
          <h2 className="gd-dialog-title">Move “{itemLabel}”</h2>
          <button className="gd-icon-btn sm" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="gd-dialog-body">
          <div className="md-hint" style={{ marginBottom: 12 }}>Choose destination folder:</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 280, overflowY: 'auto' }}>
            <button
              className={`gd-nav-item ${selectedTarget === null ? 'active' : ''}`}
              onClick={() => setSelectedTarget(null)}
            >
              <FolderGlyph color="blue" size={18} />
              <span className="gd-nav-item-label">My Drive (root)</span>
            </button>
            {available.map((folder) => (
              <button
                key={folder.id}
                className={`gd-nav-item ${selectedTarget === folder.id ? 'active' : ''}`}
                onClick={() => setSelectedTarget(folder.id)}
              >
                <FolderGlyph color={folder.color} size={18} />
                <span className="gd-nav-item-label">{folder.name}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="gd-dialog-foot">
          <button className="md-btn md-btn-text" onClick={onClose}>Cancel</button>
          <button className="md-btn md-btn-filled" onClick={() => onMove(selectedTarget)}>
            Move here
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- Share Link Modal ---------------- */
interface ShareModalProps {
  file: DriveFile;
  existingShare?: ShareRecord | null;
  workerConfigured: boolean;
  onCreateShare: (opts: { password: string; expiresInDays: number; maxDownloads: string; note: string }) => Promise<ShareRecord>;
  onRevokeShare: (token: string) => Promise<void>;
  onClose: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  file,
  existingShare,
  workerConfigured,
  onCreateShare,
  onRevokeShare,
  onClose,
}) => {
  const [password, setPassword] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [maxDownloads, setMaxDownloads] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ShareRecord | null>(existingShare ?? null);
  const [copied, setCopied] = useState(false);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleCreate = async () => {
    setBusy(true);
    try {
      const share = await onCreateShare({ password, expiresInDays, maxDownloads, note });
      setCreated(share);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gd-backdrop" onClick={onClose}>
      <div className="gd-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="gd-dialog-head">
          <h2 className="gd-dialog-title">Share “{file.name}”</h2>
          <button className="gd-icon-btn sm" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="gd-dialog-body">
          {!workerConfigured && (
            <div
              style={{
                background: 'var(--md-primary-container)',
                color: 'var(--md-on-primary-container)',
                padding: '10px 12px',
                borderRadius: 12,
                fontSize: 12,
                marginBottom: 14,
              }}
            >
              No Cloudflare Worker URL configured — creating a local demo share record. Connect your free Cloudflare Worker in <strong>Settings → Cloudflare</strong> for real public share links.
            </div>
          )}

          {created ? (
            <>
              <div className="md-field">
                <label className="md-label">Shareable Link</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="md-input" readOnly value={created.url} />
                  <button className="md-btn md-btn-tonal" onClick={() => handleCopy(created.url)}>
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-muted)', lineHeight: 1.6 }}>
                {created.hasPassword ? '🔒 Password protected · ' : '🌐 Link accessible · '}
                {created.expiresAt ? `Expires ${new Date(created.expiresAt).toLocaleDateString()} · ` : 'No expiration · '}
                {created.downloadCount} download{created.downloadCount === 1 ? '' : 's'}
              </div>
            </>
          ) : (
            <>
              <div className="md-field">
                <label className="md-label"><Lock size={12} style={{ verticalAlign: -1 }} /> Password (optional)</label>
                <input
                  type="password"
                  className="md-input"
                  placeholder="Leave blank for open link"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="md-field">
                  <label className="md-label">Expiration</label>
                  <select
                    className="md-select"
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(Number(e.target.value))}
                  >
                    <option value={1}>1 day</option>
                    <option value={7}>7 days</option>
                    <option value={30}>30 days</option>
                    <option value={0}>Never</option>
                  </select>
                </div>
                <div className="md-field">
                  <label className="md-label">Max downloads</label>
                  <input
                    type="number"
                    min={1}
                    className="md-input"
                    placeholder="Unlimited"
                    value={maxDownloads}
                    onChange={(e) => setMaxDownloads(e.target.value)}
                  />
                </div>
              </div>
              <div className="md-field">
                <label className="md-label">Note (optional)</label>
                <input
                  className="md-input"
                  placeholder="Visible on the share landing page"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </>
          )}
        </div>
        <div className="gd-dialog-foot">
          {created && (
            <button
              className="md-btn md-btn-text"
              style={{ marginRight: 'auto', color: 'var(--md-error)' }}
              onClick={async () => {
                await onRevokeShare(created.token);
                setCreated(null);
              }}
            >
              Revoke link
            </button>
          )}
          <button className="md-btn md-btn-text" onClick={onClose}>Done</button>
          {!created && (
            <button className="md-btn md-btn-filled" onClick={handleCreate} disabled={busy}>
              <Link2 size={16} /> {busy ? 'Creating…' : 'Create link'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------------- Keyboard Shortcuts Modal ---------------- */
const SHORTCUTS = [
  { keys: '/', label: 'Focus search bar' },
  { keys: 'Shift + N', label: 'Create new folder' },
  { keys: 'U', label: 'Upload files' },
  { keys: 'V', label: 'Toggle List / Grid view' },
  { keys: 'I', label: 'Toggle Details & Activity panel' },
  { keys: 'F2', label: 'Rename selected item' },
  { keys: 'S', label: 'Star / unstar selected item' },
  { keys: 'Ctrl / ⌘ + X / V', label: 'Cut & move selected items' },
  { keys: 'Ctrl / ⌘ + C / V', label: 'Duplicate selected file' },
  { keys: 'Enter', label: 'Open folder or preview file' },
  { keys: 'Ctrl / ⌘ + A', label: 'Select all visible items' },
  { keys: 'Delete', label: 'Move selected items to Trash' },
  { keys: 'Space / K / J / L / F', label: 'Video: play, ±10s seek, fullscreen' },
  { keys: 'Esc', label: 'Close dialog / clear selection' },
  { keys: '?', label: 'Show keyboard shortcuts' },
];

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="gd-backdrop" onClick={onClose}>
    <div className="gd-dialog" onClick={(e) => e.stopPropagation()}>
      <div className="gd-dialog-head">
        <h2 className="gd-dialog-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Keyboard size={20} color="var(--md-primary)" /> Keyboard shortcuts
        </h2>
        <button className="gd-icon-btn sm" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="gd-dialog-body">
        {SHORTCUTS.map((s) => (
          <div
            key={s.keys}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '9px 0',
              borderBottom: '1px solid var(--md-divider)',
              fontSize: 13,
            }}
          >
            <span>{s.label}</span>
            <kbd
              style={{
                background: 'var(--md-surface-container)',
                border: '1px solid var(--md-outline-variant)',
                padding: '2px 8px',
                borderRadius: 6,
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
              }}
            >
              {s.keys}
            </kbd>
          </div>
        ))}
      </div>
      <div className="gd-dialog-foot">
        <button className="md-btn md-btn-filled" onClick={onClose}>Got it</button>
      </div>
    </div>
  </div>
);
