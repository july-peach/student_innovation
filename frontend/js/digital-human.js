// 数字人渲染脚本 - 使用ES模块
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { loadMixamoAnimation } from './loadMixamoAnimation.js';

let scene, camera, renderer, vrm;
let _mixer = null;
let _mixamoActions = Object.create(null); // { wave: AnimationAction, present: AnimationAction }
let _mixamoReady = false;
let _mixamoLoading = false;
let _pendingWelcomeWave = false;
let welcomeSmileActive = false;
let welcomeSmileTime = 0;
const WELCOME_SMILE_TOTAL = 2.8;
let idleIntroTimer = 0;
let nextIntroIn = 14;
let _smilePresetMissingWarned = false;
let blinkAccum = 0;
let blinkState = 0;
const BLINK_INTERVAL_MIN = 2.0;
const BLINK_INTERVAL_MAX = 4.0;
let nextBlinkIn = 2.0;
const BLINK_DURATION = 0.12;
const IDLE_BASE_Y = 0.15;
let idleTime = 0;
let _animationRafId = null;
let _clock = null;
let _initialized = false;

function initDigitalHuman() {
    console.log('====================================');
    console.log('开始初始化数字人');
    console.log('====================================');

    // 避免重复初始化/重复启动动画循环（会导致眨眼、漂浮“倍速”）
    if (_initialized && renderer && camera) {
        console.log('[数字人] initDigitalHuman：已初始化过，跳过重复初始化，仅调整画布');
        requestAnimationFrame(function() {
            resizeRendererToCanvas();
        });
        return;
    }
    
    // 获取canvas元素
    const digitalHumanCanvas = document.getElementById('digital-human-canvas');
    
    // 检查canvas元素是否存在
    if (!digitalHumanCanvas) {
        console.error('数字人canvas元素不存在');
        return;
    }
    
    console.log('canvas元素存在，尺寸:', digitalHumanCanvas.clientWidth, 'x', digitalHumanCanvas.clientHeight);
    
    // 检查Three.js是否加载成功
    console.log('Three.js加载状态:', typeof THREE);
    console.log('GLTFLoader加载状态:', typeof GLTFLoader);
    console.log('VRMLoaderPlugin加载状态:', typeof VRMLoaderPlugin);
    
    // 创建渲染器
    console.log('开始创建渲染器');
    renderer = new THREE.WebGLRenderer({ 
        canvas: digitalHumanCanvas, 
        alpha: true, 
        antialias: true,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCascade: false
    });
    renderer.setClearColor(0x000000, 0);
    if (renderer.outputColorSpace !== undefined) renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    console.log('渲染器创建成功');
    // 若容器未显示 client 可能为 0，延迟一帧再设尺寸
    requestAnimationFrame(function() {
        resizeRendererToCanvas();
    });
    console.log('渲染器尺寸设置完成');
    
    // 创建场景
    console.log('开始创建场景');
    scene = new THREE.Scene();
    console.log('场景创建成功');
    
    // 创建相机
    console.log('开始创建相机');
    camera = new THREE.PerspectiveCamera(75, digitalHumanCanvas.clientWidth / digitalHumanCanvas.clientHeight, 0.1, 1000);
    camera.position.set(0, 1, 2);
    console.log('相机创建成功，位置:', camera.position);
    
    // 添加环境光
    console.log('开始添加环境光');
    const ambientLight = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(ambientLight);
    console.log('环境光添加成功');
    
    // 添加方向光
    console.log('开始添加方向光');
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(0, 10, 5);
    scene.add(directionalLight);
    console.log('方向光添加成功');
    
    // 加载VRM文件
    console.log('开始加载VRM文件');
    loadVRM('digitalhuman.vrm').catch((error) => {
        console.error('加载VRM失败:', error);
    });
    
    // 开始动画循环
    console.log('开始动画循环');
    // 若之前存在动画循环，先取消，防止倍速
    if (_animationRafId !== null) {
        cancelAnimationFrame(_animationRafId);
        _animationRafId = null;
    }
    _clock = new THREE.Clock();

    // 重置 idle/眨眼计时（从“打开时刻”开始更自然）
    blinkAccum = 0;
    blinkState = 0;
    nextBlinkIn = BLINK_INTERVAL_MIN + Math.random() * (BLINK_INTERVAL_MAX - BLINK_INTERVAL_MIN);
    idleTime = 0;

    function animate() {
        _animationRafId = requestAnimationFrame(animate);
        // 避免窗口切换/卡顿时 dt 突增导致 idle 动作“抖一下”
        const dt = Math.min(_clock.getDelta(), 1 / 30);
        
        // 更新VRM动画
        if (vrm) {
            // 先更新 Mixamo 动画，再让 VRM 做约束/弹簧骨等更新
            if (_mixer) {
                _mixer.update(dt);
            }
            updateWelcomeSmile(dt);
            updateViseme(dt);
            updateIdleBlink(dt);
            updateIdleMotion(dt);
            vrm.update(dt);
        }
        
        // 渲染场景
        renderer.render(scene, camera);
    }
    
    animate();
    console.log('动画循环开始');
    _initialized = true;
}

