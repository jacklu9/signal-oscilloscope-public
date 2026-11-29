"""Local TCP/PTY integration tests; the Muse test also runs with pylsl installed."""
import http.client
import importlib.util
import json
import os
from pathlib import Path
import pty
from queue import Empty, Queue
import signal
import subprocess
import sys
import tempfile
import termios
from threading import Thread
from time import monotonic, sleep
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit
import uuid

TOOLS = Path(__file__).resolve().parents[1]/"tools"
sys.path.insert(0,str(TOOLS))
from sensor_v1 import Writer, objects_from, to_protocol

# The normal bridge __main__ also answers a diagnostic signal in the test
# process. A hung CI worker can report its Python stack before being reaped.
BRIDGE_MAIN = """
import faulthandler, runpy, signal
faulthandler.register(signal.SIGUSR1)
runpy.run_module("bridge", run_name="__main__", alter_sys=True)
"""


class InputTests(unittest.TestCase):
    def start(self,*args):
        proc = subprocess.Popen([sys.executable,"-c",BRIDGE_MAIN,"--port","0",*map(str,args)],
                                cwd=TOOLS,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        def stop():
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=2)
        def cleanup():
            stop()
            for pipe in (proc.stdin,proc.stdout,proc.stderr):
                pipe.close()
        self.addCleanup(cleanup)
        # Read exactly the ready line or EOF. Waiting stops immediately when
        # the server binds, independent of the CI machine's pipe polling.
        lines = Queue(maxsize=1)
        reader = Thread(target=lambda: lines.put(proc.stdout.readline()),daemon=True)
        reader.start()
        try:
            line = lines.get(timeout=15).decode(errors="replace").strip()
        except Empty:
            line = "<no ready line after 15 seconds>"
            if proc.poll() is None:
                proc.send_signal(signal.SIGUSR1)
                sleep(.15)  # Give the signal handler time to dump its stack to stderr.
        if not line.startswith("http://127.0.0.1:"):
            status = proc.poll()
            stop()
            reader.join(timeout=1)
            detail = proc.stderr.read().decode(errors="replace").strip()
            self.fail(f"Bridge startup failed (pid={proc.pid}, exit={status}, ready={line!r}). "
                      f"stderr: {detail or '<empty>'}")
        return proc,urlsplit(line).port

    def connect(self,port,origin="http://127.0.0.1:8000"):
        client = http.client.HTTPConnection("127.0.0.1",port,timeout=12)
        self.addCleanup(client.close)
        client.request("GET","/stream",headers={"Origin":origin})
        response = client.getresponse()
        self.addCleanup(response.close)
        return response

    def receive(self,proc,response):
        self.assertEqual(response.status,200)
        frames,ending = [], None
        for event in response.read().decode().split("\n\n"):
            if event.startswith("data: "):
                frames.append(json.loads(event[6:]))
            elif event.startswith("event: end\ndata: "):
                ending = json.loads(event.split("\ndata: ")[1])
        self.assertEqual(proc.wait(timeout=5),0)
        return frames,ending

    def frames(self):
        w = Writer("testing",3,"ADC",["A0","A1"])
        return [w.hello(),w.samples([[10,11],[50,51]]),w.samples([[13],[53]],[1,2,3,4,5]),w.end()]

    def test_local_servers_bind_without_reverse_lookup(self):
        from bridge import Bridge, LoopbackHTTPServer
        from serve import LocalServer, Preview
        with patch("socket.getfqdn", side_effect=AssertionError("unexpected reverse lookup")):
            for kind, handler in ((LoopbackHTTPServer,Bridge),(LocalServer,Preview)):
                with self.subTest(server=kind.__name__), kind(("127.0.0.1",0),handler) as server:
                    self.assertEqual(server.server_name,"127.0.0.1")
                    self.assertEqual(server.server_port,server.socket.getsockname()[1])
                    self.assertGreater(server.server_port,0)

    def test_fragments_and_clock_validation(self):
        frames = self.frames()
        payload = "\n".join(json.dumps(f,ensure_ascii=False) for f in frames).encode()
        self.assertEqual(list(to_protocol(objects_from(bytes([b]) for b in payload),())),frames)
        for key,value in (("seq",0),("firstSample",3),("streamId","other"),("v",2)):
            broken = [*frames[:2],{**frames[2],key:value},frames[3]]
            with self.assertRaises(ValueError):
                list(to_protocol(broken,()))
        with self.assertRaisesRegex(ValueError,"end"):
            list(to_protocol(frames[:-1],()))
        with self.assertRaisesRegex(ValueError,"end"):
            list(to_protocol([*frames,frames[1]],(),finite_file=True))

    def test_de_only_on_complete_window(self):
        w = Writer("fractional",2.5,"V",["P"])
        with self.assertRaisesRegex(ValueError,"DE"):
            w.samples([[1.,2.]],[0.]*5)
        self.assertEqual((w.seq,w.count),(0,0))
        frames = [w.hello(),w.samples([[1.,2.,3.]],[0.]*5),w.samples([[4.,5.]],[1.]*5),w.end()]
        self.assertEqual(list(to_protocol(frames,())),frames)
        early = {**frames[1],"channels":[[1.,2.]]}
        with self.assertRaisesRegex(ValueError,"DE"):
            list(to_protocol([frames[0],early],()))

    def test_tcp_formal_file_wait_and_pacing(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"later.ndjson"
            proc,port = self.start("--input",path,"--rate","50000")
            self.assertEqual(self.connect(port,"https://example.invalid").status,403)
            frames = self.frames()
            path.write_text("\n".join(map(json.dumps,frames)))
            start = monotonic()
            output,ending = self.receive(proc,self.connect(port))
            self.assertEqual(output,frames)
            self.assertEqual(ending,{"reason":"eof"})
            self.assertGreaterEqual(monotonic()-start,.96)  # 3 pts / hello rate of 3 Hz

    def test_truncated_session_does_not_invent_end(self):
        proc,port = self.start()
        response = self.connect(port)
        data = self.frames()[:-1]
        proc.stdin.write("\n".join(map(json.dumps,data)).encode())
        proc.stdin.close()
        frames,ending = self.receive(proc,response)
        self.assertEqual(frames,data)
        self.assertEqual(ending["reason"],"error")

    def test_legacy_bridge(self):
        proc,port = self.start("--channels","P1","--rate","3","--unit","mV","--stream-id","custom")
        response = self.connect(port)
        proc.stdin.write(b'{"channels":[[1,2]]}\n{"channels":[[3]],"de":[1,2,3,4,5]}')
        proc.stdin.close()
        w=Writer("custom",3,"mV",["P1"])
        self.assertEqual(self.receive(proc,response),([w.hello(),w.samples([[1,2]]),w.samples([[3]],[1,2,3,4,5]),w.end()],{"reason":"eof"}))

    def test_bare_sensor_requires_its_own_metadata(self):
        proc,port = self.start()
        response = self.connect(port)
        proc.stdin.write(b'{"channels":[[500],[200]]}\n')
        proc.stdin.close()
        frames,ending = self.receive(proc,response)
        self.assertEqual(frames,[])
        self.assertEqual(ending["reason"],"error")

    def test_serial_pty_to_tcp(self):
        master,slave = pty.openpty()
        self.addCleanup(os.close,master)
        self.addCleanup(os.close,slave)
        proc,port = self.start("--command",sys.executable,TOOLS/"serial_input.py","--port",os.ttyname(slave))
        self.assertTrue(termios.tcgetattr(slave)[3] & termios.ICANON)
        response = self.connect(port)
        limit = monotonic()+4
        while termios.tcgetattr(slave)[3] & termios.ICANON:
            if monotonic()>limit:
                self.fail("serial port did not open")
            sleep(.02)
        frames = self.frames()
        wire = ("\n".join(json.dumps(f,ensure_ascii=False) for f in frames)+"\n").encode()
        for i in range(0,len(wire),7):
            os.write(master,wire[i:i+7])
        self.assertEqual(self.receive(proc,response),(frames,{"reason":"eof"}))

    @unittest.skipUnless(importlib.util.find_spec("pylsl"),"optional pylsl is not installed")
    def test_synthetic_lsl_to_tcp(self):
        self.lsl_capture(False)

    @unittest.skipUnless(importlib.util.find_spec("pylsl"),"optional pylsl is not installed")
    def test_synthetic_lsl_timestamp_gap(self):
        self.lsl_capture(True)

    def lsl_capture(self,gap):
        os.environ["LSLAPICFG"] = str(TOOLS/"lsl-local.cfg")
        import pylsl
        source = "synthetic-test-"+uuid.uuid4().hex
        info = pylsl.StreamInfo("Muse","EEG",2,256,pylsl.cf_float32,source)
        channels = info.desc().append_child("channels")
        for label in ("AF7","AF8"):
            channel = channels.append_child("channel")
            channel.append_child_value("unit","microvolts")
            channel.append_child_value("label",label)
        outlet = pylsl.StreamOutlet(info)
        proc,port = self.start("--command",sys.executable,TOOLS/"muse_lsl.py","--source-id",source,"--samples","24")
        response = self.connect(port)
        self.assertTrue(outlet.wait_for_consumers(8),"LSL inlet did not attach")
        stamp = pylsl.local_clock()
        for i in range(24):
            delay = .5 if gap and i>=20 else 0.
            outlet.push_sample([i+.5,-i-.25],timestamp=stamp+i/256+delay)
        frames,ending = self.receive(proc,response)
        if gap:
            self.assertEqual(ending["reason"],"error")
            self.assertFalse(any(f["type"]=="end" for f in frames))
            return
        self.assertEqual(ending,{"reason":"eof"})
        self.assertEqual(frames[0],Writer("muse-local",256,"µV",["AF7","AF8"]).hello())
        self.assertEqual([x for f in frames if f["type"]=="samples" for x in f["channels"][0]],[i+.5 for i in range(24)])
        self.assertEqual([x for f in frames if f["type"]=="samples" for x in f["channels"][1]],[-i-.25 for i in range(24)])
        self.assertEqual(frames[-1]["nextSample"],24)
        self.assertEqual(list(to_protocol(frames,())),frames)


if __name__=="__main__":
    unittest.main()
