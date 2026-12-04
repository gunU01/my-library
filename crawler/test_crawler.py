import socket
from unittest.mock import Mock, patch
import pytest
from fastapi.testclient import TestClient
import crawler
import login
import server

@pytest.fixture(autouse=True)
def allowed(monkeypatch):
    monkeypatch.setenv('CRAWLER_ALLOWED_HOSTS', 'example.com')
    monkeypatch.setenv('CRAWLER_LOGIN_URL', 'https://www.example.org/')

@pytest.mark.parametrize('url', ['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://example.com:444', 'https://u@example.com', 'https://example.com.evil.test'])
def test_reject_url(url):
    with pytest.raises(crawler.CrawlError):
        crawler.validate_url(url)

def test_public_dns():
    with patch('crawler.socket.getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('169.254.169.254', 443))]):
        with pytest.raises(crawler.CrawlError):
            crawler.public_addresses('example.com')

def test_links():
    page = Mock(url='https://example.com/list')
    query = lambda n: f'/viewer?cid=c{n}&bookCode=b&sortno={n}'
    row = lambda title, link, cid='c': {'title':title, 'link':link, 'cid':cid}
    page.locator.return_value.evaluate_all.return_value = [
        row('one', query(1) + '#top'), row('duplicate', query(1)), row('two', query(2)),
        row('no cid', query(3), ''), row('hash', '#'), row('outside', 'https://other.test' + query(4)),
        row('not viewer', '/5?cid=c&bookCode=b&sortno=5'), row('missing sortno', '/viewer?cid=c&bookCode=b'),
        row('empty cid param', '/viewer?cid=&bookCode=b&sortno=6'), row('bad', 'https://example.com:bad' + query(7))]
    assert [(e['title'], e['link']) for e in crawler.extract_episodes(page)] == [('one', 'https://example.com' + query(1)), ('two', 'https://example.com' + query(2))]

def test_api():
    client = TestClient(server.app, base_url='http://127.0.0.1:8000')
    with patch('server.crawl', return_value=[{'title':'a','text':'b'}]):
        assert client.post('/crawl', json={'url':'https://example.com'}).json() == {'items':[{'title':'a','text':'b'}]}
    with patch('server.crawl', side_effect=crawler.CrawlError('selector_timeout','missing',[{'title':'a','text':'b','link':'https://example.com/1'}])):
        result = client.post('/crawl', json={'url':'https://example.com'}).json()
        assert result['items'] == [{'title':'a','text':'b'}] and result['warning']['code']=='selector_timeout'
    assert client.post('/crawl', json={'url':'https://localhost'}).status_code == 403

@pytest.mark.parametrize('headers', [{'Host': 'rebound.test'}, {'Origin': 'https://other.test'}])
def test_api_refuses_foreign_callers(headers):
    client = TestClient(server.app, base_url='http://127.0.0.1:8000')
    with patch('server.crawl') as crawl:
        assert client.post('/crawl', json={'url':'https://example.com'}, headers=headers).status_code == 403
    crawl.assert_not_called()

def test_api_accepts_the_app_origin():
    client = TestClient(server.app, base_url='http://localhost:8000', headers={'Origin': 'http://127.0.0.1:5500'})
    with patch('server.crawl', return_value=[]):
        assert client.post('/crawl', json={'url':'https://example.com'}).json() == {'items': []}

@pytest.mark.parametrize('status', [401,403,429,451])
def test_denied_status(status):
    with pytest.raises(crawler.CrawlError) as exc:
        crawler.check_status(status)
    assert exc.value.code == 'access_denied'

def test_csv(tmp_path):
    file = tmp_path/'result.csv'
    crawler.save_csv([{'title':'a','link':'https://example.com/1','text':'first\nsecond'}], file)
    import csv
    with file.open(encoding='utf-8-sig') as f:
        assert list(csv.DictReader(f))[0]['content'] == 'first\nsecond'

@pytest.mark.parametrize('existing', [False, True])
def test_saved_login_is_owner_only(tmp_path, monkeypatch, existing):
    file = tmp_path/'session.json'
    if existing:
        file.write_text('{}')
        file.chmod(0o644)
    monkeypatch.setattr(login, 'SESSION_FILE', file)
    monkeypatch.setattr(crawler, 'SESSION_FILE', file)
    login.save_login({'cookies': [{'domain': '.example.org', 'name': 'a'}], 'origins': []})
    assert file.stat().st_mode & 0o777 == 0o600
    assert crawler.saved_login()['cookies'] == [{'domain': '.example.org', 'name': 'a'}]
    assert list(tmp_path.iterdir()) == [file]

def test_csv_neutralises_formulas(tmp_path):
    file = tmp_path/'result.csv'
    texts = ['=1+1', '+1', '-1', '@a', '\ta', '\ra', 'a=1', '', "'a"]
    crawler.save_csv([{'title':t,'link':'https://example.com/1','text':t} for t in texts], file)
    import csv
    with file.open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    expected = ["'=1+1", "'+1", "'-1", "'@a", "'\ta", "'\ra", 'a=1', '', "'a"]
    assert [r['title'] for r in rows] == [r['content'] for r in rows] == expected
