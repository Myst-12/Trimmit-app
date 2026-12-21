// Static file server, this Mac only. Spotify's login needs http://127.0.0.1 (it rejects "localhost").
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const PORT = 5178;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const PUBLIC = /^\/(index\.html|css\/[\w-]+\.css|js\/(sources\/)?[\w-]+\.js)$/;

createServer(async (req, res) => {
  let path = new URL(req.url, 'http://x').pathname;
  if (path === '/' || path === '/callback') path = '/index.html';
  if (!PUBLIC.test(path)) return res.writeHead(404).end('Not found');
  try {
    const body = await readFile(new URL('.' + path, import.meta.url));
    res.writeHead(200, { 'Content-Type': `${TYPES[extname(path)]}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
})
  .on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Trimit is already running: http://127.0.0.1:${PORT}` : e);
    process.exit(1);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`Trimit: http://127.0.0.1:${PORT}`));
