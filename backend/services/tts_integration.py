"""
千问TTS集成模块

实现功能：
1. 调用qwen3-tts-instruct-flash-realtime模型
2. 将文本转换为语音
3. 流式返回音频数据
"""

import os
import base64
import threading
import struct
import queue as queue_module
import dashscope
from dashscope.audio.qwen_tts_realtime import *

# 流式 PCM 格式：8 字节头 (sample_rate=24000, channels=1, bits=16)，之后为裸 PCM
TTS_STREAM_SAMPLE_RATE = 24000
TTS_STREAM_CHANNELS = 1
TTS_STREAM_BITS = 16

# 确保API密钥已设置
def ensure_api_key():
    """
    检查并设置DashScope API密钥
    """
    api_key = os.getenv("DASHSCOPE_API_KEY")
    if not api_key:
        raise RuntimeError("环境变量 DASHSCOPE_API_KEY 未设置，无法调用TTS模型。")
    dashscope.api_key = api_key

# 生成WAV文件头
def generate_wav_header(sample_rate, num_channels, bits_per_sample, data_size):
    """
    生成WAV文件头
    
    参数：
        sample_rate: 采样率
        num_channels: 声道数
        bits_per_sample: 位深度
        data_size: 数据大小
    
    返回：
        WAV文件头字节
    """
    # RIFF头
    riff_header = b'RIFF'
    riff_size = 36 + data_size
    riff_type = b'WAVE'
    
    # fmt块
    fmt_header = b'fmt '
    fmt_size = 16
    fmt_format = 1  # PCM
    fmt_channels = num_channels
    fmt_sample_rate = sample_rate
    fmt_byte_rate = sample_rate * num_channels * bits_per_sample // 8
    fmt_block_align = num_channels * bits_per_sample // 8
    fmt_bits_per_sample = bits_per_sample
    
    # data块
    data_header = b'data'
    data_size = data_size
    
    # 打包所有数据
    return struct.pack(
        '<4sI4s4sIHHIIHH4sI',
        riff_header,
        riff_size,
        riff_type,
        fmt_header,
        fmt_size,
        fmt_format,
        fmt_channels,
        fmt_sample_rate,
        fmt_byte_rate,
        fmt_block_align,
        fmt_bits_per_sample,
        data_header,
        data_size
    )

# 自定义回调类
class TTSCallback(QwenTtsRealtimeCallback):
    def __init__(self):
        super().__init__()
        self.audio_data = []
        self.complete_event = threading.Event()
        self.error = None

    def on_open(self) -> None:
        print('TTS connection opened')

    def on_close(self, close_status_code, close_msg) -> None:
        print(f'TTS connection closed with code: {close_status_code}, msg: {close_msg}')

    def on_event(self, response: dict) -> None:
        try:
            response_type = response.get('type')
            
            if response_type == 'session.created':
                print(f'Start TTS session: {response.get("session", {}).get("id")}')
            
            elif response_type == 'response.audio.delta':
                audio_b64 = response.get('delta')
                if audio_b64:
                    audio_bytes = base64.b64decode(audio_b64)
                    self.audio_data.append(audio_bytes)
            
            elif response_type == 'response.done':
                print('TTS response done')
                self.complete_event.set()
            
            elif response_type == 'session.finished':
                print('TTS session finished')
                self.complete_event.set()
            
            elif response_type == 'error':
                self.error = response.get('message', 'Unknown error')
                print(f'TTS error: {self.error}')
                self.complete_event.set()
        
        except Exception as e:
            print(f'TTS callback error: {e}')
            self.error = str(e)
            self.complete_event.set()

    def wait_for_completion(self, timeout=30):
        return self.complete_event.wait(timeout)


# 流式回调：收到 delta 就放入队列，结束放 None
class TTSCallbackStream(QwenTtsRealtimeCallback):
    def __init__(self, chunk_queue):
        super().__init__()
        self.chunk_queue = chunk_queue
        self._done = False
        self.done_event = threading.Event()
        self.error = None

    def _put_done(self):
        if not self._done:
            self._done = True
            self.chunk_queue.put(None)
            self.done_event.set()

    def on_event(self, response: dict) -> None:
        try:
            t = response.get("type")
            if t == "response.audio.delta":
                delta_b64 = response.get("delta")
                if delta_b64:
                    self.chunk_queue.put(base64.b64decode(delta_b64))
            elif t in ("response.done", "session.finished"):
                self._put_done()
            elif t == "error":
                self.error = response.get("message", "Unknown error")
                print(f"[TTS stream] error: {self.error}")
                self._put_done()
        except Exception as e:
            print(f"[TTS stream] callback error: {e}")
            self._put_done()

    def on_open(self) -> None:
        pass

    def on_close(self, close_status_code, close_msg) -> None:
        self._put_done()