async function loadVRM(vrmUrl) {
    try {
        console.log('开始加载VRM文件:', vrmUrl);
        
        const loader = new GLTFLoader();
        loader.register((parser) => new VRMLoaderPlugin(parser));

        console.log('GLTFLoader创建成功，开始加载文件');
        const gltf = await loader.loadAsync(vrmUrl);
        console.log('GLTF文件加载成功', gltf);
        
        vrm = gltf.userData.vrm;
        console.log('VRM解析成功', vrm);

        // 模型缩放与位置：适度缩放，Y 下移使全身在视野内
        vrm.scene.scale.set(1.2, 1.2, 1.2);
        const modelPosition = new THREE.Vector3(0, -1.9, 0);
        vrm.scene.position.copy(modelPosition);
        basePosition = { x: modelPosition.x, y: modelPosition.y, z: modelPosition.z };
        scene.add(vrm.scene);

        // 相机：对准身体中心、拉远以拍全身（头到脚）
        // 相机略微上移：避免模型在画面里“太靠下被切到”
        const bodyCenterY = -1.0;
        camera.position.set(0, bodyCenterY, 2.6);
        camera.lookAt(0, bodyCenterY, 0);
        camera.fov = 52;
        camera.updateProjectionMatrix();

        // 肤色：皮肤部位用自然肉色；排除明显是头发/衣服的 mesh（名称含 hair/cloth/shirt 等）
        const SKIN_COLOR = 0xe0b89a; // 自然肉色（更深、偏红）
        const notSkinKeywords = ['hair', 'cloth', 'shirt', 'skirt', 'bow', 'dress', 'wear'];
        function isSkinMesh(name) {
            const n = (name || '').toLowerCase();
            return !notSkinKeywords.some(k => n.includes(k));
        }
        vrm.scene.traverse((child) => {
            if (child.isMesh && child.material) {
                const mat = child.material;
                const name = (child.name || mat.name || '');
                if (isSkinMesh(name) && mat.color) mat.color.setHex(SKIN_COLOR);
                if (typeof mat.roughness !== 'undefined') mat.roughness = Math.min(mat.roughness || 0.6, 0.72);
            }
        });
        const ambient = scene.children.find(c => c.isAmbientLight);
        if (ambient) {
            ambient.color.setHex(0xffffff);
            ambient.intensity = 0.55;
        }
        const directional = scene.children.find(c => c.isDirectionalLight);
        if (directional) {
            directional.color.setHex(0xffffff);
            directional.intensity = 0.5;
            directional.position.set(2, 8, 5);
        }
        
        

        if (vrm.humanoid) {
            // 必须保持 autoUpdateHumanBones 为 true：
            // Mixamo→VRM 重定向默认驱动的是 NormalizedBoneNode，
            // 若关闭自动同步，Normalized 的旋转变化不会反映到实际蒙皮骨骼，画面就“看起来不动”。
            vrm.humanoid.autoUpdateHumanBones = true;
            console.log('[数字人] humanoid.autoUpdateHumanBones=true（确保动画驱动可见骨骼）');
            applyArmsDown();
            console.log('应用手臂向下姿势');
        }

        // 初始化 Mixamo 动作（若存在本地 animations/*.fbx 就会启用；否则回退到手写手势）
        initMixamoAnimations().catch(function (e) {
            console.warn('[数字人] Mixamo 动作初始化失败，将使用手写手势回退:', e);
        });

        if (typeof window !== 'undefined' && window.__pendingDigitalHumanWelcome) {
            window.__pendingDigitalHumanWelcome = false;
            console.log('[数字人] VRM 加载完成，执行挂起的欢迎（招手+微笑）');
            playDigitalHumanWelcomeInternal();
        }

        console.log('VRM 模型加载成功！');
    } catch (error) {
        console.error('加载VRM失败:', error);
        // 显示错误信息
        const errorDiv = document.createElement('div');
        errorDiv.style.position = 'absolute';
        errorDiv.style.top = '10px';
        errorDiv.style.left = '10px';
        errorDiv.style.color = 'red';
        errorDiv.style.backgroundColor = '#ffe6e6';
        errorDiv.style.padding = '10px';
        errorDiv.style.borderRadius = '5px';
        errorDiv.style.zIndex = '1000';
        errorDiv.textContent = '数字人加载失败: ' + error.message;
        document.body.appendChild(errorDiv);
    }
}

