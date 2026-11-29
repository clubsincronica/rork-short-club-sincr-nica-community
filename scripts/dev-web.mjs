#!/usr/bin/env node
/**
 * dev-web.mjs — Servidor local para la app web (Expo Router static export).
 *
 * POR QUÉ EXISTE
 * El backend en Render aplica CORS con allowlist y rechaza (HTTP 500) cualquier
 * origin que no esté en CORS_ORIGINS. Durante el desarrollo local el browser
 * manda `Origin: http://localhost:8081`, que si no está en la allowlist rompe
 * TODO (login, eventos, reservas, crear eventos).
 *
 * Este servidor resuelve el problema sin depender de Render:
 *   - Sirve la app estática (dist-local) en el mismo origen que la API.
 *   - Reenvía /api, /health y /socket.io al backend de Render BORRANDO el
 *     header Origin (sin Origin el backend no aplica CORS y responde 200).
 *
 * USO
 *   1) Exportar la web con API relativa (same-origin):
 *        npx cross-env EXPO_PUBLIC_API_BASE_URL=relative npx expo export --platform web --output-dir dist-local
 *        (en PowerShell: $env:EXPO_PUBLIC_API_BASE_URL='relative'; npx expo export --platform web --output-dir dist-local)
 *   2) Levantar el servidor:
 *        node scripts/dev-web.mjs
 *   3) Abrir http://localhost:8788 en el browser.
 *
 * Opciones: --port=8788 --dir=dist-local --backend=https://clubsincronica-backend.onrender.com
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? true];
  })
);

const PORT = Number(args.port || process.env.PORT || 8788);
const STATIC_DIR = path.resolve(ROOT, String(args.dir || 'dist-local'));
const BACKEND = String(
  args.backend || process.env.BACKEND_URL || 'https://clubsincronica-backend.onrender.com'
);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const API_PREFIXES = ['/api', '/health', '/socket.io'];

function isApiPath(urlPath) {
  return API_PREFIXES.some((prefix) => urlPath === prefix || urlPath.startsWith(`${prefix}/`));
}

/** Reenvía la request al backend sin el header Origin (evita el rechazo CORS). */
function proxyToBackend(req, res) {
  const target = new URL(req.url, BACKEND);
  const headers = { ...req.headers };
  delete headers.origin;
  delete headers.referer;
  delete headers.host;
  delete headers['sec-fetch-site'];
  delete headers['sec-fetch-mode'];
  delete headers['sec-fetch-dest'];
  headers.host = target.host;

  const upstream = target.protocol === 'https:' ? https : http;

  const proxyReq = upstream.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );

  proxyReq.on('error', (error) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Proxy error: ${error.message}` }));
    }
  });

  // El browser aborta requests ( navigación, reload ) → ECONNRESET normal.
  req.on('error', () => {});
  res.on('error', () => {});
  req.pipe(proxyReq);
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const safePath = path.normalize(urlPath).replace(/^([/\\])+/, '');
  let filePath = path.join(STATIC_DIR, safePath);

  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback: todas las rutas de expo-router devuelven index.html
    filePath = path.join(STATIC_DIR, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(404).end('No encontrado. ¿Exportaste con --output-dir dist-local?');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const urlPath = new URL(req.url, 'http://localhost').pathname;
  if (isApiPath(urlPath)) {
    proxyToBackend(req, res);
    return;
  }
  serveStatic(req, res);
});

// WebSocket (socket.io) → backend
server.on('clientError', (err, socket) => {
  if (!socket.destroyed) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  const target = new URL(req.url, BACKEND);
  const upstream = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: target.host };
  delete headers.origin;
  delete headers.referer;

  const proxyReq = upstream.request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || (target.protocol === 'https:' ? 443 : 80),
    path: target.pathname + target.search,
    method: req.method,
    headers,
  });

  proxyReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
    const lines = Object.entries(upstreamRes.headers).map(([key, value]) => `${key}: ${value}`);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
    if (upstreamHead && upstreamHead.length) socket.write(upstreamHead);
    if (head && head.length) upstreamSocket.write(head);
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });

  proxyReq.on('error', () => socket.destroy());
  proxyReq.end();
});

server.listen(PORT, () => {
  console.log(`\n  Club Sincrónica · web local`);
  console.log(`  ➜  http://localhost:${PORT}`);
  console.log(`  ➜  static:  ${STATIC_DIR}`);
  console.log(`  ➜  backend: ${BACKEND}  (proxy sin Origin → CORS no bloquea)\n`);
});
