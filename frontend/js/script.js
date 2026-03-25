// 后端 API 地址（与 backend/app.py 的 host:port 一致）
var API_BASE_URL = 'http://localhost:8002';        

// 全局语音播报状态
var voiceEnabled = false;
var audio = null;
var currentAudio = null;
// 流式播报：按句排队，预取下一句实现无缝衔接
var streamTtsQueue = [];
var streamTtsPlaying = false;
var streamLastQueuedLength = 0;
var prefetchedBlobUrl = null;
var prefetchedForText = null;
var prefetchedQueue = []; // 预取队列，存储多个预取的音频
const MAX_PREFETCH = 3; // 最多预取 3 句
const MIN_SENTENCE_LEN = 30; // 句子太短不入队，增加长度减少切换频率

// 页面加载完成后执行
$(document).ready(function() {
    // 更新当前时间
    updateCurrentTime();
    setInterval(updateCurrentTime, 1000);

    // 检测后端是否可用（便于排查“结果一直一样”或请求失败问题）
    checkBackendHealth();
    
    // 加载最近新闻
    loadLatestNews();
    
    // 发送按钮点击事件
    $('#send-button').on('click', function() {
        sendMessage();
    });
    
    // 回车键发送消息
    $('#question-input').on('keypress', function(e) {
        if (e.which === 13) {
            sendMessage();
        }
    });
    
    // 麦克风按钮点击事件
    $('#mic-button').on('click', function() {
        toggleVoiceInput();
    });
    
    // 语音播报开关点击事件
    $('#voice-toggle').on('click', function() {
        toggleVoiceOutput();
    });
    
    // 快速标签点击事件
    $('.quick-tag').on('click', function() {
        const query = $(this).data('query');
        $('#question-input').val(query);
        sendMessage();
    });
    
    // 欢迎标签点击事件
    $('.welcome-tag').on('click', function() {
        const query = $(this).data('query');
        $('#question-input').val(query);
        sendMessage();
    });
    
    // 悬浮球点击事件：显示/隐藏数字人容器
    $('#floating-ball').on('click', function(e) {
        e.stopPropagation();
        $('#digital-human-container').toggleClass('show');
        console.log('点击悬浮球：显示/隐藏数字人容器');
        
        // 如果容器显示，初始化数字人并调整大小
        if ($('#digital-human-container').hasClass('show')) {
            setTimeout(() => {
                // 初始化数字人
                if (window.initDigitalHuman) {
                    window.initDigitalHuman();
                    console.log('调用数字人初始化函数');
                }
                // 调整数字人渲染大小
                resizeDigitalHuman();
                if (window.playDigitalHumanWelcome) {
                    window.playDigitalHumanWelcome();
                } else {
                    console.warn('[数字人] window.playDigitalHumanWelcome 不存在，请确认已加载 js/digital-human.js（module）');
                }
                if (!window.initDigitalHuman) {
                    console.warn('[数字人] window.initDigitalHuman 不存在，数字人模块可能未执行');
                }
            }, 100);
        }
    });
    
    // 不再“点击外部自动关闭”。数字人仅通过面板内 ❌ 关闭。
    
    // 关闭数字人按钮点击事件
    $('.close-digital-human').on('click', function() {
        $('#digital-human-container').removeClass('show');
    });
    
    // 数字人容器拖拽：按住顶部把手可随意移动位置
    (function() {
        const container = document.getElementById('digital-human-container');
        const handle = document.getElementById('digital-human-drag-handle');
        if (!container || !handle) return;
        let isDragging = false;
        let startX = 0, startY = 0;
        let offsetX = 0, offsetY = 0;
        
        function applyOffset() {
            container.style.transform = 'translate(' + offsetX + 'px, ' + offsetY + 'px)';
        }
        
        function onPointerDown(e) {
            if (e.button !== 0 && e.type === 'mousedown') return;
            e.preventDefault();
            isDragging = true;
            startX = (e.touches ? e.touches[0] : e).clientX - offsetX;
            startY = (e.touches ? e.touches[0] : e).clientY - offsetY;
        }
        
        function onPointerMove(e) {
            if (!isDragging) return;
            e.preventDefault();
            const clientX = (e.touches ? e.touches[0] : e).clientX;
            const clientY = (e.touches ? e.touches[0] : e).clientY;
            offsetX = clientX - startX;
            offsetY = clientY - startY;
            applyOffset();
        }
        
        function onPointerUp() {
            isDragging = false;
        }
        
        handle.addEventListener('mousedown', onPointerDown);
        handle.addEventListener('touchstart', onPointerDown, { passive: false });
        document.addEventListener('mousemove', onPointerMove);
        document.addEventListener('touchmove', onPointerMove, { passive: false });
        document.addEventListener('mouseup', onPointerUp);
        document.addEventListener('touchend', onPointerUp);
    })();
});