function applyArmsDown() {
    if (!vrm?.humanoid?.humanBones) return;
    const bones = vrm.humanoid.humanBones;
    const leftUpper = bones.leftUpperArm?.node ?? bones.LeftUpperArm?.node;
    const rightUpper = bones.rightUpperArm?.node ?? bones.RightUpperArm?.node;
    const angle = Math.PI / 2;
    if (leftUpper) {
        leftUpper.rotation.order = 'YXZ';
        leftUpper.rotation.x = 0;
        leftUpper.rotation.y = 0;
        leftUpper.rotation.z = -angle;
    }
    if (rightUpper) {
        rightUpper.rotation.order = 'YXZ';
        rightUpper.rotation.x = 0;
        rightUpper.rotation.y = 0;
        rightUpper.rotation.z = angle;
    }
}

function isMixamoActionPlaying() {
    if (!_mixamoReady) return false;
    try {
        const wave = _mixamoActions.wave;
        const present = _mixamoActions.present;
        return Boolean((wave && wave.isRunning && wave.isRunning()) || (present && present.isRunning && present.isRunning()));
    } catch (e) {
        return false;
    }
}

function updateIdleBlink(dt) {
    if (!vrm?.expressionManager) return;
    const presetName = 'blink';
    if (blinkState > 0) {
        blinkState -= dt;
        if (blinkState <= 0) {
            blinkState = 0;
            vrm.expressionManager.setValue(presetName, 0);
        } else if (blinkState > BLINK_DURATION * 0.5) {
            vrm.expressionManager.setValue(presetName, 1);
        } else {
            vrm.expressionManager.setValue(presetName, blinkState / (BLINK_DURATION * 0.5));
        }
        return;
    }
    blinkAccum += dt;
    if (blinkAccum >= nextBlinkIn) {
        blinkAccum = 0;
        nextBlinkIn = BLINK_INTERVAL_MIN + Math.random() * (BLINK_INTERVAL_MAX - BLINK_INTERVAL_MIN);
        blinkState = BLINK_DURATION;
        vrm.expressionManager.setValue(presetName, 1);
    }
}

