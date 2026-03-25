"""
API端点定义
"""

import os
import sys

from fastapi import HTTPException
from starlette.responses import Response, StreamingResponse
from pydantic import BaseModel

# 导入数据库管理
from db.database import DatabaseManager

# 导入向量搜索功能
from backend.services.search_faiss import (
    dedupe_references_for_frontend,
    search_and_rerank as search_similar_chunks,
)

# 导入大模型集成
from backend.services.llm_integration import generate_answer_with_references
from backend.services.tts_integration import generate_tts, generate_tts_stream_raw
from backend.services.viseme import text_to_viseme_sequence
from backend.services.news_summary import generate_news_summary

# Faiss 索引文件路径
# 将项目根目录加入模块搜索路径
_project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

# Faiss 索引文件路径
FAISS_INDEX_PATH = os.path.join(_project_root, "news_chunks.faiss")


# 定义请求模型
class QuestionRequest(BaseModel):
    question: str
    top_k: int = 5

# 定义响应模型
class AnswerResponse(BaseModel):
    answer: str
    references: list

# 定义TTS请求模型
class TTSRequest(BaseModel):
    text: str


# 检索请求/响应
class SearchRequest(BaseModel):
    q: str
    mode: str = "coarse"  # coarse | fine
    start_date: str | None = None  # YYYY-MM-DD
    end_date: str | None = None  # YYYY-MM-DD
    source: str = "all"  # all | hdyw | xysx
    unit: str | None = None
    sort: str = "time_desc"  # time_desc | title_first
    page: int = 1
    page_size: int = 10


class SearchItem(BaseModel):
    source_table: str
    id: int
    title: str
    publish_time: str | None
    unit: str | None
    source_url: str | None
    snippet: str
    title_hit: bool


class SearchResponse(BaseModel):
    total: int
    page: int
    page_size: int
    items: list[SearchItem]

class NewsDetailRequest(BaseModel):
    source_table: str  # news_hdyw | news_xysx
    id: int


class NewsDetailResponse(BaseModel):
    source_table: str
    id: int
    title: str
    publish_time: str | None
    unit: str | None
    author: str | None
    source_url: str | None
    content: str


# 健康检查端点
def health_check():
    return {"status": "healthy"}