// 检测后端健康状态
function checkBackendHealth() {
    console.log('[华电助手] 开始检测后端连接: ' + API_BASE_URL);
    
    $.ajax({
        url: API_BASE_URL + '/health',
        type: 'GET',
        success: function(response) {
            console.log('[华电助手] 后端连接成功: ' + API_BASE_URL, response);
        },
        error: function(xhr, status, error) {
            console.error('[华电助手] 后端连接失败: ' + API_BASE_URL, '状态:', status, '错误:', error);
        }
    });
}

// 加载最近新闻
function loadLatestNews() {
    console.log('[华电助手] 加载最近新闻');
    
    $.ajax({
        url: API_BASE_URL + '/latest-news',
        type: 'GET',
        success: function(response) {
            console.log('[华电助手] 最近新闻加载成功', response);
        },
        error: function(xhr, status, error) {
            console.error('[华电助手] 最近新闻加载失败:', error);
        }
    });
}

// 更新当前时间
function updateCurrentTime() {
    const now = new Date();
    const timeString = now.toLocaleString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
    $('#current-time').text(timeString);
}

// 发送消息（请求后端 /ask 接口，非流式）
function sendMessage() {
    const question = $('#question-input').val().trim();

    if (!question) {
        alert('请输入问题');
        return;
    }

    console.log('[华电助手] 发送请求到后端: ' + API_BASE_URL + '/ask');
    
    // 显示加载状态
    $('#loading').show();
    
    // 清空输入框
    $('#question-input').val('');
    
    // 添加用户问题到聊天记录
    addMessage('user', question);
    
    // 预先添加一个空的助手消息占位符
    addMessage('assistant', '');
    
    // 重置流式播报状态（先停当前音轨并释放预取 URL，避免泄漏与旧播报重叠）
    stopCurrentTtsOutputOnly();
    streamLastQueuedLength = 0;
    streamTtsQueue = [];
    prefetchedQueue.forEach(function(item) { try { URL.revokeObjectURL(item.url); } catch (e) {} });
    prefetchedQueue = [];
    streamTtsPlaying = false;

    // 使用fetch发送请求（非流式）
    fetch(API_BASE_URL + '/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: question, top_k: 5 })
    })
    .then(response => response.json())
    .then(data => {
        console.log('[华电助手] 请求成功完成');
        console.log('[华电助手] 响应数据:', data);
        
        // 更新助手回答
        if (data.answer) {
            updateAssistantMessage(data.answer);
            console.log('[华电助手] 回答长度:', data.answer.length);
        }
        
        // 添加参考资料
        if (data.references && data.references.length > 0) {
            console.log('[华电助手] 添加参考资料:', data.references);
            addReferences(normalizeReferences(data.references));
        }
        
        // 隐藏加载状态
        $('#loading').hide();
        
        // 添加语音播报按钮
        var lastMsg = $('.assistant-message').last();
        ensureBubbleVoiceButton(lastMsg);
        
        // 全局语音播报：生成完文本后，流式TTS生成并播报
        if (voiceEnabled && data.answer) {
            var segments = data.answer.match(/[^。！？!?\n]+[。！？!?\n]?/g) || [];
            streamTtsQueue = [];
            prefetchedQueue = [];
            streamTtsPlaying = false;
            for (var i = 0; i < segments.length; i++) {
                var seg = segments[i];
                var ok = seg.length >= MIN_SENTENCE_LEN || (seg.length >= 4 && /[。！？!?\n]/.test(seg.slice(-1)));
                if (!ok) continue;
                queueStreamTts(seg);
            }
            if (streamTtsQueue.length) playNextStreamTts();
        }
    })
    .catch(err => {
        console.error('[华电助手] 请求失败:', err);
        $('#loading').hide();
        addMessage('assistant', '抱歉，服务暂时不可用，请稍后再试。');
        ensureBubbleVoiceButton($('.assistant-message').last());
    });
}

