"""Serve a short-lived, local-only password form to set the desk's DeepSeek key."""
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import time
import webbrowser

PAGE = """<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>设置 DeepSeek 密钥 · 磨题工作台</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f6f4ed;color:#183d31;font:17px/1.6 system-ui,sans-serif}main{width:min(90%,500px);margin:12vh auto;padding:30px;background:white;border:1px solid #dadbcf;border-radius:16px}h1{font-size:25px;margin:0 0 16px}label,input,button{display:block;width:100%}input{padding:12px;border:1px solid #959f93;border-radius:6px;margin:8px 0 18px;font:inherit}button{background:#214b3d;color:white;border:0;border-radius:6px;padding:12px;font:inherit;cursor:pointer}button:disabled{opacity:.55}p{margin:8px 0 18px}#status{margin-top:16px}</style>
<main><h1>设置 DeepSeek 密钥</h1><p>保存到这台 Mac，供管理员模型测试台调用。</p><form><label for="k">DeepSeek API key</label><input id="k" type="password" placeholder="sk-…" required autocomplete="off" spellcheck="false" autocapitalize="none" autofocus><button>保存到本机</button></form><p id="status" role="status"></p></main>
<script>
const form=document.querySelector('form'),field=document.querySelector('input'),button=document.querySelector('button'),status=document.getElementById('status'),token=location.hash.slice(1);
form.onsubmit=async e=>{e.preventDefault();button.disabled=true;
try{const r=await fetch('/save',{method:'POST',headers:{'Content-Type':'application/json','X-Setup-Token':token},body:JSON.stringify({key:field.value.trim()})});const msg=await r.json();status.textContent=msg.message;if(r.ok){field.value='';form.hidden=true;}else button.disabled=false;}
catch{status.textContent='没有连接到本机设置服务，请重新打开设置入口。';button.disabled=false;}};
</script></html>"""

def main():
    os.umask(0o077)
    base=Path.home()/"Library/Application Support/Kaikoulian/review-model"
    base.mkdir(mode=0o700,parents=True,exist_ok=True)
    nonce=secrets.token_urlsafe(32)
    class Form(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def send(self,status,mime,body):
            b=body.encode()
            self.send_response(status)
            for k,v in {"Content-Type":mime,"Content-Length":str(len(b)),"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'"}.items():
                self.send_header(k,v)
            self.end_headers(); self.wfile.write(b)
        def do_GET(self):
            if self.path!="/" or self.headers.get("Host")!=address:
                return self.send(404,"text/plain","")
            self.send(200,"text/html; charset=utf-8",PAGE)
        def do_POST(self):
            ok=self.path=="/save" and self.headers.get("Host")==address and self.headers.get("Origin")=="http://"+address and hmac.compare_digest(self.headers.get("X-Setup-Token",""),nonce)
            if not ok: return self.send(403,"application/json",'{"message":"请使用专属本机链接。"}')
            try:
                size=int(self.headers.get("Content-Length",0))
                if not 1<=size<=2048: raise ValueError()
                key=json.loads(self.rfile.read(size))["key"]
                if not isinstance(key,str) or not re.fullmatch(r"sk-[A-Za-z0-9_-]{10,512}",key):raise ValueError()
            except (ValueError,KeyError,TypeError):
                return self.send(400,"application/json",'{"message":"请粘贴以 sk- 开头的完整密钥。"}')
            with tempfile.NamedTemporaryFile(mode="w",dir=base,delete=False) as f:
                f.write(key); f.flush(); os.fsync(f.fileno())
            os.replace(f.name,base/"deepseek.key")
            self.send(200,"application/json",'{"message":"密钥已保存到本机。回到管理员模型测试台即可使用。"}')
            self.server.finished=True
    with ThreadingHTTPServer(("127.0.0.1",0),Form) as server:
        address="127.0.0.1:"+str(server.server_port)
        url = "http://" + address + "/#" + nonce
        if "--open" in sys.argv[1:] and webbrowser.open(url):
            print("请在刚打开的浏览器页面填写密钥，保存后可关闭此窗口。", flush=True)
        else:
            print(url, flush=True)
        server.finished=False; server.timeout=1
        expires=time.monotonic()+7200
        while not server.finished and time.monotonic()<expires:server.handle_request()

if __name__=="__main__":
    main()
