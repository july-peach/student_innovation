"""
新闻文本切片（chunking）工具（chunker.py）

【本模块做什么】
- 把一条新闻的「标题 + 单位 + 正文」拼成一段完整文本；
- 用滑动窗口按字符数切分成多块（每块约 CHUNK_MAX_CHARS，块之间重叠 CHUNK_OVERLAP_CHARS）；
- 返回的结构可直接用于写入 news_chunk 表（chunk_index、chunk_text、start_char、end_char）。

【谁会用】
- etl_chunks.py：对每条新闻调用 chunk_news_record，再把返回的 TextChunk 写入数据库。
"""

from dataclasses import dataclass
from typing import List, Tuple

from news_rag.config import CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS


@dataclass
class TextChunk:
    """
    表示「一个」文本切片，和 news_chunk 表的一行对应。

    属性说明：
    - chunk_index：在同一篇新闻内的块序号，从 0 开始；
    - chunk_text：这一块的原文内容；
    - start_char / end_char：该块在「拼接后的完整文本」中的字符区间 [start_char, end_char)。
    """

    chunk_index: int
    chunk_text: str
    start_char: int
    end_char: int


def build_full_text(title: str, unit: str, content: str) -> str:
    """
    把标题、单位、正文按固定格式拼成一段完整文本，便于后续整段切片。

    格式示例：
        标题：华北电力大学举办表彰大会
        单位：党委学工部
        正文：1月26日，学校举办……

    参数：
        title: 新闻标题，空则用 "无"
        unit:  发布单位，空则用 "无"
        content: 正文，空则用 ""

    返回：
        拼接后的整段字符串（带换行）。
    """
    title = title or "无"
    unit = unit or "无"
    content = content or ""
    return f"标题：{title}\n单位：{unit}\n正文：{content}"


def split_text_to_chunks(
    text: str,
    max_chars: int = CHUNK_MAX_CHARS,
    overlap_chars: int = CHUNK_OVERLAP_CHARS,
) -> List[TextChunk]:
    """
    对一段长文本按「字符数」做滑动窗口切片。

    规则：
    - 每块长度不超过 max_chars 个字符；
    - 相邻两块之间有 overlap_chars 个字符重叠，避免句子在边界被截断；
    - 若整段长度 ≤ max_chars，只返回一块。

    参数：
        text: 要切分的完整文本（通常由 build_full_text 得到）；
        max_chars: 单块最大字符数；
        overlap_chars: 块与块之间的重叠字符数。

    返回：
        TextChunk 列表，按顺序对应第 0 块、第 1 块……每块带 chunk_index、chunk_text、start_char、end_char。
    """
    if not text:
        return []

    n = len(text)
    chunks: List[TextChunk] = []

    # 短文只保留一块，不切分
    if n <= max_chars:
        chunks.append(TextChunk(chunk_index=0, chunk_text=text, start_char=0, end_char=n))
        return chunks

    index = 0
    start = 0

    while start < n:
        end = min(start + max_chars, n)
        chunk_text = text[start:end]
        chunks.append(TextChunk(chunk_index=index, chunk_text=chunk_text, start_char=start, end_char=end))

        if end == n:
            break
        # 下一块起点：从当前块结尾往前退 overlap 个字符，实现重叠
        start = max(0, end - overlap_chars)
        index += 1

    return chunks


def chunk_news_record(
    title: str,
    unit: str,
    content: str,
    max_chars: int = CHUNK_MAX_CHARS,
    overlap_chars: int = CHUNK_OVERLAP_CHARS,
) -> Tuple[str, List[TextChunk]]:
    """
    对「一条」新闻（标题 + 单位 + 正文）做完整切片流程。

    步骤：先 build_full_text 拼成一段，再 split_text_to_chunks 切块。

    参数：
        title, unit, content: 新闻的标题、发布单位、正文；
        max_chars, overlap_chars: 同 split_text_to_chunks。

    返回：
        (full_text, chunks)：
        - full_text：拼接后的完整文本（当前调用方未使用，仅保留便于调试或后续扩展）；
        - chunks：该新闻对应的所有 TextChunk，可直接用于写入 news_chunk 表。
    """
    full_text = build_full_text(title, unit, content)
    chunks = split_text_to_chunks(full_text, max_chars=max_chars, overlap_chars=overlap_chars)
    return full_text, chunks

