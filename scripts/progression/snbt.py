"""Parse SNBT and the optional separators and comments used by FTB Quests."""
import re

NUMBER = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[bBsSlLfFdD]?\Z")
BARE = re.compile(r"[^\s,{}\[\]:=]+")


class Parser:
    def __init__(self, source):
        self.source = source.removeprefix("\ufeff")
        self.at = 0

    def fail(self, reason):
        line = self.source.count("\n", 0, self.at) + 1
        raise ValueError(f"{reason}, line {line}")

    def skip(self):
        while self.at < len(self.source):
            if self.source[self.at].isspace():
                self.at += 1
            elif self.source.startswith(("#", "//"), self.at):
                end = self.source.find("\n", self.at)
                self.at = len(self.source) if end < 0 else end + 1
            elif self.source.startswith("/*", self.at):
                end = self.source.find("*/", self.at + 2)
                if end < 0:
                    self.fail("Unclosed comment")
                self.at = end + 2
            else:
                break

    def peek(self):
        self.skip()
        return self.source[self.at:self.at + 1]

    def read(self, token):
        if self.peek() != token:
            self.fail(f"Expected {token!r}")
        self.at += 1

    def quoted(self, quote):
        self.at += 1
        chars = []
        while self.at < len(self.source):
            char = self.source[self.at]
            self.at += 1
            if char == quote:
                return "".join(chars)
            if char == "\\":
                escaped = self.source[self.at:self.at + 1]
                self.at += 1
                if escaped == "u":
                    digits = self.source[self.at:self.at + 4]
                    if not re.fullmatch(r"[a-fA-F0-9]{4}", digits):
                        self.fail("Invalid Unicode escape")
                    char = chr(int(digits, 16))
                    self.at += 4
                else:
                    char = {"n":"\n", "r":"\r", "t":"\t", "b":"\b", "f":"\f",
                            '"':'"', "'":"'", "\\":"\\"}.get(escaped, "\\" + escaped)
            chars.append(char)
        self.fail("Unclosed string")

    def atom(self):
        token = self.peek()
        if token in ('"', "'"):
            return self.quoted(token), True
        match = BARE.match(self.source, self.at)
        if not match:
            self.fail("Expected value")
        self.at = match.end()
        return match[0], False

    def compound(self):
        self.read("{")
        result = {}
        while self.peek() != "}":
            key, _ = self.atom()
            separator = self.peek()
            if separator not in (":", "="):
                self.fail("Expected key separator")
            self.at += 1
            if key in result:
                self.fail(f"Duplicate key {key!r}")
            result[key] = self.value()
            if self.peek() == ",":
                self.at += 1
        self.read("}")
        return result

    def array(self):
        self.read("[")
        self.skip()
        if match := re.match(r"[BILbil]\s*;", self.source[self.at:]):
            self.at += len(match[0])
        result = []
        while self.peek() != "]":
            result.append(self.value())
            if self.peek() == ",":
                self.at += 1
        self.read("]")
        return result

    def value(self):
        token = self.peek()
        if token == "{":
            return self.compound()
        if token == "[":
            return self.array()
        value, quoted = self.atom()
        if quoted:
            return value
        if value.lower() in ("true", "false"):
            return value.lower() == "true"
        if NUMBER.fullmatch(value):
            suffix = value[-1].lower()
            digits = value[:-1] if suffix in "bslfd" else value
            return float(digits) if suffix in "fd" or any(c in digits.lower() for c in ".e") else int(digits)
        return value


def loads(source):
    parser = Parser(source)
    result = parser.value()
    if parser.peek():
        parser.fail("Unexpected trailing content")
    return result
