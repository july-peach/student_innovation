"""
Faiss 向量索引构建脚本（build_faiss.py）

【本模块做什么】
- 从 news_chunk 表读出所有 chunk_id 和 chunk_text；
- 调用 DashScope text-embedding-v4 为每段 chunk_text 生成向量；
- 用 Faiss 的 IndexFlatIP + IndexIDMap 建索引（向量 L2 归一化后内积等价于余弦相似度）；
- 把索引保存到本地文件（默认 news_chunks.faiss），供 search_faiss 加载检索。

【运行顺序】
- 必须先跑完 etl_chunks，保证 news_chunk 里已有数据；
- 设置好 DASHSCOPE_API_KEY 后执行：python -m news_rag.build_faiss
"""

from typing import List, Tuple

import faiss  # type: ignore[import-untyped]
import numpy as np

from db.database import DatabaseManager
from backend.services.embeddings_dashscope import embed_texts


def load_all_chunks(connection) -> Tuple[List[int], List[str]]:
    """
    从 news_chunk 表一次性读取所有切片的 id 和文本（用于全量建索引）。

    参数：
        connection: 已打开的 MySQL 连接。

    返回：
        (chunk_ids, texts)：
        - chunk_ids: 与表主键 chunk_id 一一对应的列表，顺序与 texts 一致；
        - texts: 对应的 chunk_text 列表，空内容会转成 ""。
    """
    chunk_ids: List[int] = []
    texts: List[str] = []

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT chunk_id, chunk_text FROM news_chunk ORDER BY chunk_id"
        )
        rows = cursor.fetchall()

    for row in rows:
        chunk_ids.append(int(row[0]))
        texts.append(row[1] or "")

    return chunk_ids, texts


def build_faiss_index(
    chunk_ids: List[int],
    embeddings: np.ndarray,
    output_path: str = "news_chunks.faiss",
) -> None:
    """
    用当前批的 chunk_id 和嵌入矩阵构建 Faiss 索引并写入文件。

    索引类型：IndexFlatIP（内积）+ IndexIDMap；
    - 会先对 embeddings 做 L2 归一化，这样内积等于余弦相似度；
    - 索引里存的 ID 就是 chunk_id，检索时返回的也是 chunk_id，便于回表查 news_chunk。

    参数：
        chunk_ids: 与 embeddings 行一一对应的 chunk 主键列表；
        embeddings: shape=(N, D) 的 float32 矩阵，本函数内会原地归一化；
        output_path: 索引文件保存路径（如 news_chunks.faiss）。

    异常：
        ValueError: embeddings 为空或 len(chunk_ids) != embeddings.shape[0]。
    """
    if embeddings.size == 0:
        raise ValueError("嵌入矩阵为空，无法构建 Faiss 索引。")

    if len(chunk_ids) != embeddings.shape[0]:
        raise ValueError("chunk_ids 数量与嵌入向量数量不一致。")

    dim = embeddings.shape[1]

    # 归一化后，内积 = 余弦相似度，Faiss 用 IndexFlatIP 做最近邻
    faiss.normalize_L2(embeddings)

    base_index = faiss.IndexFlatIP(dim)
    index = faiss.IndexIDMap(base_index)

    ids_array = np.asarray(chunk_ids, dtype="int64")
    index.add_with_ids(embeddings, ids_array)

    faiss.write_index(index, output_path)
    print(f"Faiss 索引已保存到：{output_path}，共向量数：{index.ntotal}")


def main() -> None:
    """
    主入口：全量构建 Faiss 索引。

    步骤：
    1. 连库，从 news_chunk 读取全部 chunk_id、chunk_text；
    2. 调用 embed_texts 得到嵌入矩阵；
    3. build_faiss_index 写入 news_chunks.faiss。
    依赖 DASHSCOPE_API_KEY 环境变量。
    """
    db = DatabaseManager()
    conn = db.get_connection()

    try:
        print("从 news_chunk 读取全部切片...")
        chunk_ids, texts = load_all_chunks(conn)
        print(f"共读取切片数：{len(chunk_ids)}")

        print("调用 DashScope 生成嵌入向量（可能需要一点时间）...")
        embeddings = embed_texts(texts)
        print(f"嵌入向量形状：{embeddings.shape}")

        print("开始构建 Faiss 索引...")
        build_faiss_index(chunk_ids, embeddings, output_path="news_chunks.faiss")
    finally:
        db.close_connection()


if __name__ == "__main__":
    main()

