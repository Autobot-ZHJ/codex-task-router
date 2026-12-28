import unittest
from src.router import route
class EffortTests(unittest.TestCase):
    def test_auto_levels(self):
        cases=[('解释函数','low'),('修复普通错误','medium'),('跨文件复杂重构','high'),('请做极其复杂的架构验证','xhigh')]
        for p,e in cases:self.assertEqual(route(p)['effort'],e)
    def test_manual_effort_overrides(self):
        for e in ('low','medium','high','xhigh'):
            r=route('解释函数','quick',effort_override=e)
            self.assertEqual((r['model'],r['effort']),('gpt-6-luna',e))
    def test_auto_model_manual_effort(self):
        r=route('跨文件复杂重构',effort_override='low')
        self.assertEqual((r['model'],r['effort']),('gpt-6.3-astra','low'))
    def test_manual_model_auto_effort(self):
        r=route('解释函数','complex')
        self.assertEqual((r['model'],r['effort']),('gpt-6.3-astra','low'))
    def test_repeated_failed_followup_xhigh(self):
        c={'recentRuns':[{'level':'complex','effort':'high','outcome':'failure'},{'level':'complex','effort':'high','outcome':'warning'}]}
        self.assertEqual(route('继续定位问题',context=c)['effort'],'xhigh')
        self.assertEqual(route('解释函数',context=c)['effort'],'low')
    def test_invalid(self):
        with self.assertRaises(ValueError):route('test',effort_override='max')
if __name__=='__main__':unittest.main()