// 添加消息到聊天记录
function addMessage(role, content) {
    const messageDiv = $('<div>').addClass('message ' + role + '-message');
    const messageContent = $('<div>').addClass('message-content');
    
    if (role === 'user') {
        messageContent.text(content);
    } else {
        // 助手消息：仅正文，小喇叭在流式结束后由 ensureBubbleVoiceButton 添加
        const textDiv = $('<div>').addClass('message-text').html(content.replace(/\n/g, '<br>'));
        messageContent.append(textDiv);
    }
    
    messageDiv.append(messageContent);
    $('#chat-messages').append(messageDiv);
    
    scrollToBottom();
}

// 更新助手消息（只更新正文）
function updateAssistantMessage(content) {
    const assistantMessages = $('.assistant-message');
    if (assistantMessages.length > 0) {
        const lastMessage = assistantMessages.last();
        const textDiv = lastMessage.find('.message-text');
        if (textDiv.length) {
            textDiv.html(content.replace(/\n/g, '<br>'));
        } else {
            lastMessage.find('.message-content').html(content.replace(/\n/g, '<br>'));
        }
    } else {
        addMessage('assistant', content);
    }
    scrollToBottom();
}

// 在回答文本结束后追加小喇叭（流式结束后调用）
function ensureBubbleVoiceButton(msgEl) {
    if (!msgEl || !msgEl.length) return;
    var content = msgEl.find('.message-content');
    if (content.find('.message-voice-btn').length) return;
    var voiceBtn = $('<button>').addClass('message-voice-btn').attr('title', '播报本条回答');
    voiceBtn.html('<i class="fa-solid fa-volume-off"></i>');
    voiceBtn.on('click', function(e) {
        e.stopPropagation();
        var raw = $(this).closest('.message-content').find('.message-text').text();
        if (!raw || !raw.trim()) return;
        var $btn = $(this);
        if ($btn.hasClass('message-voice-btn-playing')) {
            stopAllPlayback();
            setBubbleVoiceIdle($btn);
            return;
        }
        setBubbleVoiceIdleAll();
        setBubbleVoicePlaying($btn);
        // 流式播报：将文本按句入队
        var segments = raw.match(/[^。！？!?\n]+[。！？!?\n]?/g) || [];
        streamTtsQueue = [];
        prefetchedQueue = [];
        streamTtsPlaying = false;
        for (var i = 0; i < segments.length; i++) {
            var seg = segments[i];
            var ok = seg.length >= MIN_SENTENCE_LEN || (seg.length >= 4 && /[。！？!?\n]/.test(seg.slice(-1)));
            if (!ok) continue;
            queueStreamTts(seg);
        }
        if (streamTtsQueue.length) {
            playNextStreamTts(function() {
                setBubbleVoiceIdle($btn);
            });
        } else {
            setBubbleVoiceIdle($btn);
        }
    });
    content.append(voiceBtn);
}

function setBubbleVoicePlaying($btn) {
    if (!$btn || !$btn.length) return;
    $btn.addClass('message-voice-btn-playing').attr('title', '停止播报');
    $btn.find('i').removeClass('fa-volume-off').addClass('fa-volume-up');
}

function setBubbleVoiceIdle($btn) {
    if (!$btn || !$btn.length) return;
    $btn.removeClass('message-voice-btn-playing').attr('title', '播报本条回答');
    $btn.find('i').removeClass('fa-volume-up').addClass('fa-volume-off');
}

function setBubbleVoiceIdleAll() {
    $('.message-voice-btn-playing').each(function() {
        setBubbleVoiceIdle($(this));
    });
}