def _run_tts_in_thread(text: str, callback: TTSCallbackStream) -> None:
    qwen_tts = None
    try:
        qwen_tts = QwenTtsRealtime(
            model="qwen3-tts-instruct-flash-realtime",
            callback=callback,
            url="wss://dashscope.aliyuncs.com/api-ws/v1/realtime",
        )
        qwen_tts.connect()
        qwen_tts.update_session(
            voice="Cherry",
            response_format=AudioFormat.PCM_24000HZ_MONO_16BIT,
            mode="commit",
            speed=1.3,  # 语速：1.3倍速，加快播放
        )
        qwen_tts.append_text(text)
        qwen_tts.commit()
        callback.done_event.wait(timeout=30)
        if callback.error:
            print(f"[TTS stream] 会话结束，服务端错误: {callback.error}")
    except Exception as e:
        print(f"[TTS stream] thread error: {e}")
    finally:
        if qwen_tts:
            try:
                qwen_tts.finish()
            except Exception:
                pass
        callback._put_done()


def generate_tts_stream_raw(text: str):
    """
    流式生成语音：收到一块 PCM 就 yield 一块，供边收边播。
    先 yield 8 字节头 (sample_rate, channels, bits)，再 yield 裸 PCM。
    """
    ensure_api_key()
    chunk_queue = queue_module.Queue()
    callback = TTSCallbackStream(chunk_queue)
    thread = threading.Thread(target=_run_tts_in_thread, args=(text, callback))
    thread.daemon = True
    thread.start()

    header = struct.pack(
        "<IHH",
        TTS_STREAM_SAMPLE_RATE,
        TTS_STREAM_CHANNELS,
        TTS_STREAM_BITS,
    )
    yield header
    while True:
        chunk = chunk_queue.get()
        if chunk is None:
            break
        yield chunk


# 生成语音（整段 WAV，兼容原 /tts 行为）
def generate_tts(text):
    """
    调用千问TTS模型生成语音（流式）
    
    参数：
        text: 要转换的文本
    
    返回：
        生成器函数，用于流式返回音频数据
    """
    ensure_api_key()
    
    # 生成器函数，用于流式返回音频数据
    def stream_tts():
        callback = TTSCallback()
        qwen_tts_realtime = None
        
        try:
            print(f"[TTS] 开始生成语音，文本: {text[:50]}...")
            
            # 创建TTS实例
            qwen_tts_realtime = QwenTtsRealtime(
                model='qwen3-tts-instruct-flash-realtime',
                callback=callback,
                url='wss://dashscope.aliyuncs.com/api-ws/v1/realtime'
            )
            
            print("[TTS] 连接到TTS服务")
            # 连接
            qwen_tts_realtime.connect()
            
            print("[TTS] 更新会话参数")
            # 更新会话参数
            qwen_tts_realtime.update_session(
                voice='Cherry',
                response_format=AudioFormat.PCM_24000HZ_MONO_16BIT,
                mode='commit',
                speed=1.3  # 语速：1.3倍速，加快播放
            )
            
            print("[TTS] 发送文本")
            # 发送文本
            qwen_tts_realtime.append_text(text)
            qwen_tts_realtime.commit()
            
            print("[TTS] 等待音频数据")
            # 等待完成
            if not callback.wait_for_completion():
                raise TimeoutError("TTS operation timed out")
            
            # 检查是否有错误
            if callback.error:
                raise RuntimeError(f"TTS error: {callback.error}")
            
            # 合并音频数据
            pcm_data = b''.join(callback.audio_data)
            print(f"[TTS] 生成完成，PCM数据长度: {len(pcm_data)}")
            
            # 生成WAV头
            sample_rate = 24000
            num_channels = 1
            bits_per_sample = 16
            wav_header = generate_wav_header(sample_rate, num_channels, bits_per_sample, len(pcm_data))
            print(f"[TTS] WAV头长度: {len(wav_header)}")
            
            # 生成完整的WAV数据
            wav_data = wav_header + pcm_data
            print(f"[TTS] 完整WAV数据长度: {len(wav_data)}")
            
            # 流式返回WAV数据
            yield wav_data
                
        except Exception as e:
            print(f"TTS生成错误: {e}")
            import traceback
            traceback.print_exc()
            raise
        finally:
            print("[TTS] 清理资源")
            if qwen_tts_realtime:
                try:
                    qwen_tts_realtime.finish()
                    print("[TTS] 会话已结束")
                except Exception as e:
                    print(f"[TTS] 结束会话时出错: {e}")
                    pass
    
    return stream_tts
