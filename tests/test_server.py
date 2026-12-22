import json, os, socket, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class FakePostgresCursor:
    rowcount = 1
    def fetchone(self):
        return {"joke_id": 42}

class FakePostgresConnection:
    def __init__(self):
        self.sql = None
        self.params = None
    def execute(self, sql, params=()):
        self.sql = sql
        self.params = params
        return FakePostgresCursor()

class PostgresAdapterTests(unittest.TestCase):
    def test_image_insert_returns_joke_id_not_missing_id_column(self):
        from server import PGConnection
        raw = FakePostgresConnection()
        cursor = PGConnection(raw).execute(
            "INSERT INTO joke_images(joke_id,mime_type,image_data) VALUES(?,?,?) RETURNING joke_id",
            (42, "image/png", b"png-data"),
        )
        self.assertEqual(raw.sql, "INSERT INTO joke_images(joke_id,mime_type,image_data) VALUES(%s,%s,%s) RETURNING joke_id")
        self.assertEqual(cursor.fetchone(), {"joke_id": 42})


class DecimalFeedSerializationTests(unittest.TestCase):
    def test_postgres_average_is_json_serializable(self):
        from server import average_value, joke_dto

        class Cursor:
            def __init__(self, one=None, many=None):
                self.one = one
                self.many = many
            def fetchone(self):
                return self.one
            def fetchall(self):
                return self.many or []

        class Connection:
            def execute(self, sql, params=()):
                if "AVG(score)" in sql:
                    return Cursor({"n": 1, "avg": Decimal("3.0000000000")})
                if "FROM comments" in sql:
                    return Cursor(many=[])
                return Cursor()

        joke = {"id": 1, "author": "Tester", "body": "A test joke", "created_at": 1}
        payload = joke_dto(Connection(), joke, "visitor")
        self.assertEqual(average_value(Decimal("3.0000000000")), 3.0)
        encoded = json.dumps(payload)
        self.assertEqual(json.loads(encoded)["average"], 3.0)

class ServerIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        sock = socket.socket(); sock.bind(('127.0.0.1', 0)); cls.port = sock.getsockname()[1]; sock.close()
        env = os.environ.copy(); env.update({
            'PORT': str(cls.port), 'APP_SECRET': 'test-secret-' + 'x'*40,
            'ADMIN_PASSWORD': 'test-admin-password',
            'DATABASE_PATH': str(Path(cls.tmp.name) / 'test.sqlite3')
        })
        cls.proc = subprocess.Popen([sys.executable, str(ROOT/'server.py')], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        base = f'http://127.0.0.1:{cls.port}'
        for _ in range(80):
            try:
                urllib.request.urlopen(base+'/api/health', timeout=.2).read(); break
            except Exception: time.sleep(.05)
        else:
            raise RuntimeError('server did not start: '+str(cls.proc.stderr.read()))
        cls.base = base
        cls.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(__import__('http.cookiejar').cookiejar.CookieJar()))

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate(); cls.proc.wait(timeout=3); cls.tmp.cleanup()

    def request(self, path, method='GET', payload=None):
        data = None if payload is None else json.dumps(payload).encode()
        req = urllib.request.Request(self.base+path, data=data, method=method, headers={'Content-Type':'application/json'} if data else {})
        try:
            with self.opener.open(req, timeout=3) as r: return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e: return e.code, e.headers, e.read()

    def test_push_config_is_disabled_without_vapid_keys(self):
        status, _, body = self.request('/api/push/config')
        self.assertEqual(status, 200)
        self.assertFalse(json.loads(body)['enabled'])

    def test_static_page_and_assets(self):
        for path, marker in [('/', b'\xd0\x9d\xd0\xb8\xd0\xba\xd0\xbe\xd0\xbb\xd0\xb0\xd0\xb9'), ('/app.js', b'/api/register'), ('/sw.js', b'showNotification'), ('/style.css', b'--accent')]:
            status, headers, body = self.request(path)
            self.assertEqual(status, 200); self.assertIn(marker, body)
            if path == '/':
                self.assertIn(b'id="jokeImage"', body)
            if path == '/style.css':
                self.assertIn(b'#jokeImage::file-selector-button', body)
                self.assertIn(b'background: var(--accent)', body)
            if path == '/':
                self.assertIn("img-src 'self' data: blob:", headers.get('Content-Security-Policy', ''))

    def test_feed_has_retry_and_actionable_load_errors(self):
        source = (ROOT / 'static' / 'app.js').read_text(encoding='utf-8')
        self.assertIn('Повторить загрузку', source)
        self.assertIn('Feed loading failed:', source)
        self.assertIn('Не удалось связаться с сервером.', source)

    def test_register_login_vote_comment(self):
        status, _, body = self.request('/api/register', 'POST', {'email':'voter@example.com','username':'Tester','password':'long-password-123'})
        self.assertEqual(status, 201)
        status, _, body = self.request('/api/me')
        self.assertEqual(json.loads(body)['user']['username'], 'Tester')
        status, _, _ = self.request('/api/logout', 'POST', {})
        self.assertEqual(status, 200)
        status, _, _ = self.request('/api/login', 'POST', {'email':'voter@example.com','password':'long-password-123'})
        self.assertEqual(status, 200)
        status, _, created = self.request('/api/jokes', 'POST', {'text':'Шутка для проверки голосования'})
        self.assertEqual(status, 201)
        joke_id = json.loads(created)['id']
        status, _, body = self.request(f'/api/jokes/{joke_id}/vote', 'POST', {'score':9})
        self.assertEqual(status, 201)
        status, _, _ = self.request(f'/api/jokes/{joke_id}/vote', 'POST', {'score':8})
        self.assertEqual(status, 409)
        status, _, _ = self.request(f'/api/jokes/{joke_id}/comments', 'POST', {'text':'Смешно!'})
        self.assertEqual(status, 201)

    def test_profile_update_uses_existing_account_and_session(self):
        status, _, body = self.request('/api/register', 'POST', {'email':'profile@example.com','username':'ProfileUser','password':'long-password-123'})
        self.assertEqual(status, 201)
        user_id = json.loads(body)['user']['id']
        status, _, body = self.request('/api/me', 'PATCH', {'email':'updated-profile@example.com','username':'UpdatedUser','currentPassword':'long-password-123'})
        self.assertEqual(status, 200)
        updated = json.loads(body)['user']
        self.assertEqual(updated['id'], user_id)
        self.assertEqual(updated['username'], 'UpdatedUser')
        self.assertEqual(updated['email'], 'updated-profile@example.com')
        status, _, body = self.request('/api/me')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['user']['id'], user_id)

    def test_profile_update_requires_authentication(self):
        status, _, _ = self.request('/api/logout', 'POST', {})
        self.assertEqual(status, 200)
        status, _, body = self.request('/api/me', 'PATCH', {'email':'no-session@example.com','username':'NoSession'})
        self.assertEqual(status, 401)


    def test_joke_creation_is_visible_in_feed_after_request_finishes(self):
        status, _, body = self.request('/api/jokes', 'POST', {'text':'Проверка сохранения публикации'})
        self.assertEqual(status, 201)
        created = json.loads(body)
        status, _, feed = self.request('/api/jokes')
        self.assertEqual(status, 200)
        items = json.loads(feed)['items']
        self.assertTrue(any(item['id'] == created['id'] and item['text'] == 'Проверка сохранения публикации' for item in items))

    def test_joke_image_upload_and_inline_delivery(self):
        import base64
        png = bytes.fromhex('89504e470d0a1a0a') + b'test-image-bytes'
        payload = {'text':'Шутка с картинкой','imageType':'image/png','imageData':base64.b64encode(png).decode()}
        status, _, body = self.request('/api/jokes', 'POST', payload)
        self.assertEqual(status, 201)
        joke = json.loads(body)
        self.assertTrue(joke['hasImage'])
        status, headers, body = self.request(f"/api/jokes/{joke['id']}/image")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), 'image/png')
        self.assertEqual(headers.get('Content-Disposition'), 'inline')
        self.assertEqual(body, png)

    def test_joke_image_rejects_mime_signature_mismatch(self):
        import base64
        payload = {'text':'Неверная картинка','imageType':'image/png','imageData':base64.b64encode(b'not-a-png').decode()}
        status, _, body = self.request('/api/jokes', 'POST', payload)
        self.assertEqual(status, 422)
        self.assertEqual(json.loads(body)['error'], 'invalid_image')

    def test_production_refuses_sqlite_fallback(self):
        env = os.environ.copy()
        env.pop('DATABASE_URL', None)
        env['REQUIRE_DATABASE'] = 'true'
        code = 'import server;\nwith server.db(): pass'
        result = subprocess.run([sys.executable, '-c', code], cwd=ROOT, env=env, capture_output=True, text=True, timeout=5)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('DATABASE_URL is required', result.stderr)

    def test_health_and_duplicate_email(self):
        status, _, body = self.request('/api/health')
        self.assertEqual(status, 200); self.assertTrue(json.loads(body)['ok']); self.assertEqual(json.loads(body)['database'], 'sqlite')
        status, _, _ = self.request('/api/register', 'POST', {'email':'duplicate@example.com','username':'Tester2','password':'long-password-123'})
        self.assertEqual(status, 201)
        status, _, _ = self.request('/api/register', 'POST', {'email':'duplicate@example.com','username':'Tester3','password':'long-password-123'})
        self.assertEqual(status, 409)

if __name__ == '__main__': unittest.main()
