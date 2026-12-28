import React from 'react';
import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  File as FileGeneric,
  Presentation,
  Folder,
} from 'lucide-react';
import { FOLDER_COLOR_HEX, classifyFile, type FolderColor } from '@gramdrive/core';

export const GramDriveLogo: React.FC<{ size?: number }> = ({ size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden="true">
    <path d="M44 22h40L64 60 32 106 14 76 44 22z" fill="#0F9D58" />
    <path d="M84 22l30 54H74L54 41.5 44 22h40z" fill="#F4B400" />
    <path d="M43 76h71l-18 30H32l11-30z" fill="#4285F4" />
    <path d="M64 46l13 22H51l13-22z" fill="#FFFFFF" fillOpacity="0.92" />
  </svg>
);

export const FolderGlyph: React.FC<{ color?: FolderColor; size?: number; filled?: boolean }> = ({
  color = 'default',
  size = 20,
  filled = true,
}) => {
  const hex = FOLDER_COLOR_HEX[color] ?? FOLDER_COLOR_HEX.default;
  return (
    <Folder
      size={size}
      color={hex}
      fill={filled ? hex : 'none'}
      fillOpacity={filled ? 0.92 : 0}
      strokeWidth={1.6}
      style={{ flexShrink: 0 }}
    />
  );
};

export const FileTypeGlyph: React.FC<{
  mimeType: string;
  fileName: string;
  size?: number;
  boxed?: boolean;
}> = ({ mimeType, fileName, size = 20, boxed = false }) => {
  const cat = classifyFile(mimeType, fileName);

  const meta: Record<string, { color: string; bg: string; Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number; style?: React.CSSProperties }> }> = {
    pdf: { color: '#D93025', bg: '#FCE8E6', Icon: FileText },
    document: { color: '#1A73E8', bg: '#E8F0FE', Icon: FileText },
    spreadsheet: { color: '#188038', bg: '#E6F4EA', Icon: FileSpreadsheet },
    presentation: { color: '#E37400', bg: '#FEF7E0', Icon: Presentation },
    image: { color: '#D93025', bg: '#FCE8E6', Icon: FileImage },
    video: { color: '#C5221F', bg: '#FCE8E6', Icon: FileVideo },
    audio: { color: '#9334E6', bg: '#F3E8FD', Icon: FileAudio },
    archive: { color: '#B06000', bg: '#FEF7E0', Icon: FileArchive },
    code: { color: '#007B83', bg: '#E4F7FB', Icon: FileCode2 },
    other: { color: '#5F6368', bg: '#F1F3F4', Icon: FileGeneric },
  };

  const entry = meta[cat] ?? meta.other;
  const Icon = entry.Icon;

  if (boxed) {
    return (
      <div
        style={{
          width: size * 1.9,
          height: size * 1.9,
          borderRadius: 16,
          background: `color-mix(in srgb, ${entry.color} 14%, transparent)`,
          display: 'grid',
          placeItems: 'center',
          flexShrink: 0,
        }}
      >
        <Icon size={size} color={entry.color} strokeWidth={1.8} />
      </div>
    );
  }

  return <Icon size={size} color={entry.color} strokeWidth={1.9} style={{ flexShrink: 0 }} />;
};

export const CATEGORY_LABELS: Record<string, { label: string; color: string }> = {
  video: { label: 'Videos', color: '#D93025' },
  image: { label: 'Images', color: '#F9AB00' },
  document: { label: 'Documents', color: '#1A73E8' },
  pdf: { label: 'PDFs', color: '#EA4335' },
  spreadsheet: { label: 'Spreadsheets', color: '#188038' },
  presentation: { label: 'Presentations', color: '#E8710A' },
  audio: { label: 'Audio', color: '#9334E6' },
  archive: { label: 'Archives', color: '#795548' },
  code: { label: 'Code & Data', color: '#00897B' },
  other: { label: 'Other', color: '#5F6368' },
};
