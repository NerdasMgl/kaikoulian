#!/bin/bash
set -eu
app_dir=$(cd "$(dirname "$0")" && pwd)
exec /usr/bin/python3 "$app_dir/key_setup.py" --open
