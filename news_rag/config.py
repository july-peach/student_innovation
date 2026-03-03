"""
RAG 与向量构建相关的基础配置（config.py）

【本模块做什么】
- 定义「哪些新闻表」要参与 RAG 切片与向量化；
- 定义每张表对应的字段名（id、标题、单位、正文）；
- 定义文本切片的长度、重叠等参数。

【谁会用】
- etl_chunks.py：按 NEWS_SOURCES 从各表读数据并写入 news_chunk；
- chunker.py：按 CHUNK_MAX_CHARS / CHUNK_OVERLAP_CHARS 做切片。

【数据库连接】
- 不在此文件配置，仍使用 news_scrap.conn_db.MySQLConnector（host/port/user 等在其内部）。
"""

from dataclasses import dataclass
from typing import List


@dataclass
class NewsSource:
    """
    描述「一张」新闻源表以及要抽取的列名。

    含义：
    - source_table：MySQL 表名，如 news_hdyw、news_xysx；
    - id_column：该表主键列名，用于与 news_chunk.news_id 对应；
    - title_column：新闻标题所在列；
    - unit_column：发布单位所在列；
    - content_column：新闻正文所在列（长文本）。

    新增栏目时：在 NEWS_SOURCES 里追加一个 NewsSource 即可，无需改表结构。
    """

    source_table: str    # 表名，例如 news_hdyw
    id_column: str       # 主键列名，例如 id
    title_column: str    # 标题列名
    unit_column: str     # 发布单位列名
    content_column: str  # 正文字段列名


# 所有要参与 RAG 的新闻表；etl_chunks 会按顺序逐表处理
NEWS_SOURCES: List[NewsSource] = [
    NewsSource(
        source_table="news_hdyw",
        id_column="id",
        title_column="title",
        unit_column="unit",
        content_column="content",
    ),
    NewsSource(
        source_table="news_xysx",
        id_column="id",
        title_column="title",
        unit_column="unit",
        content_column="content",
    ),
]


# ---------- 文本切片参数（chunker.py 会读取）----------
# 单块目标长度（字符数），过长不利于语义聚焦，过短则上下文不足
CHUNK_MAX_CHARS: int = 400
# 相邻两块之间的重叠字符数，避免句子在块边界被截断导致语义断裂
CHUNK_OVERLAP_CHARS: int = 80

