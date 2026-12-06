import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolClient } from 'pg';

/** Resolve the exact simulated identities created by seed on this installation. */
export async function meetingRoster(client: Pick<PoolClient,'query'>) {
  const filename = join(process.env.MEETING_PRIVATE_DIR || '.meeting', 'meeting-accounts.json');
  const entries: {username:string;role:string}[] = JSON.parse(await readFile(filename,'utf8'));
  const roles = entries.map(row=>row.role);
  const names = entries.map(row=>row.username);
  if (new Set(roles).size !== 6 || new Set(names).size !== 6 || entries.length !== 6)
    throw Error('独立会议环境的角色清单不完整');
  const result = await client.query<{id:string;role:string;simulated:boolean}>(
    `select u.id,u.role,u.simulated from unnest($1::text[],$2::text[]) as roster(login,expected_role)
     join users u on u.username=roster.login and u.role::text=roster.expected_role where u.simulated`,
    [names,roles]);
  if (result.rowCount !== entries.length) throw Error('模拟账号清单和本环境不一致');
  return result.rows;
}
