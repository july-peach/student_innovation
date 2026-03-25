"""
根据中文文本生成口型(viseme)序列，用于数字人唇形同步。
拼音韵母 -> 常见 VRM 口型：aa, oh, ou, ee, ih
"""

import re

try:
    from pypinyin import lazy_pinyin, Style
except ImportError:
    lazy_pinyin = None

# 韵母 -> viseme（VRM 常用口型名）
FINAL_TO_VISEME = {
    "a": "aa", "ai": "aa", "an": "aa", "ang": "aa", "ao": "aa",
    "o": "oh", "ong": "oh", "ou": "ou",
    "e": "ee", "ei": "ee", "en": "ee", "eng": "ee", "er": "ee",
    "i": "ih", "in": "ih", "ing": "ih", "ia": "aa", "iao": "aa", "ian": "aa", "iang": "aa", "ie": "ee", "iu": "ou",
    "u": "ou", "un": "ou", "ua": "aa", "uo": "oh", "uai": "aa", "uan": "aa", "uang": "aa", "ui": "ee",
    "v": "ou", "ve": "ee", "vn": "ou", "van": "aa",  # ü
}

# 默认每个音节持续时间(ms)，可微调
DURATION_MS = 120


def _pinyin_final(py: str) -> str:
    """从拼音取韵母部分，用于查表。"""
    if not py:
        return "a"
    py = py.lower().strip()
    # 去掉声母：保留第一个元音及之后
    for i, c in enumerate(py):
        if c in "aeiouv":
            return py[i:] if py[i:] else "a"
    return py


def _pinyin_to_viseme(py: str) -> str:
    final = _pinyin_final(py)
    return FINAL_TO_VISEME.get(final, "aa")


def text_to_viseme_sequence(text: str, duration_ms: int = DURATION_MS) -> list:
    """
    将中文文本转为口型序列，每项为 { "viseme": "aa", "duration": 120 }。
    非中文（英文、数字、标点）合并为一段中性口型或跳过。
    """
    if not text or not text.strip():
        return []
    text = text.strip()
    if not lazy_pinyin:
        # 无 pypinyin 时按字符均分，全部用 aa
        n = max(1, len([c for c in text if not c.isspace()]))
        return [{"viseme": "aa", "duration": duration_ms}] * n

    syllables = lazy_pinyin(text, style=Style.NORMAL, neutral_tone_with_five=True)
    out = []
    for py in syllables:
        if not py or not re.search(r"[a-z]", py, re.I):
            continue
        v = _pinyin_to_viseme(py)
        out.append({"viseme": v, "duration": duration_ms})
    if not out:
        out = [{"viseme": "aa", "duration": duration_ms}]
    return out
