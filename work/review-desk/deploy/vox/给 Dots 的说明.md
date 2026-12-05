# 把已经试听过的声音接到工作台

在原来跑通 VoxCPM2 的 M4 Mac mini 上操作。安装程序使用那套 MLX 8-bit 环境和本地模型，全程沿用原试听参数。

## 先用原来的声音说一句话

1. 将「配音配置示例.json」另存为「配音配置.json」。填入原试听使用的 Python 完整路径和本地 8-bit 模型目录。Python 填虚拟环境里的 `bin/python`，模型目录内应有 `config.json` 和 `.safetensors` 权重。
2. 若原先调用 `model.generate`，把原先的参数原样抄入 `parameters`，包括当时使用的 `instruct`、`inference_timesteps`、`cfg_value` 等。只有原来全部使用默认值时才填 `{}`。若原来调用 `mx.random.seed`，另加顶层整数 `seed`。把 `preview_text` 换成上次试听的原文。
3. 在解压后的目录运行 `bash 安装配音.command --preview`。本机试听文件位于 `~/Library/Application Support/Kaikoulian/VoxCPM2/本机试听.m4a`，同目录会保存一份私有试听工单。

如果原先用自写合成脚本，配置可以改用 `command`。这个方式保留脚本里原有的音色、生成步骤和后处理。下面是参数排列示例，路径及参数名按实际脚本填写。

```json
{
  "python": "/原环境/bin/python",
  "model": "/本地模型/VoxCPM2-8bit",
  "working_directory": "/原试听的工作目录",
  "command": ["{python}", "/原试听目录/原合成脚本.py", "--model", "{model}", "--text-file", "{text_file}", "--output", "{wav}"],
  "preview_text": "填写上次试听的原文。"
}
```

命令的标准输入也会收到完整的模拟文字。支持 `{python}`、`{model}`、`{text_file}`、`{text}`、`{wav}` 和去掉扩展名的 `{prefix}`。原先若用 `python -m mlx_audio.tts.generate`，保留原试听的参数，并把输出设成 `--file_prefix {prefix} --join_audio --audio_format wav`。合成程序将本次生成的 WAV 写到 `{wav}`。如果原命令总是输出固定文件，可写一个本地适配脚本，在独立目录调用原命令并将本次新文件移到 `{wav}`。`parameters` 和 `seed` 仅用于直接调用模型的方式。

## 接上云端

1. 将管理员私下交付的「配对.json」放在安装程序旁边，双击「安装配音.command」。也可运行 `bash 安装配音.command --config /完整路径/配音配置.json --pair /完整路径/配对.json`。
2. 程序先复核本机试听，再向云端领取一句专用试音文字。云端完整解码试音，校验后签回接收时间和文件摘要。Dots 可以试听「云端试音.m4a」，并回报「云端试音回执.json」中的时间与摘要。老师的题库和复审记录只保留正式任务。
3. 安装后，每分钟检查一次是否有新的模拟作答。Mac 睡眠或断网时，工作台继续保管任务；Mac 恢复后自动接续。登录运行该任务的 macOS 账户即可工作。后续可用原 Python 运行 `worker.py probe` 重做私有云端试音。

设备凭据只在这台 Mac 的工作目录中生成。配对文件和 `device.json` 应保存在私有位置。工作者只领取模拟作答文字，并上传自己领取任务的录音。
