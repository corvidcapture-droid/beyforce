"""Local stand-in for Supabase: static site + PostgREST (/rest/v1) + a minimal auth API (/auth/v1)."""
import base64, hashlib, hmac, json, os, subprocess, threading, time, uuid, http.server, socketserver, urllib.request, urllib.error
import psycopg2

SECRET = 'local-secret-for-beyforce-tests-0123456789'
ROOT = __import__('os').path.dirname(__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
PGRST_PORT = 3011

def b64(b): return base64.urlsafe_b64encode(b).rstrip(b'=').decode()
def jwt(claims):
    h = b64(json.dumps({'alg': 'HS256', 'typ': 'JWT'}).encode()); p = b64(json.dumps(claims).encode())
    s = b64(hmac.new(SECRET.encode(), f'{h}.{p}'.encode(), hashlib.sha256).digest()); return f'{h}.{p}.{s}'
def db(): c = psycopg2.connect(host='/tmp', port=54322, user='postgres', dbname='postgres'); c.autocommit = True; return c

def session(uid, email):
    now = int(time.time())
    user = {'id': uid, 'aud': 'authenticated', 'role': 'authenticated', 'email': email, 'app_metadata': {'provider': 'email'}, 'user_metadata': {}, 'created_at': '2026-12-08T00:00:00Z'}
    return {'access_token': jwt({'sub': uid, 'role': 'authenticated', 'aud': 'authenticated', 'email': email, 'exp': now + 3600}), 'token_type': 'bearer',
            'expires_in': 3600, 'expires_at': now + 3600, 'refresh_token': 'r-' + uid, 'user': user}

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
    def body(self):
        n = int(self.headers.get('Content-Length') or 0); return self.rfile.read(n) if n else b''
    def send_json(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def auth(self, method):
        path = self.path.split('?')[0]; qs = self.path.split('?')[1] if '?' in self.path else ''
        data = json.loads(self.body() or b'{}') if method == 'POST' else {}
        c = db(); cur = c.cursor()
        if path == '/auth/v1/signup':
            cur.execute('select 1 from auth.users where email=%s', (data['email'].lower(),))
            if cur.fetchone(): return self.send_json(422, {'code': 422, 'msg': 'User already registered', 'message': 'User already registered'})
            uid = str(uuid.uuid4()); cur.execute('insert into auth.users (id,email,encrypted_password) values (%s,%s,%s)', (uid, data['email'].lower(), hashlib.sha256(data['password'].encode()).hexdigest()))
            return self.send_json(200, session(uid, data['email'].lower()))
        if path == '/auth/v1/token' and 'grant_type=password' in qs:
            cur.execute('select id,email from auth.users where email=%s and encrypted_password=%s', (data['email'].lower(), hashlib.sha256(data['password'].encode()).hexdigest()))
            r = cur.fetchone()
            if not r: return self.send_json(400, {'error': 'invalid_grant', 'error_description': 'Invalid login credentials', 'message': 'Invalid login credentials'})
            return self.send_json(200, session(str(r[0]), r[1]))
        if path == '/auth/v1/token':
            uid = data.get('refresh_token', '')[2:]; cur.execute('select id,email from auth.users where id=%s', (uid,)); r = cur.fetchone()
            return self.send_json(200, session(str(r[0]), r[1])) if r else self.send_json(400, {'message': 'bad refresh'})
        if path == '/auth/v1/user':
            tok = (self.headers.get('Authorization') or '').split(' ')[-1]
            try: claims = json.loads(base64.urlsafe_b64decode(tok.split('.')[1] + '==')); return self.send_json(200, session(claims['sub'], claims['email'])['user'])
            except Exception: return self.send_json(401, {'message': 'no user'})
        if path == '/auth/v1/logout': self.send_response(204); self.end_headers(); return
        self.send_json(404, {'message': 'not found'})
    def rest(self, method):
        url = f'http://127.0.0.1:{PGRST_PORT}' + self.path[len('/rest/v1'):]
        hdr = {k: v for k, v in self.headers.items() if k.lower() in ('content-type', 'prefer', 'accept', 'range', 'range-unit', 'content-profile', 'accept-profile')}
        a = self.headers.get('Authorization') or ''
        if a.count('.') == 2: hdr['Authorization'] = a
        req = urllib.request.Request(url, data=self.body() if method in ('POST', 'PATCH', 'PUT', 'DELETE') else None, headers=hdr, method=method)
        try: resp = urllib.request.urlopen(req); code = resp.status; body = resp.read(); rh = resp.headers
        except urllib.error.HTTPError as e: code = e.code; body = e.read(); rh = e.headers
        self.send_response(code)
        for k in ('Content-Type', 'Content-Range', 'Preference-Applied'):
            if rh.get(k): self.send_header(k, rh.get(k))
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def route(self, m):
        if self.path.startswith('/auth/v1'): return self.auth(m)
        if self.path.startswith('/rest/v1'): return self.rest(m)
        if m == 'GET': return super().do_GET()
        self.send_json(405, {})
    def do_GET(self): self.route('GET')
    def do_POST(self): self.route('POST')
    def do_PATCH(self): self.route('PATCH')
    def do_DELETE(self): self.route('DELETE')
    def do_HEAD(self): self.route('GET')

def start(port=8790):
    conf = f'/tmp/pgrst.conf'
    open(conf, 'w').write(f'db-uri = "postgres://authenticator:local@/postgres?host=/tmp&port=54322"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "{SECRET}"\nserver-port = {PGRST_PORT}\nserver-host = "127.0.0.1"\ndb-pool = 10\n')
    proc = subprocess.Popen([__import__('os').environ.get('POSTGREST', 'postgrest'), conf], stdout=open('/tmp/pgrst.log', 'w'), stderr=subprocess.STDOUT)
    for _ in range(50):
        try: urllib.request.urlopen(f'http://127.0.0.1:{PGRST_PORT}/'); break
        except Exception: time.sleep(0.2)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(('127.0.0.1', port), H); srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{port}/', proc
