// 后端 API 地址（与 backend/app.py 的 host:port 一致）
var API_BASE_URL = 'http://localhost:8002';        

// 全局语音播报状态
var voiceEnabled = false;
var speechSynthesisInstance = null;
var currentSpeechUtterance = null;

// 页面加载完成后执行
$(document).ready(function() {
    // 更新当前时间
    updateCurrentTime();
    setInterval(updateCurrentTime, 1000);

    // 检测后端是否可用（便于排查“结果一直一样”或请求失败）
    checkBackendHealth();
    
    // 加载最近新闻
    loadLatestNews();
    
    // 发送按钮点击事件
    $('#send-button').on('click', function() {
        sendMessage();
    });
    
    // 输入框回车键事件
    $('#question-input').on('keypress', function(e) {
        if (e.which === 13) {
            sendMessage();
        }
    });
    
    // 快速访问标签点击事件
    $('.quick-tag').on('click', function() {
        const query = $(this).data('query');
        $('#question-input').val(query);
        sendMessage();
    });
    
    // 语音播报按钮点击事件
    $('#voice-toggle').click(function() {
        toggleVoice();
    });

    // 首个对话提示里的示例问题点击事件
    $(document).on('click', '.welcome-tag', function() {
        const query = $(this).data('query');
        $('#question-input').val(query);
        sendMessage();
    });
    
    // 麦克风按钮点击事件
    $('#mic-button').on('click', function() {
        toggleVoiceRecognition();
    });
    
    // 公告点击事件
    $('.announcement-item').on('click', function() {
        const title = $(this).find('.announcement-title').text();
        $('#question-input').val(title);
        sendMessage();
    });
    
    // 分类点击事件
    $('.category-item').on('click', function() {
        const category = $(this).find('span:last-child').text();
        $('#question-input').val(`关于${category}的信息`);
        sendMessage();
    });
});

// 语音播报功能
function speakText(text) {
    if ('speechSynthesis' in window) {
        // 停止当前正在播放的语音
        window.speechSynthesis.cancel();
        
        // 创建语音实例
        const utterance = new SpeechSynthesisUtterance(text);
        
        // 设置语音属性
        utterance.lang = 'zh-CN'; // 中文
        utterance.rate = 1; // 语速
        utterance.pitch = 1; // 音调
        utterance.volume = 1; // 音量
        
        // 开始播放
        window.speechSynthesis.speak(utterance);
        
        console.log('[华电助手] 开始语音播报:', text);
    } else {
        console.error('[华电助手] 浏览器不支持语音合成');
    }
}

