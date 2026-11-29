import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from replay import packets


class ReplayTests(unittest.TestCase):
    def setUp(self):
        self.raw={"channels":[{"name":"CH1","values":list(range(20))}],
                  "sampleRate":10,"startTime":0,"unit":"counts"}
        self.de={"featureNames":["gamma","delta","theta","alpha","beta"],
                 "frames":[{"t":0,"values":[5,1,2,3,4]},{"t":1,"values":[10,6,7,8,9]}]}

    def test_wire_time_and_second_window(self):
        elapsed=[0.]
        def sleep(dt): elapsed[0]+=dt
        items=list(packets(self.raw,self.de,'x',12,False,sleep=sleep,now=lambda:elapsed[0]))
        rows=[p for _,p in items if p.get('type')=='samples']
        self.assertEqual(rows[0]['de'],[1,2,3,4,5])
        self.assertEqual([x for p in rows for x in p['channels'][0]],list(range(20)))
        self.assertEqual([p['seq'] for p in rows],list(range(len(rows))))
        self.assertEqual([p['de'] for p in rows if 'de' in p],[[1,2,3,4,5],[6,7,8,9,10]])
        self.assertAlmostEqual(elapsed[0],.8)
        self.assertEqual(items[-1][1]['nextSample'],20)

    def test_paused_seek_has_no_future_samples(self):
        items=list(packets(self.raw,self.de,'x',9,True))
        self.assertEqual(items[-1],('ready',{'nextSample':9}))
        self.assertFalse(any('de' in p for _,p in items))