async function initMixamoAnimations() {
    if (_mixamoReady || _mixamoLoading) return;
    if (!vrm?.scene) return;
    _mixamoLoading = true;
    try {
        console.log('[数字人] 尝试加载 Mixamo 动作: animations/wave.fbx, animations/present.fbx');
        _mixer = new THREE.AnimationMixer(vrm.scene);

        // 约定：把 Mixamo 动作文件放到 frontend/animations/ 目录
        const waveClip = await loadMixamoAnimation('animations/wave.fbx', vrm).catch(function (e) {
            console.warn('[数字人] wave.fbx 加载/重定向失败:', e);
            return null;
        });
        const presentClip = await loadMixamoAnimation('animations/present.fbx', vrm).catch(function (e) {
            console.warn('[数字人] present.fbx 加载/重定向失败:', e);
            return null;
        });

        if (waveClip) {
            _mixamoActions.wave = _mixer.clipAction(waveClip);
            _mixamoActions.wave.clampWhenFinished = true;
            _mixamoActions.wave.loop = THREE.LoopOnce;
        }
        if (presentClip) {
            _mixamoActions.present = _mixer.clipAction(presentClip);
            _mixamoActions.present.clampWhenFinished = true;
            _mixamoActions.present.loop = THREE.LoopOnce;
        }

        _mixamoReady = Boolean(_mixamoActions.wave || _mixamoActions.present);
        console.log('[数字人] Mixamo 动作就绪:', {
            wave: Boolean(_mixamoActions.wave),
            present: Boolean(_mixamoActions.present),
        });

        // 额外打印：看看 clip 的 track 到底写到哪些节点（只打印和四肢相关的部分，避免刷屏）
        if (vrm?.humanoid && (waveClip || presentClip)) {
            const boneNames = [
                'leftUpperArm', 'rightUpperArm',
                'leftLowerArm', 'rightLowerArm',
                'leftHand', 'rightHand',
            ];
            function nodeNameFor(b) {
                try {
                    return vrm.humanoid.getNormalizedBoneNode(b)?.name || null;
                } catch (e) {
                    return null;
                }
            }
            const targetNodeNames = {};
            for (let i = 0; i < boneNames.length; i++) {
                targetNodeNames[boneNames[i]] = nodeNameFor(boneNames[i]);
            }
            function logClipTracks(tag, clip) {
                if (!clip) return;
                const tracks = clip.tracks || [];
                const interesting = [];
                for (let i = 0; i < tracks.length; i++) {
                    const nm = tracks[i]?.name;
                    if (!nm) continue;
                    for (const k in targetNodeNames) {
                        const nn = targetNodeNames[k];
                        if (nn && nm.startsWith(nn + '.')) {
                            interesting.push(nm);
                            break;
                        }
                    }
                }
                console.log('[数字人] Mixamo clip track 采样（只关心四肢节点）：', tag, interesting.slice(0, 20));
            }
            logClipTracks('wave', waveClip);
            logClipTracks('present', presentClip);
        }

        if (_pendingWelcomeWave && _mixamoActions.wave) {
            _pendingWelcomeWave = false;
            console.log('[数字人] Mixamo 动作就绪后补播欢迎招手 wave');
            playMixamoIfAvailable('wave');
        }
    } finally {
        _mixamoLoading = false;
    }
}

