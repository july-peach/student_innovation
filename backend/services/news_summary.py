"""
新闻AI总结服务

功能：
1. 接收新闻内容
2. 调用大模型生成结构化总结（时间、地点、人物、事件）
3. 处理长文本（截断 + 提示词优化）
"""

import os
import dashscope
from dashscope import Generation

# 最大处理文本长度（字符数）
MAX_TEXT_LENGTH = 8000

# 总结提示词模板
SUMMARY_PROMPT_TEMPLATE = """请对以下校园新闻进行结构化总结，提取关键信息：

新闻内容：
{text}

请按以下格式总结：
📅 **时间**：新闻发生的时间（如：2024年3月15日）
📍 **地点**：事件发生的地点（如：主楼报告厅、线上等）
👥 **人物**：涉及的主要人物或单位（如：教务处、某学院、某教授等）
📝 **事件**：简要描述发生了什么事（50-100字）

注意：
- 如果某项信息在新闻中未明确提及，标注"未提及"
- 保持简洁，不要添加原文没有的信息
- 用中文回答
"""


def ensure_api_key():
    """检查并设置DashScope API密钥"""
    api_key = os.getenv("DASHSCOPE_API_KEY")
    if not api_key:
        raise RuntimeError("环境变量 DASHSCOPE_API_KEY 未设置")
    dashscope.api_key = api_key


def truncate_text(text: str, max_length: int = MAX_TEXT_LENGTH) -> str:
    """
    截断文本，保留开头和结尾的重要信息
    
    策略：
    - 如果文本较短，直接返回
    - 如果文本较长，保留开头和结尾，中间用省略号
    """
    if len(text) <= max_length:
        return text
    
    # 保留开头60%和结尾40%
    head_length = int(max_length * 0.6)
    tail_length = max_length - head_length - 50  # 留出省略号空间
    
    head = text[:head_length]
    tail = text[-tail_length:]
    
    return f"{head}\n\n...（中间内容省略）...\n\n{tail}"


def generate_news_summary(news_content: str) -> str:
    """
    生成新闻AI总结
    
    参数：
        news_content: 新闻正文内容
        
    返回：
        结构化总结文本（Markdown格式）
        
    异常：
        RuntimeError: API调用失败时抛出
    """
    ensure_api_key()
    
    # 处理长文本
    processed_text = truncate_text(news_content)
    
    # 构建提示词
    prompt = SUMMARY_PROMPT_TEMPLATE.format(text=processed_text)
    
    try:
        # 调用大模型
        response = Generation.call(
            model="qwen-turbo",  # 使用轻量级模型，速度快成本低
            prompt=prompt,
            parameters={
                "top_p": 0.8,
                "temperature": 0.3,
                "max_new_tokens": 512  # 总结不需要太长
            },
            stream=False
        )
        
        if response.status_code == 200:
            summary = response.output.text.strip()
            return summary
        else:
            raise RuntimeError(f"API调用失败: {response.message}")
            
    except Exception as e:
        raise RuntimeError(f"生成总结失败: {str(e)}")


# 测试代码
if __name__ == "__main__":
    # 测试短文本
    short_news = """
    3月15日下午，教务处发布通知，宣布本学期期中考试将于4月10日至4月15日进行。
    考试地点分布在主楼、教一楼和教二楼。请各学院通知学生做好准备。
    """
    
    try:
        summary = generate_news_summary(short_news)
        print("短文本总结：")
        print(summary)
        print("\n" + "="*50 + "\n")
    except Exception as e:
        print(f"短文本测试失败: {e}")
    
    # 测试长文本（模拟）
    long_news = "这是一条测试新闻。" * 2000
    
    try:
        summary = generate_news_summary(long_news)
        print("长文本总结：")
        print(summary)
    except Exception as e:
        print(f"长文本测试失败: {e}")
