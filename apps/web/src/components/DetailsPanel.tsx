import React, { useEffect, useState } from 'react';
import {
  Clock,
  Edit3,
  FolderPlus,
  Lock,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
  RefreshCw,
  RotateCcw,
  FileText,
} from 'lucide-react';
import { formatBytes, formatRelativeDate, type ActivityEvent, type DriveFile, type DriveFolder } from '@gramdrive/core';
import { FileTypeGlyph, FolderGlyph } from './FileIcons';

interface DetailsPanelProps {
  open: boolean;
  tab: 'details' | 'activity';
  onTabChange: (tab: 'details' | 'activity') => void;
  onClose: () => void;
  selectedFile: DriveFile | null;
  selectedFolder: DriveFolder | null;
  previewUrl: string | null;
  activity: ActivityEvent[];
  locationLabel: string;
  onUpdateDescription: (itemId: string, kind: 'file' | 'folder', description: string) => void;
}

const activityIcon = (type: ActivityEvent['type']) => {
  switch (type) {
    case 'upload':
      return <Upload size={14} />;
    case 'create_folder':
      return <FolderPlus size={14} />;
    case 'rename':
    case 'edit':
      return <Edit3 size={14} />;
    case 'star':
    case 'unstar':
      return <Star size={14} />;
    case 'share':
      return <Share2 size={14} />;
    case 'trash':
    case 'delete':
      return <Trash2 size={14} />;
    case 'restore':
      return <RotateCcw size={14} />;
    case 'encrypt':
      return <Lock size={14} />;
    case 'sync':
      return <RefreshCw size={14} />;
    default:
      return <FileText size={14} />;
  }
};

export const DetailsPanel: React.FC<DetailsPanelProps> = ({
  open,
  tab,
  onTabChange,
  onClose,
  selectedFile,
  selectedFolder,
  previewUrl,
  activity,
  locationLabel,
  onUpdateDescription,
}) => {
  const [descDraft, setDescDraft] = useState('');
  const activeItem = selectedFile ?? selectedFolder;

  useEffect(() => {
    setDescDraft(activeItem?.description ?? '');
  }, [activeItem?.id, activeItem?.description]);

  if (!open) return null;

  const filteredActivity = activeItem
    ? activity.filter((a) => a.itemId === activeItem.id || a.itemName === activeItem.name)
    : activity;

  return (
    <aside className="gd-panel" aria-label="Item details and activity">
      <div className="gd-panel-head">
        <div className="gd-panel-title">
          {selectedFile ? (
            <FileTypeGlyph mimeType={selectedFile.mimeType} fileName={selectedFile.name} size={20} />
          ) : selectedFolder ? (
            <FolderGlyph color={selectedFolder.color} size={20} />
          ) : (
            <FileText size={20} color="var(--md-primary)" />
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {activeItem ? activeItem.name : 'My Drive'}
          </span>
        </div>
        <button className="gd-icon-btn sm" onClick={onClose} aria-label="Close details panel">
          <X size={18} />
        </button>
      </div>

      <div className="gd-panel-tabs">
        <button
          className={`gd-panel-tab ${tab === 'details' ? 'active' : ''}`}
          onClick={() => onTabChange('details')}
        >
          Details
        </button>
        <button
          className={`gd-panel-tab ${tab === 'activity' ? 'active' : ''}`}
          onClick={() => onTabChange('activity')}
        >
          Activity
        </button>
      </div>

      <div className="gd-panel-body">
        {tab === 'details' ? (
          activeItem ? (
            <>
              <div className="gd-panel-preview">
                {selectedFile && previewUrl && selectedFile.mimeType.startsWith('image/') ? (
                  <img src={previewUrl} alt={selectedFile.name} />
                ) : selectedFile ? (
                  <FileTypeGlyph mimeType={selectedFile.mimeType} fileName={selectedFile.name} size={40} boxed />
                ) : selectedFolder ? (
                  <FolderGlyph color={selectedFolder.color} size={56} />
                ) : null}
              </div>

              <div className="gd-prop-group">
                <div>
                  <div className="gd-prop-label">Type</div>
                  <div className="gd-prop-value">
                    {selectedFile ? selectedFile.mimeType : 'GramDrive Folder'}
                  </div>
                </div>
                {selectedFile && (
                  <div>
                    <div className="gd-prop-label">Size</div>
                    <div className="gd-prop-value">
                      {formatBytes(selectedFile.sizeBytes)}
                      {selectedFile.parts.length > 1 ? ` (${selectedFile.parts.length} parts · 512 MiB)` : ''}
                    </div>
                  </div>
                )}
                <div>
                  <div className="gd-prop-label">Location</div>
                  <div className="gd-prop-value">{locationLabel}</div>
                </div>
                <div>
                  <div className="gd-prop-label">Owner</div>
                  <div className="gd-prop-value">{activeItem.ownerName}</div>
                </div>
                <div>
                  <div className="gd-prop-label">Modified</div>
                  <div className="gd-prop-value">{new Date(activeItem.modifiedAt).toLocaleString()}</div>
                </div>
                <div>
                  <div className="gd-prop-label">Created</div>
                  <div className="gd-prop-value">{new Date(activeItem.createdAt).toLocaleString()}</div>
                </div>
                {selectedFile && (
                  <div>
                    <div className="gd-prop-label">Storage &amp; Security</div>
                    <div className="gd-prop-value" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span>
                        {selectedFile.encrypted
                          ? '🔒 AES-256-GCM encrypted (TDE1)'
                          : 'Standard (unencrypted)'}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--md-on-surface-muted)' }}>
                        {selectedFile.telegramMessageId
                          ? `Telegram message #${selectedFile.telegramMessageId}`
                          : 'Stored in local IndexedDB sandbox'}
                      </span>
                    </div>
                  </div>
                )}
                {selectedFile?.shareUrl && (
                  <div>
                    <div className="gd-prop-label">Share link</div>
                    <div className="gd-prop-value" style={{ fontSize: 12 }}>
                      <a href={selectedFile.shareUrl} target="_blank" rel="noreferrer">
                        {selectedFile.shareUrl}
                      </a>
                    </div>
                  </div>
                )}

                <div>
                  <div className="gd-prop-label" style={{ marginBottom: 6 }}>Description</div>
                  <textarea
                    className="md-textarea"
                    placeholder="Add a description..."
                    value={descDraft}
                    onChange={(e) => setDescDraft(e.target.value)}
                    onBlur={() => {
                      if (descDraft !== (activeItem.description ?? '')) {
                        onUpdateDescription(
                          activeItem.id,
                          selectedFile ? 'file' : 'folder',
                          descDraft,
                        );
                      }
                    }}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="gd-empty" style={{ padding: '40px 12px' }}>
              <Clock size={32} style={{ marginBottom: 12, opacity: 0.6 }} />
              <p style={{ margin: 0 }}>Select a file or folder to inspect its metadata, Telegram message ID, and encryption status.</p>
            </div>
          )
        ) : filteredActivity.length > 0 ? (
          <div>
            {filteredActivity.slice(0, 40).map((evt) => (
              <div key={evt.id} className="gd-activity-item">
                <div className="gd-activity-dot">{activityIcon(evt.type)}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 500, wordBreak: 'break-word' }}>
                    {evt.detail || evt.type}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--md-on-surface-muted)' }}>
                    {evt.itemName}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-muted)', marginTop: 2 }}>
                    {evt.actor} · {formatRelativeDate(evt.timestamp)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="gd-empty" style={{ padding: '40px 12px' }}>
            <p style={{ margin: 0 }}>No activity recorded yet.</p>
          </div>
        )}
      </div>
    </aside>
  );
};
