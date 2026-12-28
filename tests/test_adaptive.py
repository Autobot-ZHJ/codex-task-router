import unittest
from src.router import route
class AdaptiveTests(unittest.TestCase):
    def test_multi_files(self):
        self.assertEqual(route('修改 a.py b.py c.py')['level'],'complex')
    def test_structure_context(self):
        self.assertEqual(route('调整接口',context={'projectKind':'embedded-c','activeExtension':'.c'})['level'],'complex')
        self.assertEqual(route('解释这个变量',context={'projectKind':'embedded-c','activeExtension':'.c'})['level'],'quick')
    def test_failure_escalates_only_followup(self):
        c={'recentRuns':[{'level':'standard','outcome':'failure'}]}
        self.assertEqual(route('继续修复',context=c)['level'],'complex')
        self.assertEqual(route('解释一个函数',context=c)['level'],'quick')
    def test_continuation_preserves_level(self):
        self.assertEqual(route('继续',context={'recentRuns':[{'level':'complex','outcome':'response'}]})['level'],'complex')
    def test_explicit_wins(self):
        self.assertEqual(route('迁移代码','quick',{'recentRuns':[{'level':'complex','outcome':'failure'}]})['level'],'quick')
    def test_risk(self):
        self.assertEqual(route('修改接口数据类型及默认值')['level'],'complex')
if __name__=='__main__': unittest.main()
