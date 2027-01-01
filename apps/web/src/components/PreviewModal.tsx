import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Info,
  Lock,
  Maximize2,
  PictureInPicture2,
  Radio,
  RotateCw,
  Save,
  Share2,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  classifyFile,
  formatBytes,
  getMimeType,
  isTextPreviewable,
  type DriveFile,
} from '@gramdrive/core';
import { FileTypeGlyph } from './FileIcons';

export interface PreviewProgress {
  downloadedBytes: number;
  totalBytes: number;
  partIndex: number;
  partCount: number;
  speedBps: number;
}

interface PreviewModalProps {
  file: DriveFile | null;
  blob: Blob | null;
  streamUrl?: string | null;
  loading: boolean;
  progress: PreviewProgress | null;
  loadError: string | null;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onCancelLoad: () => void;
  onRetryLoad: (file: DriveFile) => void;
  onClose: () => void;
  onDownload: (file: DriveFile) => void;
  onToggleStar: (file: DriveFile) => void;
  onShare: (file: DriveFile) => void;
  onShowInfo: (file: DriveFile) => void;
  onSaveText: (file: DriveFile, newContent: string) => Promise<void>;
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

function effectiveMime(file: DriveFile): string {
  const m = (file.mimeType || '').trim().toLowerCase();
  if (m && m !== 'application/octet-stream') return m;
  return getMimeType(file.name);
}

export const PreviewModal: React.FC<PreviewModalProps> = ({
  file,
  blob,
  streamUrl = null,
  loading,
  progress,
  loadError,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onCancelLoad,
  onRetryLoad,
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
  const [videoError, setVideoError] = useState<string | null>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [buffering, setBuffering] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setEditing(false);
    setTextContent(null);
    setVideoError(null);
    setPlaybackRate(1);
    setBuffering(false);

    if (streamUrl) {
      setObjectUrl(null);
      return;
    }

    if (!blob || !file) {
      setObjectUrl(null);
      return;
    }

    const mime = effectiveMime(file);
    // Ensure Blob carries the real media MIME type (Telegram documents often arrive as octet-stream)
    const typedBlob =
      blob.type && blob.type !== 'application/octet-stream'
        ? blob
        : new Blob([blob], { type: mime });
    const url = URL.createObjectURL(typedBlob);
    setObjectUrl(url);

    if (isTextPreviewable(mime, file.name) && blob.size <= 2 * 1024 * 1024) {
      blob.text().then((t) => setTextContent(t)).catch(() => setTextContent(null));
    }

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [blob, streamUrl, file?.id]);

  const mediaSrc = streamUrl || objectUrl;

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate, mediaSrc]);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      const key = e.key.toLowerCase();
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onPrev();
      else if (e.key === 'ArrowRight' && hasNext) onNext();
      else if ((e.key === ' ' || key === 'k') && videoRef.current && document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        if (videoRef.current.paused) videoRef.current.play().catch(() => {});
        else videoRef.current.pause();
      } else if (key === 'j' && videoRef.current) {
        videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
      } else if (key === 'l' && videoRef.current) {
        videoRef.current.currentTime = Math.min(videoRef.current.duration || Infinity, videoRef.current.currentTime + 10);
      } else if (key === 'm' && videoRef.current) {
        videoRef.current.muted = !videoRef.current.muted;
      } else if (key === 'f' && videoRef.current) {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else videoRef.current.requestFullscreen?.().catch(() => {});
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, editing, hasPrev, hasNext, onClose, onPrev, onNext]);

  if (!file) return null;

  const mime = effectiveMime(file);
  const category = classifyFile(mime, file.name);
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const isImage = category === 'image';
  const isVideo = category === 'video' || ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ogv', '3gp'].includes(ext);
  const isAudio = category === 'audio' || ['mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac'].includes(ext);
  const isPdf = category === 'pdf';
  const isText = textContent !== null;
  const isMkvOrLegacy = ['mkv', 'avi', 'wmv', 'flv', 'mov'].includes(ext);

  const pct =
    progress && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
      : 0;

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
        <FileTypeGlyph mimeType={mime} fileName={file.name} size={20} />
        <span className="gd-lightbox-title">{file.name}</span>
        {streamUrl && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 11,
              fontWeight: 600,
              padding: '3px 8px',
              borderRadius: 999,
              background: 'rgba(129, 201, 149, 0.18)',
              color: '#81c995',
              flexShrink: 0,
            }}
            title="HTTP 206 Byte-Range Streaming directly from Telegram (zero whole-file RAM)"
          >
            <Radio size={11} /> STREAMING
          </span>
        )}
        {file.encrypted && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#d0bcff' }}>
            <Lock size={13} /> Encrypted
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
          {(isVideo || isAudio) && mediaSrc && !videoError && (
            <select
              aria-label="Playback speed"
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              style={{
                background: 'rgba(255,255,255,0.12)',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.2)',
                borderRadius: 999,
                padding: '4px 8px',
                fontSize: 12,
                cursor: 'pointer',
                marginRight: 4,
              }}
            >
              {PLAYBACK_RATES.map((r) => (
                <option key={r} value={r} style={{ color: '#000' }}>
                  {r}×
                </option>
              ))}
            </select>
          )}
          {isVideo && mediaSrc && !videoError && (
            <>
              <button
                className="gd-icon-btn"
                title="Picture-in-Picture"
                onClick={() => {
                  const v = videoRef.current;
                  if (v && 'requestPictureInPicture' in v) {
                    (v as HTMLVideoElement & { requestPictureInPicture: () => Promise<void> })
                      .requestPictureInPicture()
                      .catch(() => {});
                  }
                }}
              >
                <PictureInPicture2 size={18} />
              </button>
              <button
                className="gd-icon-btn"
                title="Fullscreen (F)"
                onClick={() => {
                  const v = videoRef.current;
                  if (v) v.requestFullscreen?.().catch(() => {});
                }}
              >
                <Maximize2 size={17} />
              </button>
            </>
          )}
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
          <div
            style={{
              textAlign: 'center',
              background: '#282a2c',
              padding: '32px 36px',
              borderRadius: 24,
              width: 'min(420px, 92%)',
              color: '#e3e3e3',
            }}
          >
            <div style={{ display: 'inline-flex', marginBottom: 14 }}>
              <FileTypeGlyph mimeType={mime} fileName={file.name} size={32} boxed />
            </div>
            <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 6 }}>
              {isVideo ? 'Buffering video from Telegram…' : 'Downloading from Telegram…'}
            </div>
            <div style={{ fontSize: 13, color: '#c4c7c5', marginBottom: 14 }}>
              {progress && progress.totalBytes > 0
                ? `${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)} · ${pct}%${
                    progress.speedBps > 0 ? ` · ${formatBytes(progress.speedBps)}/s` : ''
                  }${progress.partCount > 1 ? ` · Part ${progress.partIndex}/${progress.partCount}` : ''}`
                : `Preparing ${formatBytes(file.sizeBytes)}…`}
            </div>
            <div
              style={{
                height: 6,
                borderRadius: 999,
                background: 'rgba(255,255,255,0.14)',
                overflow: 'hidden',
                marginBottom: 18,
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${Math.max(4, pct)}%`,
                  background: '#a8c7fa',
                  borderRadius: 999,
                  transition: 'width 0.2s linear',
                }}
              />
            </div>
            {file.sizeBytes > 120 * 1024 * 1024 && (
              <div style={{ fontSize: 12, color: '#fdd663', marginBottom: 14, lineHeight: 1.45 }}>
                Large video ({formatBytes(file.sizeBytes)}): downloading via MTProto into browser memory. For very large files, downloading directly and opening in VLC is fastest.
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button className="md-btn md-btn-outlined md-btn-sm" style={{ color: '#e8eaed', borderColor: '#5f6368' }} onClick={onCancelLoad}>
                Cancel
              </button>
              <button className="md-btn md-btn-tonal md-btn-sm" onClick={() => onDownload(file)}>
                <Download size={14} /> Download
              </button>
            </div>
          </div>
        ) : loadError ? (
          <div style={{ textAlign: 'center', background: '#282a2c', padding: 36, borderRadius: 24, maxWidth: 460 }}>
            <AlertCircle size={40} color="#f2b8b5" style={{ marginBottom: 12 }} />
            <h3 style={{ margin: '0 0 8px' }}>Could not load “{file.name}”</h3>
            <p style={{ color: '#c4c7c5', fontSize: 13, marginBottom: 20, lineHeight: 1.5 }}>{loadError}</p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="md-btn md-btn-filled" onClick={() => onRetryLoad(file)}>
                Try again
              </button>
              <button className="md-btn md-btn-tonal" onClick={() => onDownload(file)}>
                <Download size={16} /> Download
              </button>
            </div>
          </div>
        ) : !blob && !streamUrl ? (
          <div style={{ textAlign: 'center', background: '#282a2c', padding: 36, borderRadius: 24, maxWidth: 420 }}>
            <div style={{ display: 'inline-flex' }}>
              <FileTypeGlyph mimeType={mime} fileName={file.name} size={42} boxed />
            </div>
            <h3 style={{ margin: '16px 0 8px' }}>{file.name}</h3>
            <p style={{ color: '#c4c7c5', fontSize: 13, marginBottom: 20 }}>
              {formatBytes(file.sizeBytes)} · Connect Telegram or download to open this file.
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
        ) : isVideo && mediaSrc ? (
          videoError ? (
            <div style={{ textAlign: 'center', background: '#282a2c', padding: 36, borderRadius: 24, maxWidth: 480 }}>
              <AlertCircle size={40} color="#fdd663" style={{ marginBottom: 12 }} />
              <h3 style={{ margin: '0 0 10px' }}>Your browser can’t play this video format</h3>
              <p style={{ color: '#c4c7c5', fontSize: 13, marginBottom: 18, lineHeight: 1.55 }}>
                {videoError}
                {isMkvOrLegacy && (
                  <>
                    <br />
                    <strong>Tip:</strong> Browsers have limited support for <code>.{ext}</code> files (especially H.265/HEVC or AC3/DTS audio). Download the file and open it in <strong>VLC</strong>, or upload H.264 <code>.mp4</code> for instant in-browser playback.
                  </>
                )}
              </p>
              <button className="md-btn md-btn-filled" onClick={() => onDownload(file)}>
                <Download size={16} /> Download to play in VLC
              </button>
            </div>
          ) : (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, position: 'relative' }}>
              <video
                ref={videoRef}
                key={mediaSrc}
                src={mediaSrc}
                controls
                playsInline
                autoPlay
                preload="metadata"
                onWaiting={() => setBuffering(true)}
                onPlaying={() => setBuffering(false)}
                onCanPlay={() => setBuffering(false)}
                onError={() => {
                  const errCode = videoRef.current?.error?.code;
                  setVideoError(
                    errCode === 4
                      ? `Unsupported container or codec (${mime}).`
                      : `Video playback failed (error code ${errCode ?? 'unknown'}).`,
                  );
                }}
                style={{ maxWidth: '94%', maxHeight: '78vh', borderRadius: 14, background: '#000', boxShadow: '0 8px 32px rgba(0,0,0,0.5)' }}
              >
                <source src={mediaSrc} type={mime} />
                Your browser does not support HTML5 video playback.
              </video>
              <div style={{ fontSize: 12, color: '#9aa0a6', textAlign: 'center' }}>
                {buffering
                  ? 'Buffering next chunk from Telegram…'
                  : streamUrl
                    ? `Streaming directly via HTTP 206 (${formatBytes(file.sizeBytes)}${file.parts.length > 1 ? ` · ${file.parts.length} parts` : ''}) · Space/K play · J/L ±10s · F fullscreen`
                    : isMkvOrLegacy
                      ? `Playing .${ext} container — if there is no audio or video, download it for VLC.`
                      : 'Space/K play · J/L ±10s · F fullscreen · M mute'}
              </div>
            </div>
          )
        ) : isAudio && mediaSrc ? (
          <div style={{ background: '#282a2c', padding: 36, borderRadius: 28, width: 'min(440px, 100%)', textAlign: 'center' }}>
            <div style={{ display: 'inline-flex', marginBottom: 18 }}>
              <FileTypeGlyph mimeType={mime} fileName={file.name} size={44} boxed />
            </div>
            <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>{file.name}</h3>
            <p style={{ margin: '0 0 22px', fontSize: 13, color: '#9aa0a6' }}>
              {formatBytes(file.sizeBytes)}{streamUrl ? ' · Streaming' : ''}
            </p>
            <audio ref={audioRef} src={mediaSrc} controls autoPlay preload="metadata" style={{ width: '100%' }} />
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
              <FileTypeGlyph mimeType={mime} fileName={file.name} size={44} boxed />
            </div>
            <h3 style={{ margin: '16px 0 8px' }}>{file.name}</h3>
            <p style={{ color: '#c4c7c5', fontSize: 13, marginBottom: 20 }}>
              {mime} · {formatBytes(file.sizeBytes)}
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
