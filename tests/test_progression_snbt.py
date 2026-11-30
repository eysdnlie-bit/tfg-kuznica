"""Regression cases for FTB's SNBT dialect. Run with python -m unittest discover -s tests."""
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "progression"))
from snbt import loads


class SNBTTest(unittest.TestCase):
    def test_ftb_multiline_snbt(self):
        value = loads('''{
          # comment
          id: "0030180231300112"
          x: -0.5d
          config: { count: 16b, flag: true }
          items: ["minecraft:flint" "a\\"b"]
          longs: [L; 1L, -2L]
          /* comment */ value: 1.6e2f
        }''')
        self.assertEqual(value["id"], "0030180231300112")
        self.assertEqual(value["x"], -.5)
        self.assertEqual(value["config"], {"count": 16, "flag": True})
        self.assertEqual(value["items"], ["minecraft:flint", 'a"b'])
        self.assertEqual(value["longs"], [1, -2])
        self.assertEqual(value["value"], 160.0)

    def test_errors_have_context(self):
        for text in ['{ x: 1 x: 2 }', '{ broken: "unterminated', '[] {}']:
            with self.assertRaisesRegex(ValueError, "line 1"):
                loads(text)
