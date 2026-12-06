"""Extract the timed answer from a longer recording for staff playback."""
import subprocess
import sys

import imageio_ffmpeg


def main():
    start_ms, end_ms = map(int, sys.argv[3:5])
    if not 0 <= start_ms < end_ms <= 3600000:
        raise ValueError("录音片段范围无效。")
    subprocess.run([
        imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error",
        "-protocol_whitelist", "file", "-format_whitelist", "matroska,mov,wav,ogg,mp3,flac,aac",
        "-ss", str(start_ms / 1000), "-i", sys.argv[1], "-map", "0:a:0",
        "-t", str((end_ms - start_ms) / 1000), "-ac", "1", "-b:a", "64k", sys.argv[2],
    ], check=True, capture_output=True, timeout=40)


if __name__ == "__main__":
    main()
