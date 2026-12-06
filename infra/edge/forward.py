"""Keep only the meeting loopback connections alive through the existing SSH profile."""
import subprocess, time
while True:
    result=subprocess.run(['/usr/bin/ssh','-N','-T','-o','BatchMode=yes','-o','ExitOnForwardFailure=yes',
        '-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3','-o','ConnectTimeout=8',
        '-R','127.0.0.1:44720:127.0.0.1:4720','-R','127.0.0.1:44721:127.0.0.1:4722','kkl-aliyun'])
    time.sleep(5 if result.returncode==0 else 15)
