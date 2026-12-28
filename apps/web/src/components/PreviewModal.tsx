import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Info,
  RotateCw,
  Save,
  Share2,
  Star,
  X,
  ZoomIn,
  ZoomOut,
  Lock,
} from 'lucide-react';
import { formatBytes, isTextPreviewable, type DriveFile } from '@gramdrive/core';
import { FileTypeGlyph } from './FileIcons';

interface PreviewModalProps {
  file: DriveFile | null;
  blob: Blob | null;
  loading: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onDownload: (file: DriveFile) => void;
  onToggleStar: (file: DriveFile) => void;
  onShare: (file: DriveFile) => void;
  onShowInfo: (file: DriveFile) => void;
  onSaveText: (file: DriveFile, newContent: string) => Promise<void>;
}

export const PreviewModal: React.FC<PreviewModalProps> = ({
  file,
  blob,
  loading,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onDownload,
  onToggleStar,
  onShare,
  onShowInfo,
  onSaveText,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setEditing(false);
    setTextContent(null);

    if (!blob || !file) {
      setObjectUrl(null);
      return;
    }

    const url = URL.createObjectURL(blob);
    setObjectUrl(url);

    if (isTextPreviewable(file.mimeType, file.name) && blob.size <= 2 * 1024 * 1024) {
      blob.text().then((t) => setTextContent(t)).catch(() => setTextContent(null));
    }

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [blob, file?.id]);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onPrev();
      else if (e.key === 'ArrowRight' && hasNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, editing, hasPrev, hasNext, onClose, onPrev, onNext]);

  if (!file) return null;

  const isImage = file.mimeType.startsWith('image/');
  const isVideo = file.mimeType.startsWith('video/');
  const isAudio = file.mimeType.startsWith('audio/');
  const isPdf = file.mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isText = textContent !== null;

  const handleSave = async () => {
    if (textContent === null) return;
    setSaving(true);
    try {
      await onSaveText(file, textContent);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="gd-lightbox" role="dialog" aria-modal="true" aria-label={`Preview ${file.name}`}>
      <div className="gd-lightbox-bar">
        <button className="gd-icon-btn" onClick={onClose} aria-label="Close preview">
          <X size={20} />
        </button>
        <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={20} />
        <span className="gd-lightbox-title">{file.name}</span>
        {file.encrypted && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#d0bcff' }}>
            <Lock size={13} /> Encrypted
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
          {isImage && (
            <>
              <button className="gd-icon-btn" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="Zoom out">
                <ZoomOut size={19} />
              </button>
              <button className="gd-icon-btn" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Zoom in">
                <ZoomIn size={19} />
              </button>
              <button className="gd-icon-btn" onClick={() => setRotation((r) => (r + 90) % 360)} title="Rotate">
                <RotateCw size={18} />
              </button>
            </>
          )}
          {isText && !editing && (
            <button className="md-btn md-btn-tonal md-btn-sm" onClick={() => setEditing(true)} style={{ marginRight: 6 }}>
              <Edit3 size={14} /> Edit
            </button>
          )}
          {isText && editing && (
            <button className="md-btn md-btn-filled md-btn-sm" onClick={handleSave} disabled={saving} style={{ marginRight: 6 }}>
              <Save size={14} /> {saving ? 'Saving…' : 'Save'}
            </button>
          )}
          <button className="gd-icon-btn" onClick={() => onToggleStar(file)} title="Star">
            <Star size={19} fill={file.starred ? '#fbbc04' : 'none'} color={file.starred ? '#fbbc04' : '#e8eaed'} />
          </button>
          <button className="gd-icon-btn" onClick={() => onShare(file)} title="Share">
            <Share2 size={19} />
          </button>
          <button className="gd-icon-btn" onClick={() => onDownload(file)} title="Download">
            <Download size={19} />
          </button>
          <button className="gd-icon-btn" onClick={() => onShowInfo(file)} title="File details">
            <Info size={19} />
          </button>
        </div>
      </div>

      <div className="gd-lightbox-stage">
        {hasPrev && (
          <button className="gd-lightbox-nav prev" onClick={onPrev} aria-label="Previous file">
            <ChevronLeft size={24} />
          </button>
        )}

        {loading ? (
          <div style={{ textAlign: 'center', color: '#c4c7c5' }}>
            <div style={{ fontSize: 15, fontWeight: 500, marginBottom: 6 }}>Loading from storage…</div>
            <div style={{ fontSize: 12 }}>Streaming &amp; decrypting if protected with TDE1</div>
          </div>
        ) : !blob ? (
          <div style={{ textAlign: 'center', background: '#282a2c', padding: 36, borderRadius: 24, maxWidth: 420 }}>
            <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={42} boxed />
            <h3 style={{ margin: '16px 0 8px' }}>{file.name}</h3>
            <p style={{ color: '#c4c7c5', fontSize: 13, marginBottom: 20 }}>
              {formatBytes(file.sizeBytes)} · Preview unavailable offline.
            </p>
            <button className="md-btn md-btn-filled" onClick={() => onDownload(file)}>
              <Download size={16} /> Download
            </button>
          </div>
        ) : isImage && objectUrl ? (
          <img
            src={objectUrl}
            alt={file.name}
            style={{
              maxWidth: '92%',
              maxHeight: '82vh',
              objectFit: 'contain',
              borderRadius: 12,
              background: '#fff',
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
              transition: 'transform 0.18s ease',
            }}
          />
        ) : isVideo && objectUrl ? (
          <video
            src={objectUrl}
            controls
            autoPlay
            style={{ maxWidth: '92%', maxHeight: '82vh', borderRadius: 12, background: '#000' }}
          />
        ) : isAudio && objectUrl ? (
          <div style={{ background: '#282a2c', padding: 36, borderRadius: 28, width: 'min(440px, 100%)', textAlign: 'center' }}>
            <div style={{ display: 'inline-flex', marginBottom: 18 }}>
              <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={44} boxed />
            </div>
            <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>{file.name}</h3>
            <p style={{ margin: '0 0 22px', fontSize: 13, color: '#9aa0a6' }}>{formatBytes(file.sizeBytes)}</p>
            <audio src={objectUrl} controls autoPlay style={{ width: '100%' }} />
          </div>
        ) : isPdf && objectUrl ? (
          <iframe
            src={objectUrl}
            title={file.name}
            style={{ width: 'min(960px, 100%)', height: '82vh', border: 'none', borderRadius: 12, background: '#fff' }}
          />
        ) : isText ? (
          editing ? (
            <textarea
              className="gd-code-editor"
              value={textContent ?? ''}
              onChange={(e) => setTextContent(e.target.value)}
              spellCheck={false}
            />
          ) : (
            <pre className="gd-code-editor" style={{ margin: 0 }}>
              {textContent}
            </pre>
          )
        ) : (
          <div style={{ textAlign: 'center', background: '#282a2c', padding: 36, borderRadius: 24, maxWidth: 420 }}>
            <div style={{ display: 'inline-flex' }}>
              <FileTypeGlyph mimeType={file.mimeType} fileName={file.name} size={44} boxed />
            </div>
            <h3 style={{ margin: '16px 0 8px' }}>{file.name}</h3>
            <p style={{ color: '#c4c7c5', fontSize: 13, marginBottom: 20 }}>
              {file.mimeType} · {formatBytes(file.sizeBytes)}
            </p>
            <button className="md-btn md-btn-filled" onClick={() => onDownload(file)}>
              <Download size={16} /> Download file
            </button>
          </div>
        )}

        {hasNext && (
          <button className="gd-lightbox-nav next" onClick={onNext} aria-label="Next file">
            <ChevronRight size={24} />
          </button>
        )}
      </div>
    </div>
  );
};
