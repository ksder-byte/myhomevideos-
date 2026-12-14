"""Install the video site's maintenance response in the existing MTProxyL HAProxy config."""
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

ROOT = Path('/opt/mtproxyl-haproxy')
CONFIG = ROOT / 'conf/haproxy.cfg'
BINARY = ROOT / 'sbin/haproxy'
SERVICE = 'mtproxyl-haproxy'


def response(body):
    headers = ('HTTP/1.1 503 Service Unavailable\r\n'
               'Content-Type: text/html; charset=utf-8\r\n'
               'Cache-Control: no-store\r\n'
               'Retry-After: 60\r\n'
               f'Content-Length: {len(body)}\r\n\r\n')
    return headers.encode('ascii') + body


def patch(config, page):
    lines = config.splitlines(keepends=True)
    sections = [i for i, line in enumerate(lines) if line.split('#')[0].split() == ['backend', 'myhomevideo']]
    if len(sections) != 1:
        raise ValueError('Ожидался один backend myhomevideo. Конфигурация не изменена.')
    start = sections[0] + 1
    end = next((i for i in range(start, len(lines)) if re.match(r'^\S', lines[i]) and not lines[i].startswith('#')), len(lines))
    rule = f'    errorfile 503 {page}\n'
    for i in range(start, end):
        if re.match(r'^\s*errorfile\s+503\b', lines[i]):
            if 'myhomevideo-maintenance-' not in lines[i]:
                raise ValueError('Уже задана другая страница 503. Проверьте конфигурацию.')
            lines[i] = rule
            break
    else:
        lines.insert(start, rule)
    return ''.join(lines)


def main():
    original = CONFIG.read_bytes()
    body = Path(__file__).with_name('maintenance.html').read_bytes()
    page = CONFIG.parent / ('myhomevideo-maintenance-' + hashlib.sha256(body).hexdigest()[:16] + '.http')
    result = patch(original.decode(), page).encode()
    page.write_bytes(response(body))
    page.chmod(0o644)
    with tempfile.TemporaryDirectory(dir=CONFIG.parent) as tmp:
        candidate = Path(tmp) / 'haproxy.cfg'
        shutil.copy2(CONFIG, candidate)
        candidate.write_bytes(result)
        subprocess.run([BINARY, '-c', '-f', candidate], check=True)
        if original != CONFIG.read_bytes():
            raise SystemExit('Конфигурация изменилась во время проверки. Повторите запуск.')
        if result != original:
            backup = CONFIG.with_name('haproxy.cfg.before-maintenance-' + str(time.time_ns()))
            shutil.copy2(CONFIG, backup)
            print('Резервная копия:', backup)
            candidate.replace(CONFIG)
        try:
            subprocess.run(['systemctl', 'reload', SERVICE], check=True)
        except (OSError, subprocess.CalledProcessError):
            if result != original:
                shutil.copy2(backup, candidate)
                candidate.replace(CONFIG)
                print('Исходная конфигурация восстановлена.')
            raise
    print('Страница технических работ подключена.')


if __name__ == '__main__':
    main()
