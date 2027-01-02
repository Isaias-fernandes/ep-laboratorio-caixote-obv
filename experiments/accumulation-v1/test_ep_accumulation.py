import unittest
from ep_accumulation import inspect, cmf, evaluate, confirm, STEP

def bar(i, o, h, l, c, v=100):return (i*STEP,o,h,l,c,v)
class Test(unittest.TestCase):
    def test_flat(self):
        a=[bar(i,100,100.5,99.5,100) for i in range(40)]
        self.assertFalse(inspect(a)['watch'])
    def test_gap(self):
        a=[bar(i,100,100.5,99.5,100) for i in range(41) if i!=20]
        self.assertIsNone(inspect(a))
    def test_zero_volume(self):
        a=[bar(i,100,100.5,99.5,100,0) for i in range(40)]
        self.assertFalse(inspect(a)['filtered'])
        self.assertIsNone(cmf(a))
    def test_next_open_and_ambiguous(self):
        a=[bar(0,100,101,99,100),bar(1,102,106,98,102)]
        self.assertEqual(evaluate(a,0,1)['first'],'ambiguous')
        self.assertAlmostEqual(evaluate(a,0,1)['net'],-.2)
    def test_no_future(self):
        self.assertIsNone(evaluate([bar(0,100,101,99,100)],0,1))
    def test_watch(self):
        a=[bar(i,106,106.5,105.5,106) for i in range(34)]
        a += [bar(i,100,101,99.5,100,40) for i in range(34,40)]
        self.assertTrue(inspect(a)['watch'])
        self.assertFalse(inspect(a)['filtered']) # flat OBV
    def test_invalidation(self):
        a=[bar(i,100,101,99.5,100) for i in range(40)]+[bar(40,100,103,98,102,200)]
        self.assertIsNone(confirm(a,39,{'support':99.5,'resistance':101}))
    def test_breakout(self):
        a=[bar(i,100,101,99,100.8) for i in range(40)]+[bar(40,101,104,100,103.8,200)]
        self.assertEqual(confirm(a,39,{'support':99,'resistance':101}),40)
if __name__=='__main__':unittest.main()
