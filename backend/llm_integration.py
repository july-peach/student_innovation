"""
大模型集成模块

实现功能：
1. 调用qwen-max大模型
2. 构建包含参考文档的提示词
3. 生成回答
"""

import os
import dashscope
from dashscope import Generation

# 确保API密钥已设置
def ensure_api_key():
    """
    检查并设置DashScope API密钥
    """
    api_key = os.getenv("DASHSCOPE_API_KEY")
    if not api_key:
        raise RuntimeError("环境变量 DASHSCOPE_API_KEY 未设置，无法调用大模型。")
    dashscope.api_key = api_key

# 构建提示词
def build_prompt(question, references):
    """
    构建包含参考文档的提示词
    
    参数：
        question: 用户问题
        references: 参考文档列表（可为空）

    返回：
        完整的提示词
    """
    prompt = "你是一个校园新闻问答助手，需要根据提供的参考文档回答用户问题。\n\n"
    prompt += f"用户问题：{question}\n\n"
    prompt += "参考文档：\n"

    if not references:
        prompt += "（当前未检索到相关校园新闻文档，请礼貌说明并建议用户换一种问法或关键词。）\n\n"
    else:
        for i, ref in enumerate(references, 1):
            content = (ref.get("chunk_text") or "").strip()
            source = ref.get("source_table") or "未知来源"
            # 避免过长，截断到约 400 字
            snippet = content[:400] + ("..." if len(content) > 400 else "")
            prompt += f"[{i}] 来源：{source}\n内容：{snippet}\n\n"

    prompt += "要求：\n"
    prompt += "1. 有参考文档时，严格基于文档内容回答，并可用[1]、[2]标注来源\n"
    prompt += "2. 无参考文档时，说明暂无相关新闻，建议换个问法\n"
    prompt += "3. 回答简洁、口语化，适合校园同学阅读"
    return prompt

# 生成回答（流式）
def generate_answer_with_references(question, references):
    """
    调用大模型生成回答（流式）
    
    参数：
        question: 用户问题
        references: 参考文档列表
    
    返回：
        生成器函数，用于流式返回结果
    """
    ensure_api_key()
    
    # 构建提示词
    prompt = build_prompt(question, references)
    
    # 调用大模型（流式）
    try:
        response = Generation.call(
            model="qwen-max",
            prompt=prompt,
            parameters={
                "top_p": 0.8,
                "temperature": 0.3,
                "max_new_tokens": 1024
            },
            stream=True  # 启用流式输出
        )
        
        # 生成器函数，用于流式返回结果
        def stream_answer():
            previous_text = ''
            for chunk in response:
                if chunk.status_code == 200:
                    if 'text' in chunk.output:
                        current_text = chunk.output['text']
                        # 只返回增量的文本
                        delta = current_text[len(previous_text):]
                        if delta:
                            yield delta
                        previous_text = current_text
        
        return stream_answer
    except Exception as e:
        raise RuntimeError(f"大模型调用异常：{str(e)}")