/* GramDrive Service Worker v2 — App Shell Cache + Zero-RAM HTTP 206 MTProto Streaming */
const CACHE_NAME = 'gramdrive-shell-v2';
const SHELL_ASSETS = ['/', '/index.html', '/icon.svg', '/manifest.webmanifest'];
const STREAM_PREFIX = '/__stream/';
const DOWNLOAD_PREFIX = '/__download/';
const DEFAULT_CHUNK = 1024 * 1024; // 1 MiB per HTTP 206 response for instant seek & flat RAM
const RPC_TIMEOUT_MS = 30_000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function getTargetClient(clientId) {
  if (clientId) {
    const exact = await self.clients.get(clientId);
    if (exact) return exact;
  }
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.find((c) => c.focused) || all[0] || null;
}

async function rpcToClient(clientId, message) {
  const client = await getTargetClient(clientId);
  if (!client) {
    throw new Error('No active GramDrive tab available for streaming.');
  }
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      reject(new Error('Stream chunk request timed out.'));
    }, RPC_TIMEOUT_MS);

    channel.port1.onmessage = (ev) => {
      clearTimeout(timer);
      const data = ev.data;
      if (data && data.error) {
        reject(new Error(data.error));
      } else {
        resolve(data);
      }
    };

    client.postMessage(message, [channel.port2]);
  });
}

function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const spec = rangeHeader.replace('bytes=', '').split(',')[0].trim();
  const [startStr, endStr] = spec.split('-');

  if (startStr === '' && endStr !== '') {
    // Suffix range: bytes=-500
    const suffix = Math.min(totalSize, parseInt(endStr, 10));
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, totalSize - suffix), end: totalSize - 1 };
  }

  const start = parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) return null;

  let end;
  if (endStr && endStr !== '') {
    end = Math.min(totalSize - 1, parseInt(endStr, 10));
    if (!Number.isFinite(end) || end < start) return null;
    // Cap huge explicit ranges (e.g. bytes=0-999999999) to 2 MiB so browser streams progressively
    end = Math.min(end, start + 2 * DEFAULT_CHUNK - 1);
  } else {
    // Open-ended range (bytes=START-): serve 1 MiB chunk so video starts in < 1s
    end = Math.min(totalSize - 1, start + DEFAULT_CHUNK - 1);
  }

  return { start, end };
}

async function handleStreamRequest(event, streamId) {
  try {
    const meta = await rpcToClient(event.clientId, {
      type: 'GD_STREAM_META',
      streamId,
    });

    const totalSize = Number(meta.size || 0);
    const mimeType = meta.mimeType || 'application/octet-stream';

    if (totalSize <= 0) {
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: { 'Content-Type': mimeType, 'Accept-Ranges': 'bytes', 'Content-Length': '0' },
      });
    }

    const rangeHeader = event.request.headers.get('range');
    const range = parseRangeHeader(rangeHeader, totalSize) || {
      start: 0,
      end: Math.min(totalSize - 1, DEFAULT_CHUNK - 1),
    };

    if (event.request.method === 'HEAD') {
      return new Response(null, {
        status: rangeHeader ? 206 : 200,
        headers: {
          'Content-Type': mimeType,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(range.end - range.start + 1),
          ...(rangeHeader ? { 'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}` } : {}),
          'Cache-Control': 'no-store',
        },
      });
    }

    const chunk = await rpcToClient(event.clientId, {
      type: 'GD_STREAM_CHUNK',
      streamId,
      start: range.start,
      end: range.end,
    });

    const buffer = chunk.buffer;
    const byteLength = buffer ? buffer.byteLength : 0;
    const actualEnd = range.start + byteLength - 1;

    return new Response(buffer, {
      status: 206,
      headers: {
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${range.start}-${actualEnd}/${totalSize}`,
        'Content-Length': String(byteLength),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return new Response(String(err && err.message ? err.message : err), {
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}

async function handleDownloadRequest(event, streamId) {
  try {
    const meta = await rpcToClient(event.clientId, {
      type: 'GD_STREAM_META',
      streamId,
    });
    const totalSize = Number(meta.size || 0);
    const mimeType = meta.mimeType || 'application/octet-stream';
    const fileName = meta.fileName || 'download';

    let offset = 0;
    let cancelled = false;

    const stream = new ReadableStream({
      async pull(controller) {
        if (cancelled || offset >= totalSize) {
          controller.close();
          return;
        }
        const end = Math.min(totalSize - 1, offset + DEFAULT_CHUNK - 1);
        try {
          const chunk = await rpcToClient(event.clientId, {
            type: 'GD_STREAM_CHUNK',
            streamId,
            start: offset,
            end,
            isDownload: true,
          });
          const bytes = new Uint8Array(chunk.buffer);
          offset += bytes.byteLength;
          controller.enqueue(bytes);
          if (bytes.byteLength === 0 || offset >= totalSize) {
            controller.close();
          }
        } catch (err) {
          controller.error(err);
        }
      },
      cancel() {
        cancelled = true;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(totalSize),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return new Response(String(err && err.message ? err.message : err), {
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req.url.startsWith(self.location.origin)) return;

  const url = new URL(req.url);
  if (url.pathname.startsWith(STREAM_PREFIX)) {
    const streamId = decodeURIComponent(url.pathname.slice(STREAM_PREFIX.length));
    event.respondWith(handleStreamRequest(event, streamId));
    return;
  }

  if (url.pathname.startsWith(DOWNLOAD_PREFIX)) {
    const streamId = decodeURIComponent(url.pathname.slice(DOWNLOAD_PREFIX.length));
    event.respondWith(handleDownloadRequest(event, streamId));
    return;
  }

  if (req.method !== 'GET' || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('/index.html'))),
  );
});
