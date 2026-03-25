把 Mixamo 动作文件放到这个目录即可启用“更自然”的数字人动作。

## 需要的文件名（固定）
- wave.fbx      （招手/挥手）
- present.fbx   （介绍/展示姿势）

## 获取方式
1) 去 Mixamo 下载对应动作（FBX 格式即可）
2) 文件重命名为上面的名字
3) 放到本目录：frontend/animations/

## 运行效果
加载 VRM 成功后，控制台会看到：
- [数字人] 尝试加载 Mixamo 动作...
- [数字人] Mixamo 动作就绪: { wave: true/false, present: true/false }

若加载失败或文件不存在，会自动回退到手写骨骼手势，不影响功能。

