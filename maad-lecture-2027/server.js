// Standalone server for cPanel "Setup Node.js App" (or any Node host). Not used on Vercel.
// Serves /public and routes /api/* to the same handler Vercel uses.
const http = require('http'), fs = require('fs'), path = require('path');
const handler = require('./api/[...path].js');
const PUB = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function readBody(req) {
  return new Promise(resolve => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size <= 4.5 * 1024 * 1024) chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8'); const ct = req.headers['content-type'] || '';
      try {
        if (ct.includes('application/json')) return resolve(raw ? JSON.parse(raw) : {});
        if (ct.includes('application/x-www-form-urlencoded')) return resolve(Object.fromEntries(new URLSearchParams(raw)));
      } catch (_) {}
      resolve({});
    });
  });
}

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname.startsWith('/api/')) {
    req.body = await readBody(req);
    res.status = c => { res.statusCode = c; return res; };
    res.json = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    res.send = b => res.end(b);
    return handler(req, res);
  }
  const CODE = (process.env.EVENT_CODE || '4821').trim();
  const m = pathname.match(/^\/(\d{4})(\/?)$/);
  if (m) {                                                        // /{4-digit code} is the event page
    if (m[1] !== CODE) { res.statusCode = 404; return res.end('Not found'); }
    if (m[2]) { res.statusCode = 301; res.setHeader('Location', '/' + CODE + (new URL(req.url, 'http://x').search)); return res.end(); }
    res.setHeader('Content-Type', TYPES['.html']);
    return fs.createReadStream(path.join(PUB, 'index.html')).pipe(res);
  }
  if (pathname === '/' || pathname === '/index.html') { res.statusCode = 404; return res.end('Not found'); }
  let file = pathname;
  if (!path.extname(file)) file += '.html';                       // /admin -> admin.html
  const full = path.normalize(path.join(PUB, file));
  if (!full.startsWith(PUB) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.statusCode = 404; return res.end('Not found'); }
  res.setHeader('Content-Type', TYPES[path.extname(full)] || 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
}).listen(process.env.PORT || 3000);