# 获取最近新闻端点
def get_latest_news(limit: int = 5):
    """
    获取最近的新闻
    """
    try:
        db = DatabaseManager()
        connection = db.get_connection()
        
        with connection.cursor() as cursor:
            # 从所有新闻表中查询最新的新闻
            # 只查询存在的表
            sql = """
            SELECT id, title, publish_time, unit, source_url 
            FROM (
                SELECT id, title, publish_time, unit, source_url FROM news_hdyw
                UNION ALL
                SELECT id, title, publish_time, unit, source_url FROM news_xysx
            ) AS all_news
            WHERE publish_time IS NOT NULL
            ORDER BY publish_time DESC
            LIMIT %s
            """
            cursor.execute(sql, (limit,))
            news = cursor.fetchall()
        
        # 格式化返回数据
        result = []
        for item in news:
            # 处理publish_time字段，可能是字符串或日期对象
            publish_time = item[2]
            if publish_time:
                if isinstance(publish_time, str):
                    # 如果是字符串，直接使用
                    pass
                else:
                    # 如果是日期对象，格式化为字符串
                    publish_time = publish_time.strftime("%Y-%m-%d")
            
            # 确保所有字符串都是UTF-8编码
            title = item[1] if isinstance(item[1], str) else str(item[1])
            unit = item[3] if isinstance(item[3], str) else str(item[3])
            source_url = item[4] if isinstance(item[4], str) else str(item[4])
            
            result.append({
                "id": item[0],
                "title": title,
                "publish_time": publish_time,
                "unit": unit,
                "source_url": source_url
            })
        
        return {"news": result}
    except Exception as e:
        print(f"[LATEST NEWS] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if 'db' in locals():
            db.close_connection()


# 问答端点
def ask_question(request: QuestionRequest):
    """
    处理用户问题，返回回答和参考文档（非流式）
    """
    try:
        # 1. 搜索相关文档（使用项目根目录下的索引文件）
        print(f"[ASK] 收到问题: {request.question}")
        references = search_similar_chunks(
            request.question,
            request.top_k,
            index_path=FAISS_INDEX_PATH,
        )
        # 前端展示用参考列表（去重）；传给模型的 references 仍为完整列表
        references_for_ui = dedupe_references_for_frontend(references)
        print(
            f"[ASK] 检索到 {len(references)} 条参考块（喂模型）；"
            f"前端展示去重后 {len(references_for_ui)} 条"
        )

        # 2. 调用大模型生成回答（非流式）
        print(f"[ASK] 调用大模型生成回答...")
        answer = generate_answer_with_references(request.question, references)
        print(f"[ASK] 回答生成完成，长度: {len(answer)}")
        
        # 3. 返回完整的JSON响应
        return {
            "answer": answer,
            "references": references_for_ui
        }
    except FileNotFoundError as e:
        print(f"[ASK] 错误（索引文件不存在）: {e}")
        raise HTTPException(
            status_code=500,
            detail="向量索引未就绪，请先运行 news_rag 的 etl_chunks 和 build_faiss 生成 news_chunks.faiss",
        )
    except Exception as e:
        print(f"[ASK] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# TTS文本转语音端点（整段 WAV，兼容旧前端）
def text_to_speech(request: TTSRequest):
    """
    将文本转换为语音，返回完整 WAV（整包 Response，避免 chunked 流传输被浏览器判为不完整）。
    """
    try:
        print(f"[TTS] 收到文本: {request.text[:50]}...")
        gen = generate_tts(request.text)()
        try:
            wav_data = next(gen)
        finally:
            gen.close()
        return Response(content=wav_data, media_type="audio/wav")
    except StopIteration:
        raise HTTPException(status_code=500, detail="TTS 未返回音频数据")
    except Exception as e:
        print(f"[TTS] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# 口型序列：根据文本返回 viseme 列表，供数字人唇形同步
def get_viseme_sequence(request: TTSRequest):
    """返回 [ { viseme, duration }, ... ]，duration 单位 ms。"""
    try:
        seq = text_to_viseme_sequence(request.text)
        return {"sequence": seq}
    except Exception as e:
        print(f"[VISEME] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# TTS 流式推流：边生成边返回 PCM，前端可边收边播
def text_to_speech_stream(request: TTSRequest):
    """
    流式返回音频：先 8 字节头 (sample_rate, channels, bits)，再裸 PCM 24000Hz mono 16bit
    """
    try:
        print(f"[TTS-stream] 收到文本: {request.text[:50]}...")
        gen = generate_tts_stream_raw(request.text)
        return StreamingResponse(
            gen,
            media_type="application/octet-stream",
            headers={"X-Audio-Format": "pcm_24000_mono_16"},
        )
    except Exception as e:
        print(f"[TTS-stream] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))


def search_news(request: SearchRequest):
    """
    基于 MySQL 的关键词检索（粗筛/细筛）：
    - coarse：仅 title LIKE
    - fine：title LIKE 或 content LIKE，且 title 命中优先展示
    支持时间范围、来源、单位筛选；分页返回。
    """
    q = (request.q or "").strip()
    if not q:
        raise HTTPException(status_code=400, detail="q 不能为空")

    # 空格分词：支持多关键词检索/高亮
    tokens = [t for t in q.replace("\u3000", " ").split(" ") if t.strip()]
    # 去重并限制数量（避免 SQL 过长）
    seen = set()
    tokens = [t for t in tokens if not (t in seen or seen.add(t))]
    tokens = tokens[:6] if tokens else [q]

    mode = (request.mode or "coarse").strip().lower()
    if mode not in {"coarse", "fine"}:
        mode = "coarse"

    source = (request.source or "all").strip().lower()
    if source not in {"all", "hdyw", "xysx"}:
        source = "all"

    sort = (request.sort or "time_desc").strip().lower()
    if sort not in {"time_desc", "title_first"}:
        sort = "time_desc"

    page = max(1, int(request.page or 1))
    page_size = int(request.page_size or 10)
    page_size = min(50, max(1, page_size))
    offset = (page - 1) * page_size

    # 使用 tokens 做 OR 匹配
    like_tokens = [f"%{t}%" for t in tokens]
    unit_like = f"%{request.unit.strip()}%" if request.unit and request.unit.strip() else None

    def table_select(table_name: str, label: str) -> str:
        # publish_time 在历史数据里可能出现“无”，统一按可解析日期过滤/排序（解析失败当 NULL）
        # snippet：优先从 content 中截取命中位置附近；否则取开头
        title_hit_expr = "CASE WHEN (" + " OR ".join(["title LIKE %s"] * len(like_tokens)) + ") THEN 1 ELSE 0 END"
        where_parts = []
        params: list = []

        if mode == "coarse":
            where_parts.append("(" + " OR ".join(["title LIKE %s"] * len(like_tokens)) + ")")
            params.extend(like_tokens)
        else:
            where_parts.append(
                "("
                + " OR ".join(["title LIKE %s"] * len(like_tokens))
                + " OR "
                + " OR ".join(["content LIKE %s"] * len(like_tokens))
                + ")"
            )
            params.extend(like_tokens + like_tokens)

        # 时间过滤：仅在 start/end 提供时启用；对 publish_time='无' 的行自动不命中（STR_TO_DATE -> NULL）
        if request.start_date:
            where_parts.append("STR_TO_DATE(publish_time, '%%Y-%%m-%%d') >= STR_TO_DATE(%s, '%%Y-%%m-%%d')")
            params.append(request.start_date)
        if request.end_date:
            where_parts.append("STR_TO_DATE(publish_time, '%%Y-%%m-%%d') <= STR_TO_DATE(%s, '%%Y-%%m-%%d')")
            params.append(request.end_date)

        if unit_like:
            where_parts.append("unit LIKE %s")
            params.append(unit_like)

        where_sql = " AND ".join(where_parts) if where_parts else "1=1"

        # snippet 构造：找 content 中首次命中位置（LOCATE），截取附近；否则前 140 字
        # LOCATE 第一个参数是子串（不带 %）。这里用“第一个 token”作为定位基准。
        snippet_sql = """
            CASE
              WHEN LOCATE(%s, content) > 0 THEN
                SUBSTRING(content, GREATEST(LOCATE(%s, content) - 20, 1), 140)
              ELSE
                SUBSTRING(content, 1, 140)
            END
        """.strip()

        select_sql = f"""
            SELECT
              '{label}' AS source_table,
              id,
              title,
              publish_time,
              unit,
              source_url,
              {snippet_sql} AS snippet,
              {title_hit_expr} AS title_hit,
              STR_TO_DATE(publish_time, '%%Y-%%m-%%d') AS publish_dt
            FROM {table_name}
            WHERE {where_sql}
        """.strip()

        # snippet 参数 token（不带 %）在最前
        anchor = tokens[0] if tokens else q
        # select_params: [anchor, anchor] + where_params + title_hit_params
        select_params = [anchor, anchor] + params + like_tokens
        return select_sql, select_params

    selects: list[tuple[str, list]] = []
    if source in {"all", "hdyw"}:
        selects.append(table_select("news_hdyw", "news_hdyw"))
    if source in {"all", "xysx"}:
        selects.append(table_select("news_xysx", "news_xysx"))

    union_sql = " UNION ALL ".join([s[0] for s in selects])
    union_params: list = []
    for _, p in selects:
        union_params.extend(p)

    order_sql = ""
    if sort == "title_first":
        order_sql = "ORDER BY title_hit DESC, publish_dt DESC"
    else:
        order_sql = "ORDER BY publish_dt DESC, title_hit DESC"

    data_sql = f"""
        SELECT source_table, id, title, publish_time, unit, source_url, snippet, title_hit
        FROM ({union_sql}) AS all_news
        {order_sql}
        LIMIT %s OFFSET %s
    """.strip()

    count_sql = f"SELECT COUNT(1) FROM ({union_sql}) AS all_news"

    try:
        db = DatabaseManager()
        connection = db.get_connection()
        with connection.cursor() as cursor:
            cursor.execute(count_sql, tuple(union_params))
            total = cursor.fetchone()[0]

            cursor.execute(data_sql, tuple(union_params + [page_size, offset]))
            rows = cursor.fetchall()

        items: list[SearchItem] = []
        for r in rows:
            items.append(
                SearchItem(
                    source_table=str(r[0]),
                    id=int(r[1]),
                    title=str(r[2] or ""),
                    publish_time=(str(r[3]) if r[3] is not None else None),
                    unit=(str(r[4]) if r[4] is not None else None),
                    source_url=(str(r[5]) if r[5] is not None else None),
                    snippet=str(r[6] or ""),
                    title_hit=bool(r[7]),
                )
            )

        return SearchResponse(total=total, page=page, page_size=page_size, items=items)
    except Exception as e:
        print(f"[SEARCH] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if "db" in locals():
            db.close_connection()


def get_news_detail(request: NewsDetailRequest):
    """按 source_table + id 获取新闻详情（站内详情页使用）。"""
    source = (request.source_table or "").strip()
    if source not in {"news_hdyw", "news_xysx"}:
        raise HTTPException(status_code=400, detail="不支持的 source_table")
    news_id = int(request.id)
    if news_id <= 0:
        raise HTTPException(status_code=400, detail="id 不合法")

    sql = f"""
        SELECT id, title, publish_time, unit, author, source_url, content
        FROM {source}
        WHERE id = %s
        LIMIT 1
    """.strip()

    try:
        db = DatabaseManager()
        connection = db.get_connection()
        with connection.cursor() as cursor:
            cursor.execute(sql, (news_id,))
            row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="未找到该新闻")
        return NewsDetailResponse(
            source_table=source,
            id=int(row[0]),
            title=str(row[1] or ""),
            publish_time=(str(row[2]) if row[2] is not None else None),
            unit=(str(row[3]) if row[3] is not None else None),
            author=(str(row[4]) if row[4] is not None else None),
            source_url=(str(row[5]) if row[5] is not None else None),
            content=str(row[6] or ""),
        )
    except HTTPException:
        raise
    except Exception as e:
        print(f"[NEWS-DETAIL] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if "db" in locals():
            db.close_connection()


# AI总结请求/响应
class SummaryRequest(BaseModel):
    source_table: str
    id: int


class SummaryResponse(BaseModel):
    summary: str


# AI总结端点
def summarize_news(request: SummaryRequest):
    """
    对指定新闻生成AI总结
    
    提取：时间、地点、人物、事件
    """
    print(f"[SUMMARIZE] 收到请求: source_table={request.source_table}, id={request.id}")
    
    try:
        db = DatabaseManager()
        connection = db.get_connection()
        print(f"[SUMMARIZE] 数据库连接成功")
        
        # 查询新闻内容
        with connection.cursor() as cursor:
            sql = f"""
            SELECT title, content, publish_time
            FROM {request.source_table}
            WHERE id = %s
            """
            print(f"[SUMMARIZE] 执行SQL: {sql}, 参数: {request.id}")
            cursor.execute(sql, (request.id,))
            row = cursor.fetchone()
            
            if not row:
                print(f"[SUMMARIZE] 新闻未找到: {request.source_table}/{request.id}")
                raise HTTPException(status_code=404, detail="新闻未找到")
            
            title = str(row[0] or "")
            content = str(row[1] or "")
            publish_time = str(row[2] or "")
            
            print(f"[SUMMARIZE] 查询成功: title={title[:50]}..., content_length={len(content)}, publish_time={publish_time}")
            
            # 组合标题和内容
            full_text = f"标题：{title}\n发布时间：{publish_time}\n\n正文：\n{content}"
            print(f"[SUMMARIZE] 组合后文本长度: {len(full_text)}")
        
        # 调用AI生成总结
        print(f"[SUMMARIZE] 开始调用AI生成总结...")
        summary = generate_news_summary(full_text)
        print(f"[SUMMARIZE] AI总结生成成功, 长度: {len(summary)}")
        
        return SummaryResponse(summary=summary)
        
    except HTTPException as e:
        print(f"[SUMMARIZE] HTTP异常: {e.detail}")
        raise
    except Exception as e:
        print(f"[SUMMARIZE] 错误: {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"生成总结失败: {str(e)}")
    finally:
        if "db" in locals():
            db.close_connection()
            print(f"[SUMMARIZE] 数据库连接已关闭")
