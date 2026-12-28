import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROTOCOL,
  encodeManifest,
  decodeManifest,
  planFileParts,
  isInternalTelegramFile,
  mergeFolderStates,
  generateContentKey,
  encryptBytesTde1,
  decryptBytesTde1,
  encryptedStreamSize,
  encryptManifestCaption,
  decryptManifestCaption,
  isEncryptedCaption,
  sealFolderState,
  openFolderState,
  encodeKeyBackup,
  inspectKeyBackup,
  decodeKeyBackup,
  wouldCreateFolderCycle,
  resolveUniqueName,
  classifyFile,
  formatBytes,
} from '../dist/index.js';

test('td1 manifest v1 round-trip matches TeleDrive format', () => {
  const caption = encodeManifest({
    id: 'file-123',
    name: 'Quarterly Report.pdf',
    folderPath: '/Work/2026/',
    folderId: 'fld-1',
    mimeType: 'application/pdf',
    sizeBytes: 420_000,
    favorite: true,
    createdAt: 1700000000000,
    modifiedAt: 1700000100000,
  });

  assert.ok(caption.startsWith('td1:'));
  const decoded = decodeManifest(caption);
  assert.ok(decoded);
  assert.equal(decoded.v, 1);
  assert.equal(decoded.id, 'file-123');
  assert.equal(decoded.n, 'Quarterly Report.pdf');
  assert.equal(decoded.p, 'Work/2026');
  assert.equal(decoded.fid, 'fld-1');
  assert.equal(decoded.fv, true);
  assert.equal(decoded.s, 420_000);
});

test('td1 manifest v2 split part round-trip and part planning', () => {
  const size = 2600 * 1024 * 1024; // 2.6 GiB
  const plan = planFileParts(size);
  assert.equal(plan.partCount, Math.ceil(size / PROTOCOL.PART_SIZE));
  assert.equal(plan.parts[0].partOffset, 0);
  assert.equal(plan.parts[0].partSize, PROTOCOL.PART_SIZE);
  const last = plan.parts.at(-1);
  assert.equal(last.partOffset + last.partSize, size);

  const caption = encodeManifest({
    id: 'big-vid',
    name: '4k-movie.mkv',
    sizeBytes: size,
    partCount: plan.partCount,
    partIndex: 2,
    partOffset: plan.parts[2].partOffset,
    partSize: plan.parts[2].partSize,
  });
  const decoded = decodeManifest(caption);
  assert.equal(decoded.v, 2);
  assert.equal(decoded.pc, plan.partCount);
  assert.equal(decoded.pi, 2);
  assert.equal(decoded.po, plan.parts[2].partOffset);
});

test('isInternalTelegramFile protects system metadata documents', () => {
  assert.equal(isInternalTelegramFile('teledrive.folders.json', '#teledrive-folders'), true);
  assert.equal(isInternalTelegramFile('anything.bin', '#teledrive-keybackup'), true);
  assert.equal(isInternalTelegramFile('teledrive.custom.dat', ''), true);
  assert.equal(isInternalTelegramFile('photo.jpg', 'td1:{"id":"1","n":"photo.jpg"}'), false);
});

test('mergeFolderStates respects clocks and tombstones', () => {
  const remote = {
    v: 1,
    f: [
      { id: 'a', p: null, n: 'OldName', ct: 1, mt: 100, ca: 100 },
      { id: 'b', p: null, n: 'Deleted', ct: 1, mt: 100, ca: 100 },
    ],
    d: [{ id: 'c', at: 500 }],
  };
  const local = {
    v: 1,
    f: [
      { id: 'a', p: null, n: 'NewName', ct: 1, mt: 200, ca: 200 },
      { id: 'c', p: null, n: 'Resurrected', ct: 1, mt: 600, ca: 600 },
    ],
    d: [{ id: 'b', at: 300 }],
  };
  const merged = mergeFolderStates(remote, local);
  assert.equal(merged.f.find((x) => x.id === 'a')?.n, 'NewName');
  assert.equal(merged.f.find((x) => x.id === 'b'), undefined);
  assert.equal(merged.f.find((x) => x.id === 'c')?.n, 'Resurrected');
});

test('TDE1 encryption/decryption works for empty, small, and multi-chunk (>1MiB) data', async () => {
  const key = generateContentKey();
  const wrongKey = generateContentKey();

  for (const size of [0, 37, 1024 * 1024 + 12345]) {
    const input = new Uint8Array(size);
    for (let i = 0; i < size; i++) input[i] = (i * 31) & 0xff;

    const encrypted = await encryptBytesTde1(key, input);
    assert.equal(encrypted.byteLength, encryptedStreamSize(size));

    const decrypted = await decryptBytesTde1(key, encrypted);
    assert.deepEqual(decrypted, input);

    await assert.rejects(() => decryptBytesTde1(wrongKey, encrypted));

    // Tamper last byte
    const tampered = encrypted.slice();
    tampered[tampered.length - 1] ^= 0x01;
    await assert.rejects(() => decryptBytesTde1(key, tampered));
  }
});

test('tde1 caption and TDFS folder state seal/open round-trip', async () => {
  const key = generateContentKey();
  const raw = encodeManifest({ id: 'x', name: 'secret.txt', sizeBytes: 12, encrypted: true });
  const sealedCap = await encryptManifestCaption(key, raw);
  assert.equal(isEncryptedCaption(sealedCap), true);
  assert.equal(await decryptManifestCaption(key, sealedCap), raw);

  const foldersJson = JSON.stringify({ v: 1, f: [{ id: 'f1', n: 'Private', ct: 1, mt: 1 }], d: [] });
  const sealedFolders = await sealFolderState(key, foldersJson);
  assert.equal(await openFolderState(key, sealedFolders), foldersJson);
  await assert.rejects(() => openFolderState(null, sealedFolders));
});

test('TDKB passphrase key backup round-trip (fast test iterations)', async () => {
  const key = generateContentKey();
  const backup = await encodeKeyBackup(key, 'correct-horse-battery', 'my favorite pet', 1000);
  const info = inspectKeyBackup(backup);
  assert.equal(info.hint, 'my favorite pet');
  assert.equal(info.iterations, 1000);

  const restored = await decodeKeyBackup(backup, 'correct-horse-battery');
  assert.deepEqual(restored, key);
  await assert.rejects(() => decodeKeyBackup(backup, 'wrong-password'));
});

test('folder cycle check, unique naming, classifyFile, formatBytes', () => {
  const folders = [
    { id: '1', name: 'Root', parentId: null, color: 'default', starred: false, trashedAt: null, createdAt: 1, modifiedAt: 1, updatedClock: 1, ownerName: 'me' },
    { id: '2', name: 'Child', parentId: '1', color: 'default', starred: false, trashedAt: null, createdAt: 1, modifiedAt: 1, updatedClock: 1, ownerName: 'me' },
    { id: '3', name: 'Grandchild', parentId: '2', color: 'default', starred: false, trashedAt: null, createdAt: 1, modifiedAt: 1, updatedClock: 1, ownerName: 'me' },
  ];
  assert.equal(wouldCreateFolderCycle('1', '3', folders), true);
  assert.equal(wouldCreateFolderCycle('3', '1', folders), false);
  assert.equal(resolveUniqueName('report.pdf', ['report.pdf', 'report (1).pdf']), 'report (2).pdf');
  assert.equal(classifyFile('application/pdf', 'doc.pdf'), 'pdf');
  assert.equal(classifyFile('text/csv', 'data.csv'), 'spreadsheet');
  assert.equal(formatBytes(1536), '1.5 KB');
});