// 检测后端是否可连接（GET /health）
function checkBackendHealth() {
    console.log('[华电助手] 开始检测后端连接: ' + API_BASE_URL);
    $.ajax({
        url: API_BASE_URL + '/health',
        method: 'GET',
        timeout: 5000,
        success: function(response) {
            console.log('[华电助手] 后端连接成功: ' + API_BASE_URL, response);
        },
        error: function(xhr, status, error) {
            console.error('[华电助手] 后端连接失败: ' + API_BASE_URL, '状态:', status, '错误:', error);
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

// 发送消息（请求后端 /ask 接口，支持流式输出）
function sendMessage() {
    const question = $('#question-input').val().trim();

    if (!question) {
        return;
    }

    // 重置语音播报状态，准备新的回答
    resetSpeechState();

    addMessage(question, 'user');
    $('#question-input').val('');
    $('#loading').addClass('show');

    console.log('[华电助手] 发送请求到后端: ' + API_BASE_URL + '/ask');
    console.log('[华电助手] 请求数据:', { question: question, top_k: 5 });

    // 创建一个临时的机器人消息容器
    const botMessageId = 'bot-message-' + Date.now();
    const botMessageDiv = `
        <div class="message bot-message" id="${botMessageId}">
            <div class="message-content"></div>
            <div class="message-actions">
                <button class="play-voice-button" title="语音播报">
                    <i class="fa fa-volume-off"></i>
                </button>
                <div class="message-time">${new Date().toLocaleString('zh-CN', {hour: '2-digit', minute: '2-digit'})}</div>
            </div>
        </div>
    `;
    $('#chat-messages').append(botMessageDiv);
    $('#chat-messages').scrollTop($('#chat-messages')[0].scrollHeight);

    // 参考文档数据
    let references = [];

    // 使用XMLHttpRequest实现流式接收
    const xhr = new XMLHttpRequest();
    xhr.open('POST', API_BASE_URL + '/ask', true);
    xhr.setRequestHeader('Content-Type', 'application/json');

    // 存储接收到的数据
    let receivedData = '';
    let currentAnswer = '';

    xhr.onprogress = function() {
        if (xhr.responseText) {
            // 处理新增的数据
            const newData = xhr.responseText.substring(receivedData.length);
            receivedData = xhr.responseText;
            
            // 按行分割数据
            const lines = newData.split('\n');
            for (const line of lines) {
                if (line.trim()) {
                    try {
                        const data = JSON.parse(line);
                        if (data.type === 'references') {
                            // 处理参考文档
                            references = data.data;
                            console.log('[华电助手] 收到参考文档:', references);
                        } else if (data.type === 'answer') {
                            // 处理回答内容
                            currentAnswer += data.data;
                            $('#' + botMessageId + ' .message-content').text(currentAnswer);
                            $('#chat-messages').scrollTop($('#chat-messages')[0].scrollHeight);
                            
                            // 如果语音播报开启，实时播报内容
                            if (voiceEnabled) {
                                streamVoice(currentAnswer);
                            }
                        }
                    } catch (e) {
                        console.error('[华电助手] 解析流式数据失败:', e);
                    }
                }
            }
        }
    };

    xhr.onload = function() {
        $('#loading').removeClass('show');
        console.log('[华电助手] 流式响应结束');
        
        // 播报缓冲区中的剩余文本
        if (speechBuffer.length > 0 && voiceEnabled) {
            addToSpeechQueue(speechBuffer);
            speechBuffer = '';
        }
        
        // 为语音播报按钮绑定事件
        $('#' + botMessageId + ' .play-voice-button').on('click', function() {
            const button = $(this);
            const icon = button.find('i');
            const messageContent = button.closest('.message').find('.message-content').text();
            
            if (icon.hasClass('fa-volume-off')) {
                speakText(messageContent);
                icon.removeClass('fa-volume-off').addClass('fa-volume-up');
                button.attr('title', '停止播报');
            } else if (icon.hasClass('fa-volume-up')) {
                window.speechSynthesis.cancel();
                icon.removeClass('fa-volume-up').addClass('fa-volume-off');
                button.attr('title', '语音播报');
            }
        });

        // 添加参考文档
        if (references && references.length > 0) {
            console.log('[华电助手] 参考文档数量:', references.length);
            addReferences(references);
        }
    };

    xhr.onerror = function() {
        $('#loading').removeClass('show');
        console.error('[华电助手] 后端响应失败');
        $('#' + botMessageId + ' .message-content').text('请求失败，请稍后重试');
    };

    xhr.send(JSON.stringify({ question: question, top_k: 5 }));
}

// 添加消息到聊天区域
function addMessage(content, type) {
    // 首次发送消息时隐藏“首个对话”提示
    $('#chat-welcome').addClass('hidden');

    const now = new Date();
    const timeString = now.toLocaleString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit'
    });

    const messageClass = type === 'user' ? 'user-message' : 'bot-message';
    let messageDiv = '';
    
    if (type === 'bot') {
        messageDiv = `
            <div class="message ${messageClass}">
                <div class="message-content">${content}</div>
                <div class="message-actions">
                    <button class="play-voice-button" title="语音播报">
                        <i class="fa fa-volume-off"></i>
                    </button>
                    <div class="message-time">${timeString}</div>
                </div>
            </div>
        `;
    } else {
        messageDiv = `
            <div class="message ${messageClass}">
                <div class="message-content">${content}</div>
                <div class="message-time">${timeString}</div>
            </div>
        `;
    }

    $('#chat-messages').append(messageDiv);

    // 滚动到底部
    $('#chat-messages').scrollTop($('#chat-messages')[0].scrollHeight);
    
    // 为新添加的语音播报按钮绑定事件
    if (type === 'bot') {
        console.log('[华电助手] 为机器人消息添加语音播报按钮');
        console.log('[华电助手] 生成的消息HTML:', messageDiv);
        $('.play-voice-button:last').on('click', function() {
            const button = $(this);
            const icon = button.find('i');
            const messageContent = button.closest('.message').find('.message-content').text();
            
            if (icon.hasClass('fa-volume-off')) {
                // 开始播报
                console.log('[华电助手] 开始语音播报，内容:', messageContent);
                speakText(messageContent);
                icon.removeClass('fa-volume-off').addClass('fa-volume-up');
                button.attr('title', '停止播报');
            } else if (icon.hasClass('fa-volume-up')) {
                // 停止播报
                console.log('[华电助手] 停止语音播报');
                window.speechSynthesis.cancel();
                icon.removeClass('fa-volume-up').addClass('fa-volume-off');
                button.attr('title', '语音播报');
            }
        });
    }
}

// 添加参考文档（references 为后端返回的数组，每项含 title、source_url、publish_time、unit 等）
function addReferences(refs) {
    if (!refs || refs.length === 0) return;

    var html = '<div class="references"><h4 class="references-toggle">参考文档 <i class="fa fa-chevron-down"></i></h4>';
    html += '<div class="references-content">';
    for (var i = 0; i < refs.length; i++) {
        var r = refs[i];
        var title = r.title || r.chunk_text || '无标题';
        var source = [r.unit, r.publish_time].filter(Boolean).join(' · ') || '校园新闻';
        var url = r.source_url ? '<a href="' + r.source_url + '" target="_blank" rel="noopener">查看原文</a>' : '';
        html += '<div class="reference-item">';
        html += '<div class="reference-title">' + escapeHtml(title) + '</div>';
        html += '<div class="reference-source">' + escapeHtml(source) + (url ? ' · ' + url : '') + '</div>';
        html += '</div>';
    }
    html += '</div></div>';
    $('#chat-messages').append(html);
    $('#chat-messages').scrollTop($('#chat-messages')[0].scrollHeight);
    
    // 添加点击事件
    $('.references-toggle').on('click', function() {
        $(this).next('.references-content').slideToggle();
        $(this).find('i').toggleClass('fa-chevron-down fa-chevron-up');
    });
}

function escapeHtml(text) {
    if (!text) return '';
    var div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// 加载最近新闻
function loadLatestNews() {
    console.log('[华电助手] 开始加载最近新闻');
    console.log('[华电助手] API地址:', API_BASE_URL + '/latest-news');
    $.ajax({
        url: API_BASE_URL + '/latest-news',
        method: 'GET',
        success: function(res) {
            console.log('[华电助手] 最近新闻加载成功，响应数据:', res);
            if (res && res.news) {
                console.log('[华电助手] 新闻数量:', res.news.length);
                if (res.news.length > 0) {
                    console.log('[华电助手] 第一条新闻:', res.news[0]);
                    // 确保DOM已经加载完成
                    setTimeout(function() {
                        updateAnnouncementList(res.news);
                    }, 100);
                } else {
                    console.log('[华电助手] 没有新闻数据');
                }
            } else {
                console.log('[华电助手] 响应数据格式不正确:', res);
            }
        },
        error: function(xhr, status, error) {
            console.error('[华电助手] 最近新闻加载失败:', error);
            console.error('[华电助手] 状态:', status);
            console.error('[华电助手] 响应文本:', xhr.responseText);
        }
    });
}

// 更新公告列表
function updateAnnouncementList(news) {
    console.log('[华电助手] 开始更新公告列表，新闻数量:', news.length);
    var html = '';
    for (var i = 0; i < news.length; i++) {
        var item = news[i];
        console.log('[华电助手] 处理新闻:', i, item.title);
        var date = item.publish_time ? item.publish_time.substring(5) : '';
        var url = item.source_url || '#';
        html += '<li class="announcement-item">';
        html += '<a href="' + url + '" target="_blank" class="announcement-link">';
        html += '<div class="announcement-title">' + escapeHtml(item.title) + '</div>';
        html += '<div class="announcement-date">';
        html += '<i class="fa fa-calendar"></i>' + date;
        html += '</div>';
        html += '</a>';
        html += '</li>';
    }
    console.log('[华电助手] 生成的HTML:', html);
    console.log('[华电助手] 公告列表元素:', $('.announcement-list'));
    $('.announcement-list').html(html);
    console.log('[华电助手] 公告列表更新完成');
}

// 模拟语音识别
function toggleVoiceRecognition() {
    const micButton = $('#mic-button');
    const voiceWave = $('#voice-wave');
    
    if (micButton.hasClass('active')) {
        // 停止语音识别
        micButton.removeClass('active');
        voiceWave.removeClass('active');
    } else {
        // 开始语音识别
        micButton.addClass('active');
        voiceWave.addClass('active');
        
        // 模拟语音识别过程
        setTimeout(function() {
            micButton.removeClass('active');
            voiceWave.removeClass('active');
            
            // 模拟识别结果
            const recognizedText = '最新的校园通知是什么？';
            $('#question-input').val(recognizedText);
            sendMessage();
        }, 3000);
    }
}

// 切换全局语音播报状态
function toggleVoice() {
    voiceEnabled = !voiceEnabled;
    const button = $('#voice-toggle');
    const icon = button.find('i');
    
    if (voiceEnabled) {
        icon.removeClass('fa-volume-off').addClass('fa-volume-up');
        // 初始化语音合成实例
        if (!speechSynthesisInstance) {
            speechSynthesisInstance = window.speechSynthesis;
        }
    } else {
        icon.removeClass('fa-volume-up').addClass('fa-volume-off');
        // 停止当前语音播报
        if (speechSynthesisInstance) {
            speechSynthesisInstance.cancel();
        }
    }
}

// 流式播报文本
let lastSpokenText = '';
let speechBuffer = ''; // 语音播报缓冲区
let speechQueue = []; // 语音播报队列
let isSpeaking = false; // 是否正在播报
const SENTENCE_LENGTH_THRESHOLD = 25; // 句子长度阈值
const PUNCTUATION_REGEX = /[。！？；]/; // 标点符号正则

// 重置语音播报状态
function resetSpeechState() {
    // 停止当前语音播报
    if (speechSynthesisInstance) {
        speechSynthesisInstance.cancel();
    }
    window.speechSynthesis.cancel();
    
    // 重置状态变量
    lastSpokenText = '';
    speechBuffer = '';
    speechQueue = [];
    isSpeaking = false;
}

function streamVoice(text) {
    if (voiceEnabled && 'speechSynthesis' in window) {
        // 计算新增的文本部分
        const newText = text.substring(lastSpokenText.length);
        
        // 如果有新增内容
        if (newText.length > 0) {
            // 将新增内容添加到缓冲区
            speechBuffer += newText;
            
            // 更新最后播报的文本
            lastSpokenText = text;
            
            // 检查是否需要分割句子
            checkAndSplitSentence();
        }
    }
}

// 检查并分割句子
function checkAndSplitSentence() {
    // 检查是否包含标点符号
    const punctuationMatch = speechBuffer.match(PUNCTUATION_REGEX);
    
    if (punctuationMatch) {
        // 找到最后一个标点符号的位置
        const lastPunctuationIndex = speechBuffer.lastIndexOf(punctuationMatch[0]);
        if (lastPunctuationIndex >= 0) {
            // 分割句子
            const sentence = speechBuffer.substring(0, lastPunctuationIndex + 1);
            if (sentence.trim()) {
                addToSpeechQueue(sentence);
            }
            // 更新缓冲区
            speechBuffer = speechBuffer.substring(lastPunctuationIndex + 1);
        }
    } else if (speechBuffer.length >= SENTENCE_LENGTH_THRESHOLD) {
        // 如果长度达到阈值，分割句子
        addToSpeechQueue(speechBuffer);
        speechBuffer = '';
    }
}

// 将句子添加到语音播报队列
function addToSpeechQueue(sentence) {
    // 创建语音实例
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.lang = 'zh-CN';
    utterance.rate = 1.5; // 适中的语速
    
    // 添加到队列
    speechQueue.push(utterance);
    
    // 如果当前没有在播报，开始处理队列
    if (!isSpeaking) {
        processSpeechQueue();
    }
}

// 处理语音播报队列
function processSpeechQueue() {
    // 如果队列不为空
    if (speechQueue.length > 0) {
        isSpeaking = true;
        
        // 取出队列中的第一个语音实例
        const utterance = speechQueue.shift();
        
        // 监听播报结束事件
        utterance.onend = function() {
            isSpeaking = false;
            // 继续处理队列
            processSpeechQueue();
        };
        
        // 开始播放
        window.speechSynthesis.speak(utterance);
    }
}
