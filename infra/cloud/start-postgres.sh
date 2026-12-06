#!/usr/bin/env bash
set -euo pipefail
root=/var/lib/kaikoulian-meeting-cloud
image=kkl-meeting-local/postgres:17.10
container=kkl-meeting-cloud-db
if docker container inspect "$container" >/dev/null 2>&1; then
  docker start "$container" >/dev/null
  exit
fi

# The private file holds one locally generated hexadecimal value.
source "$root/private/postgres.env"
[[ "$KKL_PG_PASSWORD" =~ ^[0-9a-f]{50}$ ]]
export POSTGRES_PASSWORD="$KKL_PG_PASSWORD"
docker run -d --name "$container" --restart unless-stopped --network host \
  --memory 256m --memory-swap 650m --pids-limit 75 \
  --env POSTGRES_PASSWORD --env POSTGRES_USER=kkl_cloud --env POSTGRES_DB=postgres \
  --volume kkl-meeting-cloud-pg:/var/lib/postgresql/data "$image" \
  -h 127.0.0.1 -p 54721 -c shared_buffers=48MB -c work_mem=2MB -c maintenance_work_mem=24MB \
  -c max_connections=30 -c max_parallel_workers=1 -c max_parallel_workers_per_gather=0 >/dev/null
