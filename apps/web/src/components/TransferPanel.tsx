import React from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import { formatBytes, type TransferItem } from '@gramdrive/core';

interface TransferPanelProps {
  items: TransferItem[];
  open: boolean;
  minimized: boolean;
  onToggleMinimize: () => void;
  onClose: () => void;
  onClearCompleted: () => void;
}

export const TransferPanel: React.FC<TransferPanelProps> = ({
  items,
  open,
  minimized,
  onToggleMinimize,
  onClose,
  onClearCompleted,
}) => {
  if (!open || items.length === 0) return null;

  const activeCount = items.filter((t) => t.status === 'active' || t.status === 'queued').length;
  const completedCount = items.filter((t) => t.status === 'completed').length;
  const title =
    activeCount > 0
      ? `Transferring ${activeCount} item${activeCount > 1 ? 's' : ''}`
      : `${completedCount} transfer${completedCount === 1 ? '' : 's'} complete`;

  return (
    <div className="gd-transfers" role="region" aria-label="Transfer queue">
      <div className="gd-transfers-head" onClick={onToggleMinimize}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {activeCount > 0 ? (
            <Upload size={16} color="var(--md-primary)" />
          ) : (
            <CheckCircle2 size={16} color="var(--md-success)" />
          )}
          {title}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }} onClick={(e) => e.stopPropagation()}>
          {completedCount > 0 && (
            <button
              className="md-btn md-btn-text md-btn-sm"
              style={{ fontSize: 12, padding: '0 8px' }}
              onClick={onClearCompleted}
            >
              Clear
            </button>
          )}
          <button
            className="gd-icon-btn sm"
            onClick={onToggleMinimize}
            aria-label={minimized ? 'Expand transfers' : 'Minimize transfers'}
          >
            {minimized ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
          <button className="gd-icon-btn sm" onClick={onClose} aria-label="Close transfers">
            <X size={18} />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="gd-transfers-list">
          {items.map((item) => {
            const pct =
              item.totalBytes > 0
                ? Math.min(100, Math.round((item.transferredBytes / item.totalBytes) * 100))
                : item.status === 'completed'
                  ? 100
                  : 0;
            return (
              <div key={item.id} className="gd-transfer-item">
                {item.kind === 'upload' ? (
                  <Upload size={16} color="var(--md-primary)" style={{ flexShrink: 0 }} />
                ) : (
                  <Download size={16} color="var(--md-primary)" style={{ flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {item.fileName}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-muted)' }}>
                    {item.status === 'completed' && `${formatBytes(item.totalBytes)} · Done`}
                    {item.status === 'active' &&
                      `${formatBytes(item.transferredBytes)} / ${formatBytes(item.totalBytes)}${
                        item.speedBps > 0 ? ` · ${formatBytes(item.speedBps)}/s` : ''
                      }${
                        item.totalParts && item.totalParts > 1
                          ? ` · Part ${item.currentPart}/${item.totalParts}`
                          : ''
                      }`}
                    {item.status === 'failed' && (
                      <span style={{ color: 'var(--md-error)' }}>{item.error || 'Failed'}</span>
                    )}
                    {item.status === 'queued' && 'Queued'}
                  </div>
                  {(item.status === 'active' || item.status === 'queued') && (
                    <div className="gd-progress-track">
                      <div className="gd-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <div style={{ flexShrink: 0 }}>
                  {item.status === 'completed' && <CheckCircle2 size={18} color="var(--md-success)" />}
                  {item.status === 'failed' && <AlertCircle size={18} color="var(--md-error)" />}
                  {item.status === 'active' && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--md-primary)' }}>{pct}%</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
