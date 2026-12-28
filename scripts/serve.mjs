import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const port = Number(process.argv[2] || 4177);
const dashboard = new URL('../dashboard.html', import.meta.url);
createServer((req, res) => {
    if (req.url !== '/' || req.method !== 'GET') return res.writeHead(404).end();
    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
    });
    res.end(readFileSync(dashboard));
}).listen(port, '127.0.0.1', () => console.log('Orethium dashboard http://127.0.0.1:' + port + '/'));