function playMixamoIfAvailable(name) {
    if (!_mixamoReady || !_mixer) return false;
    const action = _mixamoActions[name];
    if (!action) return false;

    function sampleArmBones(label) {
        try {
            function qStr(node) {
                if (!node || !node.quaternion) return '(null)';
                const q = node.quaternion;
                return '(' + q.x.toFixed(3) + ',' + q.y.toFixed(3) + ',' + q.z.toFixed(3) + ',' + q.w.toFixed(3) + ')';
            }
            const bones = vrm?.humanoid;
            const list = [
                ['leftUpperArm', bones?.getNormalizedBoneNode?.('leftUpperArm')],
                ['rightUpperArm', bones?.getNormalizedBoneNode?.('rightUpperArm')],
                ['leftLowerArm', bones?.getNormalizedBoneNode?.('leftLowerArm')],
                ['rightLowerArm', bones?.getNormalizedBoneNode?.('rightLowerArm')],
                ['leftHand', bones?.getNormalizedBoneNode?.('leftHand')],
                ['rightHand', bones?.getNormalizedBoneNode?.('rightHand')],
            ];
            var parts = [];
            for (var i = 0; i < list.length; i++) {
                parts.push(list[i][0] + ' q=' + qStr(list[i][1]));
            }
            console.log('[数字人] [骨骼采样] ' + label + ' | ' + parts.join(' '));
        } catch (e) {
            console.warn('[数字人] [骨骼采样] ' + label + ' 失败:', e);
        }
    }

    // Stop other actions for clean gesture.
    Object.keys(_mixamoActions).forEach(function (k) {
        const a = _mixamoActions[k];
        if (!a || a === action) return;
        try { a.stop(); } catch (e) {}
    });

    try {
        const clipDurationSec = action.getClip().duration || 1.2;
        // 为了“肉眼可见”，把动作播放拉长到更明显时长
        const desiredSec = name === 'wave' ? 2.6 : 1.9;
        const timeScale = Math.max(0.2, Math.min(1.0, clipDurationSec / desiredSec)); // duration = clipDuration / timeScale

        action.reset();
        action.enabled = true;
        action.setEffectiveTimeScale(timeScale);
        action.setEffectiveWeight(1);
        action.play();
        console.log('[数字人] 播放 Mixamo 动作:', name, 'clipDur=' + clipDurationSec.toFixed(2) + 's', 'timeScale=' + timeScale.toFixed(2));

        // 开始采样 + 0.8s 后再次采样，确认骨骼是否真的被动画驱动
        sampleArmBones('t=0s (' + name + ')');
        setTimeout(function () {
            sampleArmBones('t=0.8s (' + name + ')');
        }, 800);

        // 手势结束后强制回到下垂（避免动作停在高举姿态）
        const durationSec = clipDurationSec / timeScale;
        setTimeout(function () {
            if (vrm?.humanoid) applyArmsDown();
            console.log('[数字人] Mixamo 动作结束 → 双臂下垂:', name);
        }, Math.round(durationSec * 1000) + 80);
        return true;
    } catch (e) {
        console.warn('[数字人] Mixamo 动作播放失败:', e);
        return false;
    }
}

// 存储数字人的基础位置
let basePosition = { x: 0, y: 0, z: 0 };

// 口型：当前序列与计时
const VISEME_NAMES = ['aa', 'oh', 'ou', 'ee', 'ih'];
let visemeSequence = [];
let visemeIndex = 0;
let visemeAccum = 0;

function setViseme(name, weight) {
    if (!vrm?.expressionManager) return;
    VISEME_NAMES.forEach(function(n) {
        vrm.expressionManager.setValue(n, n === name ? weight : 0);
    });
    const jp = ['あ', 'お', 'う', 'い', 'え'];
    jp.forEach(function(n, i) {
        vrm.expressionManager.setValue(n, VISEME_NAMES[i] === name ? weight : 0);
    });
}

function startVisemeSequence(sequence, targetDurationMs) {
    visemeSequence = Array.isArray(sequence) ? sequence.map(function (s) {
        return { viseme: s.viseme, duration: s.duration };
    }) : [];
    var origSum = 0;
    for (var k = 0; k < visemeSequence.length; k++) {
        origSum += visemeSequence[k].duration || 0;
    }
    if (targetDurationMs > 200 && visemeSequence.length > 0) {
        var sum = 0;
        for (var i = 0; i < visemeSequence.length; i++) {
            sum += visemeSequence[i].duration || 0;
        }
        if (sum > 0) {
            var scale = targetDurationMs / sum;
            for (var j = 0; j < visemeSequence.length; j++) {
                visemeSequence[j].duration = Math.max(45, visemeSequence[j].duration * scale);
            }
        }
    }
    visemeIndex = 0;
    visemeAccum = 0;
    var newSum = 0;
    for (var m = 0; m < visemeSequence.length; m++) {
        newSum += visemeSequence[m].duration || 0;
    }
    console.log('[数字人] 口型序列启动: 段数=' + visemeSequence.length +
        ', 目标音频时长ms=' + (targetDurationMs || 0) +
        ', 缩放前总时长ms≈' + Math.round(origSum) +
        ', 缩放后总时长ms≈' + Math.round(newSum));
}

