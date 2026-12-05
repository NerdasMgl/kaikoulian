"""Private Mac mini client. Only synthetic transcripts reach the local VoxCPM2 model."""
import argparse
from array import array
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import secrets
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
import wave


ROOT = Path.home() / "Library/Application Support/Kaikoulian/VoxCPM2"
ENGINE = "VoxCPM2-MLX-8bit"
DEFAULT_PREVIEW = "我会先到社区问问大家，现在最需要解决的问题是什么。"


def save_json(path, value):
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as out:
        json.dump(value, out)
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post(config, route, *, data=b"", headers=None):
    base_url = config["base_url"].rstrip("/")
    parts = urlsplit(base_url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        raise ValueError("配对文件中的工作台 HTTPS 地址无效。")
    # Machine credentials are never forwarded to a redirect or a login page.
    context = ssl.create_default_context()
    try:
        import certifi
    except ImportError:
        pass
    else:
        context.load_verify_locations(certifi.where())
    client = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=context))
    fields = dict(headers or {})
    if route != "/pair":
        fields["Authorization"] = "Bearer " + config["token"]
    req = urllib.request.Request(base_url + "/api/editorial/voice" + route, data=data, headers=fields, method="POST")
    with client.open(req, timeout=60) as reply:
        return None if reply.status == 204 else json.loads(reply.read(32768))


def pair(folder, handoff):
    pairing = json.loads(handoff.read_text())
    fingerprint = hashlib.sha256(pairing["code"].encode("ascii")).hexdigest()
    dest = folder / "device.json"
    if dest.exists():
        saved = json.loads(dest.read_text())
        if saved.get("pairing") == fingerprint and saved.get("base_url") == pairing["base_url"]:
            print("本机已使用这份配对文件连接。")
            return
    # Save our chosen local secret before exchanging the one-use code. A retry
    # after an interrupted reply reuses exactly this token. Keep any old device until success.
    draft = folder / "pairing.pending"
    config = json.loads(draft.read_text()) if draft.exists() else {}
    if config.get("pairing") != fingerprint or config.get("base_url") != pairing["base_url"]:
        config = dict(base_url=pairing["base_url"], token=secrets.token_urlsafe(32), pairing=fingerprint)
        save_json(draft, config)
    result = post(config, "/pair", data=json.dumps(dict(code=pairing["code"], token=config["token"])).encode(),
                  headers={"Content-Type": "application/json"})
    if not isinstance(result, dict) or result.get("paired") is not True:
        raise ValueError("工作台未确认配对。")
    os.replace(draft, dest)
    print("云端已确认这台配音设备。")


def voice_config(path):
    config = json.loads(path.read_text())
    if not isinstance(config, dict) or not all(isinstance(config.get(k), str) for k in ("python", "model")):
        raise ValueError("请在配音配置里填写原有 Python 和模型目录的完整路径。")
    for key in ("python", "model", "working_directory"):
        if key in config:
            config[key] = str(Path(config[key]).expanduser())
            if not Path(config[key]).is_absolute():
                raise ValueError("配音配置中的路径需要是完整路径。")
    if not Path(config["python"]).is_file() or not os.access(config["python"], os.X_OK):
        raise ValueError("原有 Python 解释器未找到。")
    model = Path(config["model"])
    if not (model / "config.json").is_file() or not any(model.glob("*.safetensors")):
        raise ValueError("这里找不到原先下载的本地模型文件。")
    info = json.loads((model / "config.json").read_text())
    quant = info.get("quantization") or info.get("quantization_config") or {}
    if str(info.get("model_type") or info.get("architecture")).lower() != "voxcpm2" or quant.get("bits") != 8:
        raise ValueError("原模型的配置需为 VoxCPM2、MLX 8-bit。")
    command = config.get("command")
    if command is not None:
        if not isinstance(command, list) or not command or not all(isinstance(x, str) and x for x in command):
            raise ValueError("请将原合成命令按参数写成数组。")
        if not any("{wav}" in x or "{prefix}" in x for x in command):
            raise ValueError("原合成命令需要将声音写到 {wav}，或用 {prefix} 输出 .wav。")
        if "parameters" in config or "seed" in config:
            raise ValueError("使用原命令时，请把试听参数和种子写在该命令或脚本中。")
    elif not isinstance(config.get("parameters"), dict) or "text" in config["parameters"]:
        raise ValueError("请把原试听的 model.generate 参数填入 parameters。使用原默认值时填空对象。")
    return config


