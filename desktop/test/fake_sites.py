"""The fake Batcave, MangaDex and WeebCentral from devtest/scraper_test.py, as a real https server.
Page pictures are refused unless the site's cookie and Referer come along, like the real one."""
import http.server, os, ssl, subprocess, sys, tempfile
from urllib.parse import urlparse, unquote
here = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(here, '../../devtest/scraper_test.py')).read().split('# ---------------------------------------------------------------- the test')[0]
sys.argv = ['x', tempfile.mkdtemp(), '0']
exec(src.replace('from playwright.async_api import async_playwright', ''))

class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def out(self, code, body, kind='text/html', **h):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
        for k, v in h.items(): self.send_header(k.replace('_', '-'), v)
        self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        host, path = self.headers.get('Host', '').split(':')[0], unquote(urlparse(self.path).path).replace(' ', '%20')
        if host == 'batcave.biz':
            if path in IMAGES:
                good = 'human=yes' in (self.headers.get('Cookie') or '') and '/reader/' in (self.headers.get('Referer') or '')
                print('img', path, good, self.headers.get('Referer'), self.headers.get('Sec-Fetch-Dest'), flush=True)
                return self.out(200, IMAGES[path], 'image/png') if good else self.out(403, 'no cookie or referer', 'text/plain')
            p = series_page() if path == '/17720-teen-titans-2003.html' else BAT.get(path) or (page('home') if path == '/' else None)
            return self.out(200, p, Set_Cookie='human=yes; Path=/; Secure; HttpOnly') if p else self.out(404, 'nope')
        if host in ('uploads.example', 'cdn.example'): return self.out(200, png(7), 'image/png')
        code, text = text_answer(f'https://{host}{self.path}')
        self.out(code, text, 'application/json' if 'mangadex' in host else 'text/html')

d = tempfile.mkdtemp()
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=fake', '-keyout', d + '/k', '-out', d + '/c'], check=True, capture_output=True)
s = http.server.ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('FAKE_PORT', '8443'))), H)
cx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); cx.load_cert_chain(d + '/c', d + '/k'); s.socket = cx.wrap_socket(s.socket, server_side=True)
print('ready', flush=True); s.serve_forever()
