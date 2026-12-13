"""Run after frontend build: python3 tests/games_dialog_browser.py (Playwright + Chrome)."""
from pathlib import Path
import shutil
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

STATIC = Path(__file__).resolve().parents[1] / 'static'


def fixture(route):
    path = urlsplit(route.request.url).path
    if path == '/api/games/list':
        games = [dict(id=str(i), name='Demo ' + str(i), platform='GBA', core='gba',
                      detected_core='gba', filename='demo.gba', path='/Games/demo.gba')
                 for i in range(28)]
        return route.fulfill(json={'games': games, 'cores': {'gba': 'GBA'}})
    if path.startswith('/api/'):
        return route.fulfill(json={'ok': True, 'authenticated': True, 'logged_in': True})
    file = STATIC / ('index.html' if path == '/' else path.removeprefix('/static/').lstrip('/'))
    return route.fulfill(path=file) if file.is_file() else route.fulfill(status=404)


def check(browser, width, height):
    touch = width < 1000
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=touch,
                            is_mobile=touch, service_workers='block')
    page.route('**/*', fixture)
    page.goto('https://nova.test/')
    page.evaluate('window.__novanasBridge.helpers.switchPage("games")')
    more = page.locator('.game-more-btn').first
    dialog = page.locator('#game-manage-modal')
    for _ in range(2):
        more.tap() if touch else more.click()
        # A panel appended below the library is visible to DOM checks but off screen.
        expect(dialog).to_be_in_viewport(ratio=1)
        page.locator('#btn-gm-delete').scroll_into_view_if_needed()
        close = page.locator('#btn-gm-close')
        expect(close).to_be_in_viewport(ratio=1)
        close.tap() if touch else close.click()
        expect(dialog).to_be_hidden()
        page.locator('#games-view-toggle').click()
    page.locator('#gm-pg-size').select_option('48')
    expect(page.locator('.game-card')).to_have_count(28)
    page.locator('#gm-pg-size').select_option('24')
    expect(page.locator('.game-card')).to_have_count(24)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('google-chrome'))
        for size in [(360, 740), (390, 844), (844, 390), (1280, 800)]:
            check(browser, *size)
        browser.close()
