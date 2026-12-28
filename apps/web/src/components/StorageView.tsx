import React, { useMemo } from 'react';
import { Cloud, HardDrive, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import { classifyFile, formatBytes, type DriveFile } from '@gramdrive/core';
import { CATEGORY_LABELS } from './FileIcons';

interface StorageViewProps {
  files: DriveFile[];
  mode: 'demo' | 'telegram';
  channelTitle?: string;
  onOpenSettings: () => void;
  onEmptyTrash: () => void;
  onClearLocalCache: () => void;
}

export const StorageView: React.FC<StorageViewProps> = ({
  files,
  mode,
  channelTitle,
  onOpenSettings,
  onEmptyTrash,
  onClearLocalCache,
}) => {
  const stats = useMemo(() => {
    const active = files.filter((f) => !f.trashedAt);
    const trashed = files.filter((f) => f.trashedAt);
    const encrypted = active.filter((f) => f.encrypted);
    const byCat = new Map<string, { bytes: number; count: number }>();
    let totalBytes = 0;

    for (const f of active) {
      const cat = classifyFile(f.mimeType, f.name);
      const cur = byCat.get(cat) ?? { bytes: 0, count: 0 };
      cur.bytes += f.sizeBytes;
      cur.count += 1;
      byCat.set(cat, cur);
      totalBytes += f.sizeBytes;
    }

    const categories = Array.from(byCat.entries())
      .map(([cat, val]) => ({
        cat,
        ...val,
        meta: CATEGORY_LABELS[cat] ?? CATEGORY_LABELS.other,
      }))
      .sort((a, b) => b.bytes - a.bytes);

    return {
      totalBytes,
      activeCount: active.length,
      trashBytes: trashed.reduce((sum, f) => sum + f.sizeBytes, 0),
      trashCount: trashed.length,
      encryptedCount: encrypted.length,
      categories,
    };
  }, [files]);

  return (
    <div style={{ maxWidth: 920 }}>
      <div className="gd-storage-hero">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 13, color: 'var(--md-on-surface-muted)', marginBottom: 4 }}>
              {mode === 'telegram' ? `Telegram Channel: ${channelTitle || 'TeleDrive'}` : 'Local Browser Sandbox (IndexedDB)'}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 32, fontWeight: 500, letterSpacing: '-0.02em' }}>
                {formatBytes(stats.totalBytes)}
              </span>
              <span style={{ fontSize: 14, color: 'var(--md-on-surface-muted)' }}>
                used across {stats.activeCount} files · <strong>∞ Unlimited</strong> via Telegram
              </span>
            </div>
          </div>
          <button className="md-btn md-btn-tonal" onClick={onOpenSettings}>
            <Cloud size={17} />
            {mode === 'telegram' ? 'Manage Telegram Drive' : 'Connect Telegram Cloud'}
          </button>
        </div>

        <div className="gd-stacked-bar" aria-label="Storage breakdown by file category">
          {stats.totalBytes > 0 ? (
            stats.categories.map((c) => (
              <div
                key={c.cat}
                title={`${c.meta.label}: ${formatBytes(c.bytes)}`}
                style={{
                  width: `${Math.max(2, (c.bytes / stats.totalBytes) * 100)}%`,
                  background: c.meta.color,
                }}
              />
            ))
          ) : (
            <div style={{ width: '100%', background: 'var(--md-outline-variant)' }} />
          )}
        </div>

        <div className="gd-storage-legend">
          {stats.categories.map((c) => (
            <div key={c.cat} className="gd-legend-card">
              <span className="gd-legend-dot" style={{ background: c.meta.color }} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{c.meta.label}</div>
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-muted)' }}>
                  {formatBytes(c.bytes)} · {c.count} file{c.count === 1 ? '' : 's'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
        <div className="gd-legend-card" style={{ padding: 18, alignItems: 'flex-start', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
            <ShieldCheck size={18} color="var(--md-primary)" />
            File Transport Limits
          </div>
          <div style={{ fontSize: 13, color: 'var(--md-on-surface-muted)', lineHeight: 1.55 }}>
            • <strong>MTProto (Web/Android):</strong> 2 GB free / 4 GB Premium per message, auto-split into <strong>512 MiB</strong> parts for unlimited file sizes.
            <br />• <strong>Bot API (CF Share Links):</strong> 50 MB upload / 20 MB direct download proxy.
          </div>
        </div>

        <div className="gd-legend-card" style={{ padding: 18, alignItems: 'flex-start', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
            <Lock size={18} color="#9334e6" />
            Encrypted Items
          </div>
          <div style={{ fontSize: 13, color: 'var(--md-on-surface-muted)', lineHeight: 1.55 }}>
            <strong>{stats.encryptedCount}</strong> file{stats.encryptedCount === 1 ? '' : 's'} protected with TeleDrive-compatible <strong>AES-256-GCM (TDE1)</strong>.
          </div>
        </div>

        <div className="gd-legend-card" style={{ padding: 18, alignItems: 'flex-start', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
            <Trash2 size={18} color="var(--md-error)" />
            Trash ({stats.trashCount} item{stats.trashCount === 1 ? '' : 's'} · {formatBytes(stats.trashBytes)})
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="md-btn md-btn-outlined md-btn-sm"
              disabled={stats.trashCount === 0}
              onClick={onEmptyTrash}
            >
              Empty trash
            </button>
            <button className="md-btn md-btn-text md-btn-sm" onClick={onClearLocalCache}>
              <HardDrive size={14} /> Clear cache
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
