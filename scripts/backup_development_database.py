"""Create and verify a PostgreSQL custom-format backup without exposing credentials."""
import argparse
import datetime
import os
from pathlib import Path
import shutil
import subprocess
import sys
import uuid


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output-dir', default='D:/loonflow-backups')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / 'backend'))
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'settings.config')
    from django.conf import settings
    config = settings.DATABASES['default']
    bundled = root / '.local-dev/postgresql/bin'
    dump = bundled / 'pg_dump.exe'
    restore = bundled / 'pg_restore.exe'
    dump_cmd = str(dump) if dump.exists() else shutil.which('pg_dump')
    restore_cmd = str(restore) if restore.exists() else shutil.which('pg_restore')
    if not dump_cmd or not restore_cmd:
        raise RuntimeError('pg_dump and pg_restore are required')
    output = Path(args.output_dir).resolve()
    output.mkdir(parents=True, exist_ok=True)
    name = f"loonflow-{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}.dump"
    temporary = output / (name + '.partial')
    env = os.environ.copy()
    env['PGPASSWORD'] = str(config['PASSWORD'])
    subprocess.run([dump_cmd, '--no-password', '--host', str(config['HOST']), '--port', str(config.get('PORT') or 5432),
                    '--username', str(config['USER']), '--format=custom', '--file', str(temporary), str(config['NAME'])],
                   env=env, check=True, capture_output=True)
    subprocess.run([restore_cmd, '--list', str(temporary)], check=True, capture_output=True)
    final = output / name
    temporary.rename(final)
    print(f'Backup created and archive verified: {final}')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(f'Backup failed ({type(exc).__name__}). No existing backups were removed.', file=sys.stderr)
        sys.exit(1)
