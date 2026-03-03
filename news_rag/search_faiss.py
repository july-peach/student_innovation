"""
基于 Faiss + MySQL 的新闻语义检索（search_faiss.py）

【本模块做什么】
- 用户输入一句问话（query），先转成向量，再在 Faiss 里找最相似的若干条 news_chunk；
- 根据检索到的 chunk_id 回表查 news_chunk，得到 source_table、news_id、chunk_text；
- 再根据 source_table 和 news_id 去对应新闻表（如 news_hdyw）取标题、时间、链接等，拼成一条条「检索结果」返回。
- 供前端检索页或 RAG 问答拼上下文时调用。

【流程简述】
  用户 query → embed_query → Faiss.search → chunk_id 列表
  → fetch_chunk_and_news_meta（news_chunk + 新闻表）→ 带 title/url/score 的结果列表
"""

from typing import Any, Dict, List, Tuple

import faiss  # type: ignore[import-untyped]
import numpy as np

from db.database import DatabaseManager

from .embeddings_dashscope import embed_texts


def load_index(index_path: str = "news_chunks.faiss") -> faiss.Index:
    """
    从磁盘加载已构建好的 Faiss 索引文件。

    参数：
        index_path: 索引文件路径，默认 news_chunks.faiss（由 build_faiss 生成）。

    返回：
        Faiss 索引对象，支持 index.search(向量, k) 返回最近 k 个 ID 和分数。
    """
    index = faiss.read_index(index_path)
    return index


def embed_query(query: str) -> np.ndarray:
    """
    把用户的一句查询转成嵌入向量，并做 L2 归一化，与建索引时的向量一致（内积=余弦相似度）。

    参数：
        query: 用户输入的问句或关键词，如「学校最近有什么表彰大会」。

    返回：
        shape=(1, D) 的 float32 矩阵，可直接传给 index.search(q_vec, k)。
    """
    vec = embed_texts([query])
    if vec.size == 0:
        raise ValueError("查询嵌入结果为空。")
    faiss.normalize_L2(vec)
    return vec


def fetch_chunk_and_news_meta(
    connection,
    chunk_ids: List[int],
) -> List[Dict[str, Any]]:
    """
    根据一批 chunk_id 回表查出：切片文本、来源表、新闻 id，以及对应新闻的标题、时间、单位、链接。

    两步查询：
    1. 从 news_chunk 按 chunk_id 查出 source_table、news_id、chunk_text；
    2. 对每条记录，根据 source_table 和 news_id 去该新闻表查 title、publish_time、unit、source_url。

    参数：
        connection: MySQL 连接；
        chunk_ids: 需要回表的 chunk 主键列表（一般来自 Faiss 检索结果）。

    返回：
        与 chunk_ids 顺序一致的列表，每项为一个 dict，包含：
        chunk_id, source_table, news_id, chunk_text；
        若新闻表查到了则还有 title, publish_time, unit, source_url；
        若某条新闻表查询失败则会有 "error" 键。
    """
    if not chunk_ids:
        return []

    results: List[Dict[str, Any]] = []

    # 第一步：从 news_chunk 批量取出 (source_table, news_id, chunk_text)
    placeholders = ", ".join(["%s"] * len(chunk_ids))
    chunk_map: Dict[int, Tuple[str, int, str]] = {}

    with connection.cursor() as cursor:
        sql = f"""
        SELECT chunk_id, source_table, news_id, chunk_text
        FROM news_chunk
        WHERE chunk_id IN ({placeholders})
        """
        cursor.execute(sql, tuple(chunk_ids))
        for row in cursor.fetchall():
            cid = int(row[0])
            chunk_map[cid] = (row[1], int(row[2]), row[3])

    # 第二步：按来源表 + news_id 查新闻元信息（假设各新闻表均有 title, publish_time, unit, source_url）
    with connection.cursor() as cursor:
        for cid in chunk_ids:
            if cid not in chunk_map:
                continue
            source_table, news_id, chunk_text = chunk_map[cid]

            meta: Dict[str, Any] = {
                "chunk_id": cid,
                "source_table": source_table,
                "news_id": news_id,
                "chunk_text": chunk_text,
            }

            try:
                sql_news = f"""
                SELECT title, publish_time, unit, source_url
                FROM {source_table}
                WHERE id = %s
                """
                cursor.execute(sql_news, (news_id,))
                row = cursor.fetchone()
                if row:
                    meta.update(
                        {
                            "title": row[0],
                            "publish_time": row[1],
                            "unit": row[2],
                            "source_url": row[3],
                        }
                    )
            except Exception as exc:  # noqa: BLE001
                meta["error"] = str(exc)

            results.append(meta)

    return results


def semantic_search(
    query: str,
    top_k: int = 5,
    index_path: str = "news_chunks.faiss",
) -> List[Dict[str, Any]]:
    """
    对用户输入的问句做语义检索，返回最相关的 top_k 条新闻片段及元信息。

    参数：
        query: 用户问句或关键词；
        top_k: 返回条数，默认 5；
        index_path: Faiss 索引文件路径。

    返回：
        列表，每项为一条检索结果，包含：
        - chunk_id, source_table, news_id, chunk_text：切片及来源；
        - title, publish_time, unit, source_url：新闻展示用；
        - score：与 query 的相似度（内积，归一化后即余弦，越大越相似）。
    顺序按相似度从高到低。
    """
    index = load_index(index_path)
    q_vec = embed_query(query)

    distances, indices = index.search(q_vec, top_k)
    scores = distances[0]
    id_list = [int(i) for i in indices[0] if i != -1]

    if not id_list:
        return []

    db = DatabaseManager()
    conn = db.get_connection()

    try:
        metas = fetch_chunk_and_news_meta(conn, id_list)
    finally:
        db.close_connection()

    # 把 Faiss 返回的相似度分数写回每条结果，便于排序或过滤
    score_map = {cid: float(score) for cid, score in zip(id_list, scores)}
    for item in metas:
        cid = item.get("chunk_id")
        if cid in score_map:
            item["score"] = score_map[cid]

    return metas


if __name__ == "__main__":
    # 命令行小测试：输入一句话，打印 top 5 条相关新闻
    q = input("请输入查询内容：")
    results = semantic_search(q, top_k=5)
    for idx, r in enumerate(results, start=1):
        print(f"\n[{idx}] 标题：{r.get('title')}")
        print(f"    来源表：{r.get('source_table')} / 新闻ID：{r.get('news_id')}")
        print(f"    时间：{r.get('publish_time')} | 单位：{r.get('unit')}")
        print(f"    相似度：{r.get('score'):.4f}")
        print(f"    链接：{r.get('source_url')}")
        print(f"    片段：{r.get('chunk_text')[:120]}...")