// 将后端返回的参考文档格式统一为前端使用的格式（title, date, content, url）
// 展示前去重：与后端 dedupe 一致，防止流式重复解析等边界情况重复渲染
function normalizeReferences(refs) {
    if (!refs || !refs.length) return [];
    var sorted = refs.slice().sort(function(a, b) {
        return (parseFloat(b.score) || 0) - (parseFloat(a.score) || 0);
    });
    var seen = new Set();
    var unique = [];
    sorted.forEach(function(ref) {
        var key;
        if (ref.source_table != null && ref.news_id != null) {
            key = 'n:' + ref.source_table + ':' + ref.news_id;
        } else {
            key = 'c:' + (ref.chunk_id != null ? ref.chunk_id : (ref.source_url || ref.url || ref.title || ''));
        }
        if (seen.has(key)) return;
        seen.add(key);
        unique.push(ref);
    });
    return unique.map(function(ref) {
        var date = ref.date || ref.publish_time;
        if (date && typeof date === 'object' && date.getFullYear) date = date.toISOString().slice(0, 10);
        if (date && typeof date === 'string' && date.length > 10) date = date.slice(0, 10);
        return {
            title: ref.title || '无标题',
            date: date || '',
            content: ref.content || ref.chunk_text || '',
            url: ref.url || ref.source_url || ''
        };
    });
}