def write_generated_wav(config, text, wav):
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load_model

    if config.get("seed") is not None:
        mx.random.seed(config["seed"])
    model = load_model(Path(config["model"]))
    with wave.open(str(wav), "wb") as out:
        out.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
        total = 0
        for segment in model.generate(text=text, **config["parameters"]):
            audio = np.asarray(segment.audio, dtype=np.float32).reshape(-1)
            total += len(audio)
            if segment.sample_rate != 48000 or total > 48000 * 300 or not np.isfinite(audio).all():
                raise ValueError("原合成程序输出的音频采样不完整。")
            out.writeframes((np.clip(audio, -1.0, 1.0) * 32767).astype("<i2").tobytes())


def render(config, text, dest):
    with tempfile.TemporaryDirectory(dir=dest.parent) as temporary:
        stage = Path(temporary)
        wav = stage / "answer.wav"
        if "command" in config:
            prompt = stage / "作答.txt"
            prompt.write_text(text)
            values = dict(python=config["python"], model=config["model"], text=text, text_file=str(prompt), wav=str(wav), prefix=str(wav.with_suffix("")))
            # Substitutions are arguments to exec. Text is never passed through a shell.
            markers = re.compile(r"\{(python|model|text|text_file|wav|prefix)\}")
            argv = [markers.sub(lambda match: values[match[1]], item) for item in config["command"]]
            if not Path(argv[0]).is_absolute():
                raise ValueError("原合成命令的第一项需要是完整路径或 {python}。")
            subprocess.run(argv, input=text.encode("utf-8"), cwd=config.get("working_directory", temporary),
                           check=True, timeout=1700)
        else:
            write_generated_wav(config, text, wav)
        encoded, checked = stage / "answer.m4a", stage / "check.wav"
        subprocess.run(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", "-b", "80000", str(wav), str(encoded)],
                       check=True, timeout=60)
        if not 128 <= encoded.stat().st_size <= 8 * 1024 * 1024:
            raise ValueError("合成录音大小异常。")
        subprocess.run(["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16@8000", "-c", "1", str(encoded), str(checked)],
                       check=True, timeout=60)
        with wave.open(str(checked), "rb") as raw:
            if not 4000 <= raw.getnframes() <= 8000 * 300:
                raise ValueError("这份录音的时长异常。")
            samples = array("h", raw.readframes(raw.getnframes()))
        if not samples or max(samples) - min(samples) < 64:
            raise ValueError("这份录音没有可听见的声音。")
        with encoded.open("rb") as stream:
            os.fsync(stream.fileno())
        os.replace(encoded, dest)


