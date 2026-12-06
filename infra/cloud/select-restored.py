"""Point only the dedicated cloud services at a verified restored meeting snapshot."""
import argparse
import json
import os
import re
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('snapshot', type=Path)
parser.add_argument('receipt', type=Path)
args = parser.parse_args()

root = Path('/var/lib/kaikoulian-meeting-cloud/private')
snapshot = args.snapshot.resolve()
if snapshot.parent != root or not snapshot.is_dir():
    raise SystemExit('Snapshot must be an independent cloud import')
receipt = json.loads(args.receipt.read_text())
database = receipt.get('restoredDatabase', '')
if not re.fullmatch(r'kkl_recovery_[a-f0-9]{32}', database):
    raise SystemExit('Unrecognized recovery database name')
if not receipt.get('allDatabaseRowHashesMatch') or not receipt.get('allReferencedVersionsMatch'):
    raise SystemExit('Restore has not passed verification')
materials = snapshot / ('restore-' + database)
if not (materials / 'objects').is_dir():
    raise SystemExit('Restored media directory missing')

lines = (root / 'stage.env').read_text().splitlines()
for index, line in enumerate(lines):
    if line.startswith('DATABASE_URL='):
        if not line.endswith('/postgres'):
            raise SystemExit('Cloud staging must use the maintenance database')
        lines[index] = line.removesuffix('/postgres') + '/' + database
    elif line.startswith('MEETING_OBJECT_DIR='):
        lines[index] = 'MEETING_OBJECT_DIR=' + str(materials)
temp = root / 'application.env.next'
with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
    f.write('\n'.join(lines) + '\n')
temp.replace(root / 'application.env')
