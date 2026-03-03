import requests
import json

# 测试后端的/ask端点
url = "http://localhost:8002/ask"
headers = {"Content-Type": "application/json"}
data = {"question": "毕天姝", "top_k": 5}

print("测试后端/ask端点...")
print(f"请求URL: {url}")
print(f"请求数据: {data}")

try:
    response = requests.post(url, headers=headers, data=json.dumps(data))
    print(f"响应状态码: {response.status_code}")
    print(f"响应内容: {response.text}")
    
    if response.status_code == 200:
        # 解析JSON响应
        result = response.json()
        print("\n解析后的响应:")
        print(f"回答: {result.get('answer', '无回答')}")
        print(f"参考文档数量: {len(result.get('references', []))}")
        for i, ref in enumerate(result.get('references', []), 1):
            print(f"\n参考文档 {i}:")
            print(f"  标题: {ref.get('title', '无标题')}")
            print(f"  来源: {ref.get('unit', '未知')} - {ref.get('publish_time', '未知时间')}")
            print(f"  内容: {ref.get('chunk_text', '无内容')[:100]}...")
except Exception as e:
    print(f"测试失败: {str(e)}")