function stopViseme() {
    if (visemeSequence.length > 0) {
        console.log('[数字人] 口型序列结束/清空');
    }
    visemeSequence = [];
    setViseme('aa', 0);
}

function updateViseme(dt) {
    if (!vrm?.expressionManager || visemeSequence.length === 0) return;
    visemeAccum += dt * 1000;
    while (visemeIndex < visemeSequence.length) {
        var cur = visemeSequence[visemeIndex];
        if (visemeAccum < cur.duration) break;
        visemeAccum -= cur.duration;
        visemeIndex++;
    }
    if (visemeIndex >= visemeSequence.length) {
        stopViseme();
        return;
    }
    var cur = visemeSequence[visemeIndex];
    if (cur && cur.viseme) setViseme(cur.viseme, 1);
}

// 保持 API 兼容：外部仍可调用 playDigitalHumanGesture('wave'/'present')，
// 但不再保留手写骨骼兜底动作，只播放 Mixamo 动作。
function playGesture(name) {
    const n = name || 'none';
    if (n === 'wave' || n === 'present') {
        playMixamoIfAvailable(n);
    }
}

function setHappyExpression(weight) {
    if (!vrm?.expressionManager) return;
    var names = ['happy', 'fun', 'relaxed', 'joy'];
    var em = vrm.expressionManager;
    if (typeof em.getExpressionTrackNames === 'function') {
        var tracks = em.getExpressionTrackNames();
        for (var i = 0; i < names.length; i++) {
            if (tracks.indexOf(names[i]) >= 0) {
                em.setValue(names[i], weight);
                return;
            }
        }
    }
    try {
        em.setValue('happy', weight);
    } catch (e) {
        try {
            em.setValue('fun', weight);
        } catch (e2) {
            if (weight > 0.3 && !_smilePresetMissingWarned) {
                _smilePresetMissingWarned = true;
                console.warn('[数字人] 模型无常见微笑预设(happy/fun)，欢迎微笑可能不明显');
            }
        }
    }
}

function updateWelcomeSmile(dt) {
    if (!welcomeSmileActive || !vrm?.expressionManager) return;
    welcomeSmileTime += dt;
    var w = 0;
    if (welcomeSmileTime < 0.4) {
        w = welcomeSmileTime / 0.4;
    } else if (welcomeSmileTime < 2.0) {
        w = 1;
    } else if (welcomeSmileTime < WELCOME_SMILE_TOTAL) {
        w = 1 - (welcomeSmileTime - 2.0) / (WELCOME_SMILE_TOTAL - 2.0);
    } else {
        welcomeSmileActive = false;
        w = 0;
    }
    setHappyExpression(welcomeSmileTime >= WELCOME_SMILE_TOTAL ? 0 : w);
}

function playDigitalHumanWelcomeInternal() {
    if (!vrm) {
        console.warn('[数字人] playDigitalHumanWelcomeInternal 跳过: vrm 未就绪');
        return;
    }
    console.log('[数字人] 欢迎动画: 招手 + 微笑（约' + WELCOME_SMILE_TOTAL + 's）');
    welcomeSmileActive = true;
    welcomeSmileTime = 0;
    // 欢迎招手只用 Mixamo 动作（更自然）；未就绪则挂起，等 initMixamoAnimations 完成后补播
    if (!playMixamoIfAvailable('wave')) {
        _pendingWelcomeWave = true;
        console.log('[数字人] wave 动作未就绪，已挂起到 Mixamo 初始化完成后播放');
    }
}

