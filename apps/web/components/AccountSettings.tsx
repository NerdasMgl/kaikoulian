'use client';

import { useState, type FormEvent } from 'react';

type Account = { username: string };
type Save = (path: string, data: Record<string, string>) => Promise<{username?:string}>;

export function AccountSettings({ account, save, onUsername }: {
  account: Account;
  save: Save;
  onUsername: (username: string) => void;
}) {
  const [form, setForm] = useState<'username' | 'password' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function choose(next: typeof form) {
    setForm(next);
    setStatus('');
    setError('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !form) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (form === 'username') {
        const username = String(fields.get('username') ?? '').trim();
        if (!username) throw new Error('请输入新账号名。');
        const saved = await save('me/username', { username });
        if (!saved.username) throw new Error('暂未收到新账号名，请刷新后查看。');
        onUsername(saved.username);
        setStatus('账号名已修改。下次请用新账号名登录。');
      } else {
        const currentPassword = String(fields.get('currentPassword') ?? '');
        const newPassword = String(fields.get('newPassword') ?? '');
        if (newPassword !== fields.get('confirmPassword')) throw new Error('两次输入的新密码不一致。');
        await save('me/password', { currentPassword, newPassword });
        setStatus('密码已修改。其他设备需要用新密码登录。');
      }
      setForm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return <section className="account-settings">
    <p>登录账号 <strong>{account.username}</strong></p>
    <div className="account-buttons">
      <button type="button" disabled={busy} onClick={() => choose('username')}>修改账号名</button>
      <button type="button" disabled={busy} onClick={() => choose('password')}>修改密码</button>
    </div>
    {form && <form key={form} onSubmit={submit}>
      {form === 'username' ?
        <>
          <label>新账号名<input name="username" required minLength={3} maxLength={64} defaultValue={account.username} autoComplete="username" /></label>
          <small>保存后，用新账号名和原密码登录。</small>
        </> :
        <>
          <label>当前密码<input name="currentPassword" type="password" required autoComplete="current-password" /></label>
          <label>新密码<input name="newPassword" type="password" required minLength={8} maxLength={256} autoComplete="new-password" /></label>
          <label>再次输入新密码<input name="confirmPassword" type="password" required minLength={8} maxLength={256} autoComplete="new-password" /></label>
          <small>新密码至少 8 个字符。保存后，其他设备需要重新登录。</small>
        </>}
      <div className="account-buttons">
        <button type="submit" disabled={busy}>{busy ? '正在保存…' : form === 'username' ? '保存账号名' : '保存新密码'}</button>
        <button type="button" disabled={busy} onClick={() => choose(null)}>取消</button>
      </div>
    </form>}
    {status && <p role="status">{status}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
  </section>;
}
