import type { PoolClient } from 'pg';

/** Resolve the exact simulated identities created by seed on this installation. */
export async function meetingRoster(client: Pick<PoolClient,'query'>) {
  const result = await client.query<{id:string;role:string;simulated:boolean}>(
    `select u.id,u.role,u.simulated from meeting_demo_accounts d
      join users u on u.id=d.account_id and u.role=d.role where u.simulated`,
  );
  if (result.rowCount !== 6) throw Error('模拟账号清单不完整，请先初始化会议环境');
  return result.rows;
}