// 添加参考资料
function addReferences(references) {
    const assistantMessages = $('.assistant-message');
    if (assistantMessages.length > 0) {
        const lastMessage = assistantMessages.last();
        // 避免重复追加同一轮对话的参考文档
        if (lastMessage.find('.references').length > 0) return;

        var html = '<div class="references"><h4 class="references-toggle">参考文档 <i class="fa-solid fa-chevron-down"></i></h4>';
        html += '<div class="references-content">';
        
        references.forEach(ref => {
            var title = (ref.title || '无标题').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            var rawContent = (ref.content || '');
            var content = rawContent.length > 40 ? rawContent.slice(0, 40) + '…' : rawContent;
            content = content.replace(/</g, '&lt;').replace(/>/g, '&gt;');
            var date = (ref.date || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            var url = (ref.url || '').replace(/"/g, '&quot;');
            html += '<div class="reference-item">';
            html += '<h5 class="reference-title"><i class="fa-solid fa-chevron-down"></i>' + title + '</h5>';
            html += '<div class="reference-details">';
            if (date) {
                html += '<p class="reference-date"><i class="fa-solid fa-calendar"></i>' + date + '</p>';
            }
            if (content) {
                html += '<p class="reference-content">' + content + '</p>';
            }
            if (url) {
                html += '<div class="reference-source"><a href="' + url + '" target="_blank">查看原文</a></div>';
            }
            html += '</div></div>';
        });
        
        html += '</div></div>';
        
        lastMessage.append(html);

        // 只绑定本轮插入的参考区块，避免每来一条回答就给全局 .references-toggle 重复绑 handler，
        // 否则旧区块一次点击会触发多次 toggle，互相抵消，表现为无法收起。
        lastMessage.find('.references-toggle').on('click', function() {
            $(this).next('.references-content').toggle();
            $(this).find('i').toggleClass('fa-chevron-down fa-chevron-up');
        });
        lastMessage.find('.reference-title').on('click', function() {
            $(this).next('.reference-details').toggle();
            $(this).find('i').toggleClass('fa-chevron-down fa-chevron-up');
        });
    }
}

// 滚动到底部
function scrollToBottom() {
    const chatMessages = $('#chat-messages');
    chatMessages.scrollTop(chatMessages[0].scrollHeight);
}

// 语音输入切换
function toggleVoiceInput() {
    console.log('[华电助手] 语音输入功能');
    // 这里可以添加语音识别功能
    alert('语音输入功能开发中');
}

// 语音播报开关（打开后从当前起流式播报）
function toggleVoiceOutput() {
    voiceEnabled = !voiceEnabled;
    var button = $('#voice-toggle');
    var icon = button.find('i');
    
    if (voiceEnabled) {
        button.addClass('voice-toggle-on').attr('title', '关闭语音播报');
        icon.removeClass('fa-volume-off').addClass('fa-volume-up');
        // 若正在流式输出，从当前已收到的内容开始播报
        if (window._streamCurrentAnswer && window._streamCurrentAnswer.length > 0) {
            var cur = window._streamCurrentAnswer;
            streamLastQueuedLength = 0;
            var segs = cur.match(/[^。！？!?\n]+[。！？!?\n]?/g) || [];
            for (var i = 0; i < segs.length; i++) {
                if (segs[i].length >= 6 || /[。！？!?\n]/.test(segs[i])) {
                    queueStreamTts(segs[i]);
                    streamLastQueuedLength += segs[i].length;
                }
            }
            streamLastQueuedLength = cur.length;
            if (streamTtsQueue.length) playNextStreamTts();
        }
        console.log('[华电助手] 语音播报已开启');
    } else {
        button.removeClass('voice-toggle-on').attr('title', '开启语音播报');
        icon.removeClass('fa-volume-up').addClass('fa-volume-off');
        stopAllPlayback();
        console.log('[华电助手] 语音播报已关闭');
    }
}

// 数字人口型：按音频时长缩放口型序列，使唇形节奏与播报更接近；不在这里招手（打开面板时欢迎已招手）
function triggerDigitalHumanSpeechStart(text, durationMs) {
    if (!text || !String(text).trim()) return Promise.resolve();
    var scaleMs = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 0;
    var preview = String(text).trim().slice(0, 36);
    console.log('[数字人] 请求口型 /viseme, 音频目标时长ms=' + scaleMs + ', 文本预览:', preview);
    return fetch(API_BASE_URL + '/viseme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: String(text).trim() })
    })
    .then(function(r) { return r.json(); })
    .then(function(data) {
        var n = (data.sequence && data.sequence.length) ? data.sequence.length : 0;
        if (n && window.startDigitalHumanVisemeSequence) {
            window.startDigitalHumanVisemeSequence(data.sequence, scaleMs);
        } else {
            console.warn('[数字人] /viseme 无 sequence 或未注册 startDigitalHumanVisemeSequence, 段数=' + n);
        }
    })
    .catch(function(err) {
        console.warn('[数字人] /viseme 请求失败:', err);
    });
}

function triggerDigitalHumanSpeechEnd() {
    console.log('[数字人] 播报句结束: 停口型 + 双臂下垂');
    if (window.stopDigitalHumanViseme) window.stopDigitalHumanViseme();
    if (window.snapDigitalHumanArmsDown) window.snapDigitalHumanArmsDown();
}

// 播报前去掉参考文献角标，避免 TTS 读出「方括号一」「方括号二」等
function sanitizeTextForTts(text) {
    if (text == null || typeof text !== 'string') return '';
    var s = text
        .replace(/\[\d+(?:\s*[,，、]\s*\d+)*\]/g, '')
        .replace(/【\d+(?:\s*[,，、]\s*\d+)*】/g, '')
        .replace(/［\d+(?:\s*[,，、]\s*\d+)*］/g, '');
    return s.replace(/\s{2,}/g, ' ').trim();
}

// 流式 TTS 入队（句子够长才入队，见 MIN_SENTENCE_LEN）；播放入口由调用方在入队结束后统一 playNextStreamTts
function queueStreamTts(segment) {
    if (!segment || !segment.trim()) return;
    var cleaned = sanitizeTextForTts(segment);
    if (!cleaned) return;
    streamTtsQueue.push(cleaned);
}

// 预取下几句的完整 WAV，播当前句时在后台拉取，实现无缝衔接
function prefetchNextStreamTts() {
    var count = 0;
    for (var i = 0; i < streamTtsQueue.length && count < MAX_PREFETCH; i++) {
        var segmentText = streamTtsQueue[i];
        if (!segmentText) continue;
        var alreadyPrefetched = prefetchedQueue.some(function(item) { return item.text === segmentText; });
        if (alreadyPrefetched) continue;
        (function (t) {
            fetch(API_BASE_URL + '/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: t })
            })
            .then(function(r) { return r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status)); })
            .then(function(blob) {
                prefetchedQueue.push({ text: t, blob: blob, url: URL.createObjectURL(blob) });
            })
            .catch(function(err) {
                console.warn('[华电助手] TTS 预取失败:', (t && t.slice) ? t.slice(0, 40) : t, err);
            });
        })(segmentText);
        count++;
    }
}

