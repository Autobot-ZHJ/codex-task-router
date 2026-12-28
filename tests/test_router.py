import unittest
from src.router import route

class RoutingTests(unittest.TestCase):
    def test_quick(self):
        for prompt in ('解释这个函数','查找变量 foo','Rename local variable foo to bar','添加一行注释'):
            self.assertEqual(route(prompt)['level'], 'quick', prompt)
    def test_standard(self):
        for prompt in ('修复 Python 编辑器的保存错误','比较两个 YAML 文件的字段类型差异','Implement a feature','整理这个模块'):
            self.assertEqual(route(prompt)['level'], 'standard', prompt)
    def test_complex(self):
        for prompt in ('跨文件重构代码','分析跨模块依赖与数据一致性','排查复杂并发缺陷','Refactor multiple files and migrate schema'):
            self.assertEqual(route(prompt)['level'], 'complex', prompt)
    def test_complex_risk_wins_over_quick(self):
        self.assertEqual(route('简单修改数据库迁移逻辑')['level'], 'complex')
    def test_long_prompt(self):
        self.assertEqual(route('修复 ' + 'a'*1200)['level'], 'complex')
    def test_manual_override(self):
        self.assertEqual(route('解释函数','complex')['model'], 'gpt-6.3-astra')
    def test_safe_model_and_effort(self):
        expected = [('quick','gpt-6-luna','low'),('standard','gpt-6.2-sol','medium'),('complex','gpt-6.3-astra','high')]
        for level,model,effort in expected:
            data=route({'quick':'解释函数','standard':'实现功能','complex':'复杂重构'}[level],level)
            self.assertEqual((data['model'],data['effort']), (model,effort))
    def test_invalid(self):
        with self.assertRaises(ValueError): route('')
        with self.assertRaises(ValueError): route('test','unknown')

if __name__ == '__main__': unittest.main()
