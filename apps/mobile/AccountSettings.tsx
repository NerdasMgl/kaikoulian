import React, {useState} from 'react';
import {Text, TextInput, View, type TextStyle} from 'react-native';
import type {Learner, LearnerAPI} from '../../packages/contracts/src/client';
import {readableError} from '../../packages/domain/src/recorder';
import {Button, styles as ui} from './Report';

export default function AccountSettings({account, api, input, onUsername}: {
  account: Learner;
  api: LearnerAPI;
  input: TextStyle;
  onUsername: (username:string) => void;
}) {
  const [form, setForm] = useState<'username'|'password'|null>(null);
  const [values, setValues] = useState({username:'', current:'', next:'', confirm:''});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function open(next:typeof form) {
    setForm(next);
    setValues({username:account.username, current:'', next:'', confirm:''});
    setMessage('');
    setError('');
  }
  async function save() {
    if (!form || busy) return;
    setBusy(true);
    setError('');
    try {
      if (form === 'username') {
        const username = values.username.trim();
        if (username.length < 3) throw new Error('账号名至少要 3 个字符。');
        const saved=await api.post<{username:string}>('/me/username', {username});
        onUsername(saved.username);
        setMessage('账号名已修改。下次请用新账号名登录。');
      } else {
        if (values.next.length < 8) throw new Error('新密码至少 8 个字符。');
        if (values.next !== values.confirm) throw new Error('两次输入的新密码不一致。');
        await api.post('/me/password', {currentPassword:values.current, newPassword:values.next});
        setMessage('密码已修改。其他设备需要用新密码登录。');
      }
      setForm(null);
      setValues({username:'', current:'', next:'', confirm:''});
    } catch(e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  }
  const passwords = [['current','当前密码'],['next','新密码'],['confirm','再次输入新密码']] as const;
  return <View>
    <Text style={ui.sub}>账号设置</Text>
    <Text style={ui.body}>登录账号 {account.username}</Text>
    <View style={ui.actions}>
      <Button label="修改账号名" disabled={busy} onPress={()=>open('username')}/>
      <Button label="修改密码" disabled={busy} onPress={()=>open('password')}/>
    </View>
    {form === 'username' && <>
      <Text style={ui.body}>新账号名</Text>
      <TextInput accessibilityLabel="新账号名" autoComplete="username" style={input} value={values.username}
        maxLength={64} autoCapitalize="none" autoCorrect={false}
        onChangeText={username=>setValues({...values,username})}/>
      <Text style={ui.minor}>保存后，用新账号名和原密码登录。</Text>
    </>}
    {form === 'password' && <>
      {passwords.map(([key,label])=><View key={key}>
        <Text style={ui.body}>{label}</Text>
        <TextInput accessibilityLabel={label} secureTextEntry autoCapitalize="none" autoCorrect={false}
          maxLength={256} autoComplete={key==='current'?'current-password':'new-password'} style={input}
          value={values[key]} onChangeText={value=>setValues(previous=>({...previous,[key]:value}))}/>
      </View>)}
      <Text style={ui.minor}>新密码至少 8 个字符。保存后，其他设备需要重新登录。</Text>
    </>}
    {form&&<View style={ui.actions}>
      <Button label={busy?'正在保存…':form==='username'?'保存账号名':'保存新密码'} active disabled={busy} onPress={()=>void save()}/>
      <Button label="取消" disabled={busy} onPress={()=>open(null)}/>
    </View>}
    {message&&<Text accessibilityLiveRegion="polite" style={ui.body}>{message}</Text>}
    {error&&<Text accessibilityRole="alert" style={ui.body}>{error}</Text>}
  </View>;
}
