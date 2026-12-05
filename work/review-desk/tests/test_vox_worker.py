"""Exercise the Mac adapter with a local test tone, independent of model weights."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

from deploy.vox import worker


class ExistingVoxEnvironment(unittest.TestCase):
    def test_configuration_refuses_a_different_model_or_quantization(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            model = folder / "voice"
            model.mkdir()
            (model / "test.safetensors").touch()
            cfg = folder / "voice.json"
            cfg.write_text(json.dumps(dict(python=sys.executable, model=str(model), parameters={"cfg_value":2.1})))
            for name, bits in (("other",8), ("voxcpm2",4), ("voxcpm",8)):
                (model / "config.json").write_text(json.dumps(dict(model_type=name, quantization={"bits":bits})))
                with self.assertRaises(ValueError):
                    worker.voice_config(cfg)
            (model / "config.json").write_text(json.dumps(dict(model_type="voxcpm2", quantization={"bits":8})))
            self.assertEqual(worker.voice_config(cfg)["parameters"], {"cfg_value":2.1})

    @unittest.skipUnless(sys.platform == "darwin", "Apple media encoder is supplied on the Mac mini")
    def test_adapter_preserves_arguments_and_validates_synthetic_pcm(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            script = folder / "original.py"
            text = "这是传输适配器的测试音。{wav} 作为文字传入。"
            script.write_text('''import math,sys,wave,struct
from pathlib import Path
text=Path(sys.argv[1]).read_text()
assert sys.stdin.read()==text and sys.argv[2]==text
with wave.open(sys.argv[3],"wb") as w:
 w.setparams((1,2,48000,0,"NONE","not compressed"))
 w.writeframes(b"".join(struct.pack("<h",int(4000*math.sin(i/20))) for i in range(96000)))
''')
            config = dict(python=sys.executable,model="/fixture",command=["{python}", str(script), "{text_file}", "{text}", "{wav}"])
            target = folder / "demo.m4a"
            worker.render(config, text, target)
            self.assertGreater(target.stat().st_size, 1000)
            self.assertEqual(target.read_bytes()[4:8], b"ftyp")
