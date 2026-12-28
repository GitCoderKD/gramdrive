import Dexie, { type Table } from 'dexie';
import type { ActivityEvent, DriveFile, DriveFolder, ShareRecord } from '@gramdrive/core';

export interface FileBlobRecord {
  id: string;
  blob: Blob;
  encrypted: boolean;
  updatedAt: number;
}

export interface TelegramCredsRecord {
  id: number; // Always 1
  apiId: number;
  apiHash: string;
  sessionString: string;
  dcKeys?: string;
  channelId?: string;
  channelAccessHash?: string;
  channelTitle?: string;
  userName?: string;
  userHandle?: string;
  phone?: string;
  mode: 'demo' | 'telegram';
  updatedAt: number;
}

export interface AppSettingsRecord {
  key: string;
  value: string;
}

export class GramDriveDB extends Dexie {
  files!: Table<DriveFile, string>;
  folders!: Table<DriveFolder, string>;
  blobs!: Table<FileBlobRecord, string>;
  activity!: Table<ActivityEvent, string>;
  shares!: Table<ShareRecord, string>;
  credentials!: Table<TelegramCredsRecord, number>;
  settings!: Table<AppSettingsRecord, string>;
  deletedFolders!: Table<{ id: string; at: number }, string>;

  constructor() {
    super('GramDriveDB');
    this.version(1).stores({
      files: 'id, folderId, name, modifiedAt, lastOpenedAt, starred, encrypted, trashedAt',
      folders: 'id, parentId, name, modifiedAt, starred, trashedAt',
      blobs: 'id, updatedAt',
      activity: 'id, timestamp, itemId',
      shares: 'token, fileId, createdAt',
      credentials: 'id',
      settings: 'key',
      deletedFolders: 'id',
    });
  }
}

export const db = new GramDriveDB();

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await db.settings.put({ key, value: JSON.stringify(value) });
}