// 仅停止当前正在播的音频（HTML Audio 或 Web Audio 流式），不清空队列与预取缓存
function stopCurrentTtsOutputOnly() {
    if (window.currentAudio) {
        try { window.currentAudio.pause(); } catch (e) {}
        window.currentAudio = null;
    }
    if (window._streamTtsAbortController) {
        try { window._streamTtsAbortController.abort(); } catch (e) {}
        window._streamTtsAbortController = null;
    }
    if (window._streamTtsAudioContext) {
        window._streamTtsAudioContext.close().catch(function() {});
        window._streamTtsAudioContext = null;
    }
}

// 按顺序播放下一条：有预取则直接播 blob（无缝），否则用 /tts-stream 边收边播
function playNextStreamTts(onComplete) {
    if (streamTtsQueue.length === 0) {
        streamTtsPlaying = false;
        window.__digitalHumanSpeaking = false;
        prefetchedQueue.forEach(function(item) { try { URL.revokeObjectURL(item.url); } catch (e) {} });
        prefetchedQueue = [];
        if (onComplete) onComplete();
        return;
    }
    stopCurrentTtsOutputOnly();
    var text = streamTtsQueue[0];
    var prefetchedIndex = prefetchedQueue.findIndex(function(item) { return item.text === text; });
    if (prefetchedIndex >= 0) {
        var prefetched = prefetchedQueue.splice(prefetchedIndex, 1)[0];
        streamTtsQueue.shift();
        streamTtsPlaying = true;
        window.__digitalHumanSpeaking = true;
        var a = new Audio(prefetched.url);
        window.currentAudio = a;
        var visemePrimed = false;
        function primeVisemeAndPlay() {
            if (visemePrimed) return;
            visemePrimed = true;
            var durMs = (a.duration && isFinite(a.duration) && a.duration > 0) ? a.duration * 1000 : 0;
            console.log('[数字人] 预取 WAV 播放: durationSec=' + (a.duration || 0) + ' → 口型对齐 ms=' + durMs);
            triggerDigitalHumanSpeechStart(text, durMs).finally(function() {
                a.play().catch(function() { streamTtsPlaying = false; playNextStreamTts(onComplete); });
            });
        }
        a.addEventListener('loadedmetadata', primeVisemeAndPlay, { once: true });
        if (a.readyState >= 1) primeVisemeAndPlay();
        setTimeout(function() { primeVisemeAndPlay(); }, 600);
        a.onended = a.onerror = function() {
            try { URL.revokeObjectURL(prefetched.url); } catch (e) {}
            window.currentAudio = null;
            streamTtsPlaying = false;
            triggerDigitalHumanSpeechEnd();
            prefetchNextStreamTts();
            playNextStreamTts(onComplete);
        };
        prefetchNextStreamTts();
        return;
    }
    text = streamTtsQueue.shift();
    streamTtsPlaying = true;
    window.__digitalHumanSpeaking = true;
    var estStreamMs = Math.max(1300, Math.round(String(text).length * 92));
    console.log('[数字人] 流式 TTS 播放: 估算口型总时长 ms=' + estStreamMs + '（字数×92）');
    triggerDigitalHumanSpeechStart(text, estStreamMs);
    prefetchNextStreamTts();
    playStreamTtsSegment(text, function() {
        streamTtsPlaying = false;
        triggerDigitalHumanSpeechEnd();
        playNextStreamTts(onComplete);
    });
}