def generate_with_lease(folder, config, job, claim, dest):
    env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    with tempfile.TemporaryDirectory(dir=folder) as stage, tempfile.TemporaryFile(dir=folder) as prompt:
        received = Path(stage) / "rendered.m4a"
        prompt.write(job["text"].encode("utf-8"))
        prompt.seek(0)
        proc = subprocess.Popen([sys.executable, "-I", str(Path(__file__).resolve()), "render", str(received)],
                                stdin=prompt, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
        deadline = time.monotonic() + 1800
        try:
            while True:
                try:
                    result = proc.wait(timeout=40)
                    if result or not received.is_file():
                        raise RuntimeError("这次本地配音没有完成。")
                    os.replace(received, dest)
                    return
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= deadline:
                        raise RuntimeError("这次本地配音超时。")
                    post(config, f"/{job['id']}/renew", headers={"X-Vox-Lease": claim})
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def tick(folder):
    config = json.loads((folder / "device.json").read_text())
    state_path, audio = folder / "inflight.json", folder / "inflight.m4a"
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    if state.get("device") != config["pairing"]:
        state = {"lease": secrets.token_urlsafe(32), "device": config["pairing"]}
        # A crash after cleanup must never attach a previous file to a new task.
        audio.unlink(missing_ok=True)
        save_json(state_path, state)
    headers = {"X-Vox-Lease": state["lease"]}

    def clear():
        audio.unlink(missing_ok=True)
        state_path.unlink(missing_ok=True)

    try:
        if not (state.get("id") and audio.exists()):
            job = post(config, "/claim", headers=headers)
            if job is None:
                clear()
                return False
            if type(job.get("id")) is not int or job["id"] <= 0 or not isinstance(job.get("text"), str) or not 12 <= len(job["text"]) <= 750:
                raise ValueError("工作台返回的任务内容无效。")
            state["id"] = job["id"]
            save_json(state_path, state)
            try:
                generate_with_lease(folder, config, job, state["lease"], audio)
            except RuntimeError:
                post(config, f"/{state['id']}/failed", headers=headers)
                clear()
                raise
        result = post(config, f"/{state['id']}/audio", data=audio.read_bytes(),
                      headers=dict(headers, **{"Content-Type": "audio/mp4", "X-Vox-Engine": ENGINE}))
        if not isinstance(result, dict) or result.get("saved") is not True:
            raise ValueError("工作台尚未确认保存录音。")
        clear()
        print("一份模拟配音已交回工作台。", flush=True)
        return True
    except urllib.error.HTTPError as error:
        if error.code == 409:
            clear()
            return False
        if error.code in (400, 413, 415) and state.get("id"):
            post(config, f"/{state['id']}/failed", headers=headers)
            clear()
        raise


def probe(folder):
    device = json.loads((folder / "device.json").read_text())
    lease = secrets.token_urlsafe(32)
    headers = {"X-Vox-Lease": lease}
    job = post(device, "/check", headers=headers)
    if not isinstance(job, dict) or job.get("id") != "check" or not isinstance(job.get("text"), str) or not 12 <= len(job["text"]) <= 750:
        raise ValueError("云端试音单无效。")
    target = folder / "云端试音.m4a"
    generate_with_lease(folder, device, job, lease, target)
    receipt = post(device, "/check/audio", data=target.read_bytes(), headers=dict(headers, **{"Content-Type": "audio/mp4", "X-Vox-Engine": ENGINE}))
    if not isinstance(receipt, dict) or receipt.get("received_sha256") != hashlib.sha256(target.read_bytes()).hexdigest():
        raise ValueError("云端回执与本机试音音频不一致。")
    save_json(folder / "云端试音回执.json", receipt)
    print("云端已完整解码并核对这份试音。")


def main():
    parser = argparse.ArgumentParser(description="VoxCPM2 本地配音")
    cmds = parser.add_subparsers(dest="cmd", required=True)
    check = cmds.add_parser("check")
    check.add_argument("--config", type=Path)
    for name in ("work", "probe"):
        cmds.add_parser(name)
    cmd = cmds.add_parser("pair")
    cmd.add_argument("file", type=Path)
    cmd = cmds.add_parser("configure")
    cmd.add_argument("file", type=Path)
    make = cmds.add_parser("render")
    make.add_argument("destination", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    ROOT.mkdir(parents=True, exist_ok=True, mode=0o700)
    if args.cmd == "configure":
        config = voice_config(args.file)
        save_json(ROOT / "voice.json", config)
    elif args.cmd == "pair":
        pair(ROOT, args.file)
    elif args.cmd == "check":
        config = voice_config(args.config or ROOT / "voice.json")
        text = config.get("preview_text", DEFAULT_PREVIEW)
        if not isinstance(text, str) or not 1 <= len(text) <= 750:
            raise ValueError("请填写 1 到 750 个字的试听文字。")
        save_json(ROOT / "本机试听工单.json", dict(engine=ENGINE, text=text))
        render(config, text, ROOT / "本机试听.m4a")
        print("本机试听已由原来的 VoxCPM2 MLX 8-bit 配置完成。")
    elif args.cmd == "probe":
        probe(ROOT)
    elif args.cmd == "render":
        render(voice_config(ROOT / "voice.json"), sys.stdin.read(751), args.destination)
    else:
        with (ROOT / "work.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return
            while tick(ROOT):
                pass


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as exc:
        sys.exit(f"云端返回 {exc.code}。请检查配对或稍后重试。")
    except ValueError as exc:
        # Only local configuration and receipt messages are printed by installer checks.
        sys.exit(str(exc) if sys.argv[1:2] in (["configure"], ["check"]) else "配音文件或云端回执未通过检查。")
    except (OSError, RuntimeError, subprocess.SubprocessError):
        sys.exit("配音暂未完成。请检查本机合成程序与网络，再重试。")
