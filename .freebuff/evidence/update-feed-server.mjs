/**
 * Minimal static update feed for the end-to-end test.
 *
 * Serves exactly what electron-updater asks a real provider for: the manifest
 * (`latest.yml`) and the installer/blockmap it names. A generic HTTPS provider
 * serves the same bytes — the only difference here is that it is loopback, so
 * the test cannot depend on DNS/TLS to prove the updater works.
 *
 * Usage: node .freebuff/evidence/update-feed-server.mjs <dir> [port]
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "release-e2e");
const port = Number(process.argv[3] ?? 8099);

const TYPES = {
  ".yml": "text/yaml",
  ".yaml": "text/yaml",
  ".exe": "application/octet-stream",
  ".blockmap": "application/octet-stream",
  ".json": "application/json"
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const target = path.join(root, urlPath.replace(/^\/+/, ""));
  // Never serve outside the feed directory.
  if (!target.startsWith(root)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    console.log(`[feed] 404 ${urlPath}`);
    res.writeHead(404).end("not found");
    return;
  }
  const size = stat.size;
  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(target)] ?? "application/octet-stream",
    "Content-Length": String(size),
    "Cache-Control": "no-store"
  });
  console.log(`[feed] 200 ${urlPath} (${(size / 1024 / 1024).toFixed(1)} MB)`);
  if (req.method === "HEAD") { res.end(); return; }
  // Streamed, so a 100 MB installer never has to be buffered.
  const stream = fs.createReadStream(target);
  stream.on("error", () => res.destroy());
  // FEED_THROTTLE_BPS = bytes per second. Loopback delivers ~200 MB/s, which
  // finishes a download before any progress UI can be observed; throttling to a
  // realistic LAN/home speed makes the in-progress state (the "Downloading Latex
  // 1.2.2 · 23%" chip) observable. The bytes on the wire are identical.
  const throttle = Number(process.env.FEED_THROTTLE_BPS ?? 0);
  if (!throttle || throttle <= 0) {
    stream.pipe(res);
    return;
  }
  // Paced copy: fixed-size chunks released on a fixed interval. Deliberately
  // simple — a hand-rolled pause/resume throttle mis-sequenced the final chunks
  // and closed the socket at 98%, which made a healthy transfer look like a
  // network failure. Read-slice-then-write per tick cannot lose or reorder bytes.
  stream.destroy(); // ignore the auto-read stream above
  const chunkSize = Math.max(32 * 1024, Math.round(throttle / 50));
  const intervalMs = Math.max(1, (chunkSize / throttle) * 1000);
  const fd = fs.openSync(target, "r");
  const buf = Buffer.alloc(chunkSize);
  let offset = 0;
  const timer = setInterval(() => {
    if (offset >= size) {
      clearInterval(timer);
      fs.closeSync(fd);
      res.end();
      return;
    }
    const n = fs.readSync(fd, buf, 0, Math.min(chunkSize, size - offset), offset);
    if (n <= 0) {
      clearInterval(timer);
      fs.closeSync(fd);
      res.end();
      return;
    }
    offset += n;
    res.write(buf.subarray(0, n));
  }, intervalMs);
  res.on("close", () => {
    clearInterval(timer);
    try { fs.closeSync(fd); } catch { /* already closed */ }
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[feed] serving ${root} at http://127.0.0.1:${port}/`);
});
