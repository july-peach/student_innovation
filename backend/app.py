"""
后端API服务

实现功能：
1. 接收用户问题
2. 调用向量搜索获取相关文档
3. 调用qwen-max大模型生成回答
4. 返回回答和参考文档
"""

import os
import sys

# 将项目根目录加入模块搜索路径，以便能 import news_rag（无论从 backend/ 还是根目录运行）
_project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
from dotenv import load_dotenv

# 加载环境变量（从项目根目录查找 .env）
load_dotenv(os.path.join(_project_root, ".env"))

# 导入API端点
import sys
import os

# 添加项目根目录到Python路径
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# 导入API端点
from backend.api.endpoints import (
    health_check,
    get_latest_news,
    ask_question,
    text_to_speech,
    text_to_speech_stream,
    get_viseme_sequence,
    search_news,
    get_news_detail,
    summarize_news,
)
from backend.api.endpoints import (
    QuestionRequest,
    AnswerResponse,
    TTSRequest,
    SearchRequest,
    SearchResponse,
    NewsDetailRequest,
    NewsDetailResponse,
    SummaryRequest,
    SummaryResponse,
)

# Faiss 索引文件：始终使用项目根目录下的路径，避免从 backend/ 运行时找不到
FAISS_INDEX_PATH = os.path.join(_project_root, "news_chunks.faiss")

# 创建FastAPI应用
app = FastAPI(
    title="校园新闻问答系统",
    description="基于大语言模型的校园新闻智能问答系统",
    version="1.0.0"
)

# 允许前端跨域请求（前端可能从 file:// 或不同端口访问）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 注册API端点
app.get("/health")(health_check)
app.get("/latest-news")(get_latest_news)
app.post("/ask", response_model=AnswerResponse)(ask_question)
app.post("/tts")(text_to_speech)
app.post("/tts-stream")(text_to_speech_stream)
app.post("/viseme")(get_viseme_sequence)
app.post("/search", response_model=SearchResponse)(search_news)
app.post("/news-detail", response_model=NewsDetailResponse)(get_news_detail)
app.post("/summarize", response_model=SummaryResponse)(summarize_news)

if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        host="0.0.0.0",
        port=8002,
        reload=True
    )
    print("后端服务已启动，监听端口 8002")