function updateIdleMotion(dt) {
    if (!vrm?.scene) return;
    if (isMixamoActionPlaying()) {
        idleIntroTimer = 0;
        return;
    }
    // 待机：保持双臂自然下垂（不主动 present）。
    // 只有“正在语音播报”的时候，才偶尔做一次介绍手势 present。
    const speaking = (typeof window !== 'undefined') && Boolean(window.__digitalHumanSpeaking);
    if (welcomeSmileActive) {
        idleIntroTimer = 0;
    } else if (speaking) {
        idleIntroTimer += dt;
        if (idleIntroTimer >= nextIntroIn) {
            idleIntroTimer = 0;
            nextIntroIn = 5 + Math.random() * 7; // 说话时更频繁一点，但仍随机（5–12s）
            console.log('[数字人] 播报中介绍手势 present（下次随机间隔约 5–12s）');
            playGesture('present');
        }
    } else {
        idleIntroTimer = 0;
    }
    idleTime += dt;
    const t = idleTime * Math.PI * 2;
    const breathPeriod = 2.8;
    const breathT = (idleTime % breathPeriod) / breathPeriod * Math.PI * 2;
    // idle 动作幅度小一点，并做平滑插值，避免“晃动很厉害/抖动”
    const breath = Math.sin(breathT) * 0.006;
    const sway = Math.sin(t * 0.25) * 0.003;
    const yaw = Math.sin(t * 0.2) * 0.01;

    const targetX = basePosition.x + sway;
    const targetY = basePosition.y + breath;

    const alpha = 1 - Math.pow(0.001, dt); // 与帧率无关的平滑系数
    vrm.scene.position.x = vrm.scene.position.x + (targetX - vrm.scene.position.x) * alpha;
    vrm.scene.position.y = vrm.scene.position.y + (targetY - vrm.scene.position.y) * alpha;
    vrm.scene.rotation.y = vrm.scene.rotation.y + (yaw - vrm.scene.rotation.y) * alpha;
}

// 根据 canvas 实际显示尺寸更新相机与渲染器（唯一入口，避免多处设置导致一大一小）
function resizeRendererToCanvas() {
    const digitalHumanCanvas = document.getElementById('digital-human-canvas');
    if (!camera || !renderer || !digitalHumanCanvas) return;
    const w = digitalHumanCanvas.clientWidth;
    const h = digitalHumanCanvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    var aspect = w / h;
    if (camera.aspect !== aspect) {
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
    }
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
}

var resizeDebounceTimer = null;
function debouncedResize() {
    if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
    resizeDebounceTimer = setTimeout(function() {
        resizeDebounceTimer = null;
        resizeRendererToCanvas();
    }, 80);
}

// 响应窗口或容器尺寸变化
function onWindowResize() {
    debouncedResize();
}

window.addEventListener('resize', onWindowResize);

// 容器尺寸变化时防抖后统一调整，避免与 script 里重复设尺寸冲突
const containerEl = document.getElementById('digital-human-container');
if (containerEl) {
    const resizeObserver = new ResizeObserver(debouncedResize);
    resizeObserver.observe(containerEl);
}

// 暴露给 script：只通过这里调整尺寸，不要改 canvas.width/height
window.resizeDigitalHumanCanvas = resizeRendererToCanvas;

// 暴露给播报逻辑：口型与手势
window.initDigitalHuman = initDigitalHuman;
window.startDigitalHumanVisemeSequence = startVisemeSequence;
window.stopDigitalHumanViseme = stopViseme;
window.playDigitalHumanGesture = playGesture;
window.playDigitalHumanWelcome = function () {
    if (vrm) {
        console.log('[数字人] playDigitalHumanWelcome: 模型已就绪，立即欢迎');
        playDigitalHumanWelcomeInternal();
    } else {
        console.log('[数字人] playDigitalHumanWelcome: 模型未就绪，挂起欢迎到 VRM 加载完成');
        window.__pendingDigitalHumanWelcome = true;
    }
};
window.snapDigitalHumanArmsDown = function () {
    console.log('[数字人] snapDigitalHumanArmsDown: 取消手势并下垂');
    if (vrm?.humanoid) applyArmsDown();
};