// 使用 /tts-stream 流式推流 + Web Audio 边收边播
function playStreamTtsSegment(text, onEnd) {
    if (!text || !String(text).trim()) {
        if (onEnd) onEnd();
        return;
    }
    var controller = new AbortController();
    window._streamTtsAbortController = controller;
    var ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
    window._streamTtsAudioContext = ctx;

    fetch(API_BASE_URL + '/tts-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: String(text).trim() }),
        signal: controller.signal
    })
    .then(function(response) {
        if (!response.ok) throw new Error('TTS stream 失败');
        return response.body.getReader();
    })
    .then(function(reader) {
        return readStreamPCMAndPlay(reader, ctx, onEnd);
    })
    .catch(function(err) {
        if (err.name === 'AbortError') return;
        console.error('[华电助手] 流式 TTS 失败:', err);
        if (onEnd) onEnd();
    });

    function readStreamPCMAndPlay(reader, context, done) {
        var buffer = [];
        var totalLen = 0;
        var headerDone = false;
        var sampleRate = 24000;
        var channels = 1;
        var nextStart = 0;

        var streamTtsFirstBlockDone = false;
        var STREAM_TTS_FIRST_BLOCK_SAMPLES = 4096;
        var STREAM_TTS_BLOCK_SAMPLES = 16384;

        function processChunk(chunk) {
            for (var i = 0; i < chunk.length; i++) buffer.push(chunk[i]);
            totalLen = buffer.length;
            if (!headerDone && totalLen >= 8) {
                var header = new Uint8Array(buffer.splice(0, 8));
                totalLen -= 8;
                var view = new DataView(header.buffer);
                sampleRate = view.getUint32(0, true);
                channels = view.getUint16(4, true);
                headerDone = true;
            }
            if (!headerDone) return;
            var bytesPerSample = 2;
            while (true) {
                var blockSamples = streamTtsFirstBlockDone ? STREAM_TTS_BLOCK_SAMPLES : STREAM_TTS_FIRST_BLOCK_SAMPLES;
                var blockBytes = blockSamples * bytesPerSample;
                if (totalLen < blockBytes) break;
                var block = new Int16Array(blockSamples);
                for (var j = 0; j < blockSamples; j++) {
                    var lo = buffer.shift();
                    var hi = buffer.shift();
                    var u = lo | (hi << 8);
                    block[j] = u < 32768 ? u : u - 65536;
                }
                totalLen = buffer.length;
                var float32 = new Float32Array(blockSamples);
                for (var k = 0; k < blockSamples; k++) float32[k] = block[k] / 32768;
                var ab = context.createBuffer(1, blockSamples, sampleRate);
                ab.getChannelData(0).set(float32);
                var src = context.createBufferSource();
                src.buffer = ab;
                src.connect(context.destination);
                src.onended = function() {};
                if (nextStart < context.currentTime) nextStart = context.currentTime;
                src.start(nextStart);
                nextStart += blockSamples / sampleRate;
                streamTtsFirstBlockDone = true;
            }
        }

        function flushRemaining() {
            totalLen = buffer.length;
            if (!headerDone || totalLen < 2) {
                if (done) done();
                return;
            }
            var n = (totalLen / 2) | 0;
            var block = new Int16Array(n);
            for (var i = 0; i < n; i++) {
                var u = buffer.shift() | (buffer.shift() << 8);
                block[i] = u < 32768 ? u : u - 65536;
            }
            totalLen = 0;
            var float32 = new Float32Array(n);
            for (var k = 0; k < n; k++) float32[k] = block[k] / 32768;
            var ab = context.createBuffer(1, n, sampleRate);
            ab.getChannelData(0).set(float32);
            var src = context.createBufferSource();
            src.buffer = ab;
            src.connect(context.destination);
            if (nextStart < context.currentTime) nextStart = context.currentTime;
            src.start(nextStart);
            src.onended = function() { if (done) done(); };
        }

        function readMore() {
            reader.read().then(function(r) {
                if (r.done) {
                    flushRemaining();
                    return;
                }
                processChunk(r.value);
                readMore();
            }).catch(function(e) {
                if (e.name !== 'AbortError' && done) done();
            });
        }
        context.resume().then(function() { readMore(); });
    }
}

// 语音播报（回答框小喇叭）：独立逻辑，一次性读整段文本（/tts 整段 WAV）
// 停止所有播报并清空队列：关开关、点小喇叭停止、打断整轮播报时用
function stopAllPlayback() {
    window.__digitalHumanSpeaking = false;
    stopCurrentTtsOutputOnly();
    streamTtsQueue = [];
    streamTtsPlaying = false;
    prefetchedQueue.forEach(function(item) { try { URL.revokeObjectURL(item.url); } catch (e) {} });
    prefetchedQueue = [];
    triggerDigitalHumanSpeechEnd();
    setBubbleVoiceIdleAll();
}

// 调整数字人渲染大小（只调统一入口，避免多处设尺寸导致一大一小）
function resizeDigitalHuman() {
    if (window.resizeDigitalHumanCanvas) window.resizeDigitalHumanCanvas();
}