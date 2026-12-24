#!/usr/bin/env node
/**
 * Minimal zero-dependency static HTTP server for Playwright E2E and local demo preview.
 * Supports both root `/` hosting and strict GitHub Pages subpath `/ha-3d-floorplan/` hosting
 * (rejecting root-relative asset requests leaked from `/ha-3d-floorplan/` pages with 404!).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(process.argv[2] || 'demo-dist');
const port = Number(process.argv[3] || 4173);
const SUBPATH_PREFIX = '/ha-3d-floorplan';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  let reqUrl = (req.url || '/').split('?')[0];

  if (reqUrl === SUBPATH_PREFIX) {
    res.writeHead(301, { Location: `${SUBPATH_PREFIX}/` });
    res.end();
    return;
  }

  const referer = String(req.headers.referer || '');
  const fromSubpathPage = referer.includes(`${SUBPATH_PREFIX}/`);

  if (reqUrl.startsWith(`${SUBPATH_PREFIX}/`)) {
    reqUrl = reqUrl.slice(SUBPATH_PREFIX.length) || '/';
  } else if (fromSubpathPage) {
    // Strictly emulate GitHub Pages subpath hosting: any root-absolute `/assets/...` or `/models/...`
    // requested from a page under `/ha-3d-floorplan/` MUST 404!
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found (escaped GitHub Pages subpath)');
    return;
  }

  const safeSubPath = path.normalize(decodeURIComponent(reqUrl)).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(rootDir, safeSubPath);

  if (!filePath.startsWith(rootDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }
    const data = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[serve-static] Serving ${rootDir} at http://127.0.0.1:${port} (and ${SUBPATH_PREFIX}/)`);
});
