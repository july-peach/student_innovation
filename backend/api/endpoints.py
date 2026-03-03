"""
API端点定义
"""

from fastapi import HTTPException
from starlette.responses import StreamingResponse
from pydantic import BaseModel

# 导入数据库管理
from db.database import DatabaseManager

# 导入向量搜索功能
from news_rag.search_faiss import semantic_search as search_similar_chunks

# 导入大模型集成
import sys
import os

# 添加backend目录到Python路径
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from llm_integration import generate_answer_with_references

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
    处理用户问题，返回回答和参考文档（流式）
    """
    try:
        # 1. 搜索相关文档（使用项目根目录下的索引文件）
        print(f"[ASK] 收到问题: {request.question}")
        references = search_similar_chunks(
            request.question,
            request.top_k,
            index_path=FAISS_INDEX_PATH,
        )
        print(f"[ASK] 检索到 {len(references)} 条参考文档")

        # 2. 获取流式生成器
        print(f"[ASK] 调用大模型生成回答...")
        stream_generator = generate_answer_with_references(request.question, references)
        
        # 3. 生成器函数，先返回参考文档，再返回回答
        def combined_stream():
            # 首先返回参考文档（JSON格式）
            import json
            yield json.dumps({"type": "references", "data": references}) + "\n"
            # 然后返回回答内容
            for chunk in stream_generator():
                yield json.dumps({"type": "answer", "data": chunk}) + "\n"

        # 4. 返回流式响应
        return StreamingResponse(combined_stream(), media_type="application/json")
    except FileNotFoundError as e:
        print(f"[ASK] 错误（索引文件不存在）: {e}")
        raise HTTPException(
            status_code=500,
            detail="向量索引未就绪，请先运行 news_rag 的 etl_chunks 和 build_faiss 生成 news_chunks.faiss",
        )
    except Exception as e:
        print(f"[ASK] 错误: {e}")
        raise HTTPException(status_code=500, detail=str(e))
