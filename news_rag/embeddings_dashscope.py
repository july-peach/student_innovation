"""
千问文本嵌入封装（embeddings_dashscope.py）

【本模块做什么】
- 调用阿里云 DashScope 的 text-embedding-v4 模型，把一段或多段文本转成向量；
- 对外只暴露 embed_texts(texts)，返回 NumPy 矩阵 shape=(N, D)，供 build_faiss 和 search_faiss 使用。

【环境变量】
- DASHSCOPE_API_KEY：必填，DashScope API 密钥（不要写死在代码里）。

【依赖】
- pip install dashscope numpy
"""

import os
import time
from http import HTTPStatus
from typing import Iterable, List

import numpy as np
import dashscope
from dashscope.embeddings import TextEmbedding  # type: ignore[import-untyped]


_EMBED_MODEL_NAME = "text-embedding-v4"


def _ensure_api_key() -> None:
    """
    检查并设置 DashScope API Key。
    从环境变量 DASHSCOPE_API_KEY 读取，若未设置则抛错，避免在代码里写死密钥。
    """
    api_key = os.getenv("DASHSCOPE_API_KEY")
    if not api_key:
        raise RuntimeError("环境变量 DASHSCOPE_API_KEY 未设置，无法调用 DashScope 嵌入接口。")
    dashscope.api_key = api_key


def _embed_batch(batch: List[str]) -> List[List[float]]:
    """
    内部函数：调用 DashScope 接口对「一批」文本做嵌入，一次 API 请求。

    参数：
        batch: 若干条文本的列表。

    返回：
        与 batch 等长的列表，每项为该条文本的 embedding（一维 float 列表）。

    异常：
        RuntimeError: 接口返回非 200 或结构异常。
    """
    _ensure_api_key()
    rsp = TextEmbedding.call(
        model=_EMBED_MODEL_NAME,
        input=batch,
    )
    if rsp.status_code != HTTPStatus.OK:
        raise RuntimeError(f"DashScope Embedding 调用失败：code={rsp.code}, message={rsp.message}")

    embeddings: List[List[float]] = []
    for item in rsp.output["embeddings"]:
        embeddings.append(item["embedding"])
    return embeddings


def embed_texts(
    texts: Iterable[str],
    batch_size: int = 10,
    max_retries: int = 3,
    retry_delay: float = 1.0,
) -> np.ndarray:
    """
    把多段文本转成嵌入向量，返回一个二维矩阵，供 Faiss 建索引或检索时用。

    参数：
        texts: 任意可迭代的字符串（如列表、生成器）；None 会当作空字符串；
        batch_size: 每批调用 API 的条数，过大可能触发限流，一般 16～32 即可；
        max_retries: 某批失败时的最大重试次数；
        retry_delay: 每次重试前等待秒数。

    返回：
        np.ndarray，dtype=float32，shape=(N, D)：
        - N = 文本条数；
        - D = 模型输出维度（text-embedding-v4 固定，由 API 决定）。
        若 texts 为空，返回 shape=(0, 0)。

    异常：
        RuntimeError: 重试 max_retries 次后仍失败。
    """
    text_list: List[str] = [t if t is not None else "" for t in texts]
    if not text_list:
        return np.zeros((0, 0), dtype="float32")

    all_vectors: List[List[float]] = []

    for start in range(0, len(text_list), batch_size):
        batch = text_list[start:start + batch_size]

        for attempt in range(max_retries):
            try:
                vecs = _embed_batch(batch)
                all_vectors.extend(vecs)
                break
            except Exception as exc:  # noqa: BLE001
                if attempt == max_retries - 1:
                    raise RuntimeError(f"调用 DashScope 嵌入接口失败（已重试 {max_retries} 次）：{exc}") from exc
                time.sleep(retry_delay)

    arr = np.asarray(all_vectors, dtype="float32")
    return arr
