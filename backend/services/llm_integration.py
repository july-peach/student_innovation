"""
大模型集成模块

实现功能：
1. 调用qwen-max大模型
2. 构建包含参考文档的提示词
3. 生成回答
"""

import os
from typing import Any, Dict, List
import dashscope
from dashscope import Generation

_MAX_CONTEXT_CHARS = 6200
_MAX_REF_SNIPPET_CHARS = 1400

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
def _clip_text(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    head_len = int(max_chars * 0.72)
    tail_len = max_chars - head_len
    return text[:head_len] + "\n...(中间内容已省略)...\n" + text[-tail_len:]


def _build_reference_block(references: List[Dict[str, Any]]) -> str:
    if not references:
        return "（当前未检索到相关校园新闻文档，请礼貌说明并建议用户换一种问法或关键词。）\n"

    remaining = _MAX_CONTEXT_CHARS
    blocks: List[str] = []
    for i, ref in enumerate(references, 1):
        content = (ref.get("chunk_text") or "").strip()
        if not content:
            continue
        title = (ref.get("title") or "未知标题").strip()
        publish_time = str(ref.get("publish_time") or "未知时间").strip()
        unit = str(ref.get("unit") or "未知单位").strip()
        source = (ref.get("source_table") or "未知来源").strip()
        url = (ref.get("source_url") or "").strip()
        score = ref.get("score")
        score_text = f"{float(score):.4f}" if isinstance(score, (int, float)) else "N/A"

        snippet = _clip_text(content, _MAX_REF_SNIPPET_CHARS).strip()
        snippet = snippet[:remaining]
        if not snippet:
            break

        header = (
            f"[{i}] 标题：{title}\n"
            f"来源：{source} | 时间：{publish_time} | 单位：{unit} | 相似度：{score_text}\n"
        )
        if url:
            header += f"链接：{url}\n"

        block = header + "内容：\n" + snippet + "\n"
        blocks.append(block)
        remaining -= len(snippet)
        if remaining <= 200:
            break

    if not blocks:
        return "（检索到了候选文档，但正文为空；请说明无法可靠回答并建议换问法。）\n"
    return "\n".join(blocks)


def build_prompt(question, references):
    """
    构建包含参考文档的提示词
    
    参数：
        question: 用户问题
        references: 参考文档列表（可为空）

    返回：
        完整的提示词
    """
    prompt = "你是校园新闻问答助手。请只根据“参考文档”作答，不要编造。\n\n"
    prompt += f"用户问题：{question}\n\n"
    prompt += "参考文档：\n"
    prompt += _build_reference_block(references) + "\n"

    prompt += "回答规则：\n"
    prompt += "1. 若参考文档足以回答，优先给出结论，再给依据，并在关键句后标注[1][2]等引用编号。\n"
    prompt += "2. 若参考文档不足或没有明确答案，必须明确说明“根据现有校园新闻无法确定”，并给出可改写的提问建议。\n"
    prompt += "3. 不得捏造时间、地点、部门、人数、政策条款等细节；不确定就直说不确定。\n"
    prompt += "4. 用简洁中文回答，分点表达，避免空话。"
    return prompt

# 生成回答（非流式）
def generate_answer_with_references(question, references):
    """
    调用大模型生成回答（非流式）
    
    参数：
        question: 用户问题
        references: 参考文档列表
    
    返回：
        完整的回答文本
    """
    ensure_api_key()
    
    # 构建提示词
    prompt = build_prompt(question, references)
    
    # 调用大模型（非流式）
    try:
        response = Generation.call(
            model="qwen-turbo",
            prompt=prompt,
            parameters={
                "top_p": 0.8,
                "temperature": 0.3,
                "max_new_tokens": 1024
            },
            stream=False  # 禁用流式输出
        )
        
        if response.status_code == 200:
            return response.output['text']
        else:
            raise RuntimeError(f"大模型调用失败: {response.message}")
    except Exception as e:
        raise RuntimeError(f"大模型调用异常：{str(e)}")