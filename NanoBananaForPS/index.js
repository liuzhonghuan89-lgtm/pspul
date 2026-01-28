// =========================================================================
// Nano Banana Pro - V47.0 Ratio Support Logic
// =========================================================================

const { executeAsModal } = require("photoshop").core;
const { batchPlay } = require("photoshop").action;
const fs = require('uxp').storage.localFileSystem;
const formats = require('uxp').storage.formats;
const app = require("photoshop").app;

const CONFIG = {
    API_URL: "https://grsai.dakka.com.cn/v1/draw/nano-banana",
    API_KEY: "sk-fb3a960a0d0442be9f03b51fbca74efe", 
};

// --- 初始化 ---
setInterval(() => {
    try {
        const el = document.getElementById("size-display");
        if (app.activeDocument) {
            el.innerText = `📐 ${Math.round(app.activeDocument.width)} x ${Math.round(app.activeDocument.height)} px`;
        } else {
            el.innerText = "📐 准备中...";
        }
    } catch(e){}
}, 1000);

document.getElementById('model_name').addEventListener('change', (e) => {
    const isPro = e.target.value === 'nano-banana-pro';
    const sizeGroup = document.getElementById('size_group');
    const sizeSelect = document.getElementById('image_size');
    
    if(sizeGroup) sizeGroup.style.opacity = isPro ? "1" : "0.5";
    if(sizeSelect) sizeSelect.disabled = !isPro;
});

document.getElementById("btn-generate").addEventListener("click", handleGenerateClick);

function updateStatus(text, color = "#888") {
    const el = document.getElementById("status");
    if(el) {
        el.innerText = text;
        el.style.color = color;
    }
}

// --- 核心业务 ---
async function handleGenerateClick() {
    const ui = {
        btn: document.getElementById("btn-generate"),
        prompt: document.getElementById("prompt").value.trim(),
        model: document.getElementById("model_name").value,
        imageSize: document.getElementById("image_size").value,
        aspectRatio: document.getElementById("aspect_ratio").value, // ★ 获取新参数
        useImage: document.getElementById("use_image").checked
    };

    if (!ui.prompt) {
        await app.showAlert("❌ 请输入提示词");
        return;
    }
    if (!app.activeDocument) {
        await app.showAlert("❌ 请先打开一张图片");
        return;
    }

    ui.btn.disabled = true;
    ui.btn.innerText = "⏳ 启动中...";

    try {
        updateStatus("🚀 连接服务器...", "#F2C94C");
        const docWidth = app.activeDocument.width;
        const docHeight = app.activeDocument.height;

        // 1. 图生图
        let base64Image = null;
        if (ui.useImage) {
            updateStatus("📸 读取画布...", "#F2C94C");
            await executeAsModal(async () => {
                base64Image = await captureCurrentDocumentAsBase64();
            }, { "commandName": "Read Canvas" });
        }

        // 2. 参数构建 (比例逻辑升级)
        let finalRatio;
        if (ui.aspectRatio === "auto") {
            // 自动模式：根据画布计算最接近的官方比例
            finalRatio = getClosestAspectRatio(docWidth, docHeight);
        } else {
            // 手动模式：直接使用用户选择的比例
            finalRatio = ui.aspectRatio;
        }
        
        const payload = {
            "model": ui.model,
            "prompt": ui.prompt,
            "aspectRatio": finalRatio, // ★ 使用最终决定的比例
            "webHook": "",
            "shutProgress": false 
        };

        if (ui.model === 'nano-banana-pro') {
            payload["imageSize"] = ui.imageSize;
        }

        if (base64Image) {
            payload["urls"] = [base64Image];
        }

        console.log("发送参数:", JSON.stringify(payload, null, 2));

        // 3. 请求 API
        updateStatus("📡 生成中...", "#F2C94C");
        const responseData = await callApi(payload);

        if (responseData.code && responseData.code !== 200 && responseData.code !== 0) {
            throw new Error(`拒绝: ${responseData.msg} (${responseData.code})`);
        }

        // 4. 提取与置入
        const imageUrl = extractImageUrl(responseData);
        if (!imageUrl) {
            console.log("Debug Data:", responseData);
            throw new Error("未找到图片地址");
        }

        updateStatus("📥 置入中...", "#F2C94C");
        await executeAsModal(async () => {
            await insertImageLayer(imageUrl);
        }, { "commandName": "Place Image" });

        updateStatus("✅ 完成", "#4caf50");

    } catch (e) {
        console.error(e);
        updateStatus("❌ 失败", "#ff4444");
        await app.showAlert(`错误: ${e.message}`);
    } finally {
        ui.btn.disabled = false;
        ui.btn.innerText = "✨ 立即生成";
    }
}

// --- 辅助函数 ---

async function callApi(payload) {
    const response = await fetch(CONFIG.API_URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${CONFIG.API_KEY}`,
            "Accept": "text/event-stream"
        },
        body: JSON.stringify(payload)
    });
    const rawText = await response.text();
    try {
        return JSON.parse(rawText);
    } catch (e) {
        const lines = rawText.split('\n');
        let resultJson = null;
        for (const line of lines) {
            if (line.trim().startsWith("data:")) {
                const jsonStr = line.replace(/^data:\s*/, "").trim();
                if (!jsonStr || jsonStr === "[DONE]") continue;
                try {
                    const parsed = JSON.parse(jsonStr);
                    if (parsed.results || parsed.image_url || parsed.data) {
                        resultJson = parsed;
                        break; 
                    }
                } catch (err) {}
            }
        }
        return resultJson || { code: -1, msg: "解析失败" };
    }
}

function getClosestAspectRatio(w, h) {
    const r = w / h;
    const ratios = [
        {k:"1:1",v:1}, {k:"16:9",v:1.77}, {k:"9:16",v:0.56},
        {k:"4:3",v:1.33}, {k:"3:4",v:0.75}, {k:"3:2",v:1.5},
        {k:"2:3",v:0.66}, {k:"5:4",v:1.25}, {k:"4:5",v:0.8}, {k:"21:9",v:2.33}
    ];
    return ratios.reduce((p, c) => Math.abs(c.v - r) < Math.abs(p.v - r) ? c : p).k;
}

function extractImageUrl(data) {
    if (!data) return null;
    if (data.results && data.results[0]) return data.results[0].url || data.results[0].b64_image;
    if (data.url) return data.url;
    if (data.data && data.data[0]) return data.data[0].url;
    return null;
}

async function captureCurrentDocumentAsBase64() {
    const fs = require('uxp').storage.localFileSystem;
    const tempFolder = await fs.getTemporaryFolder();
    const tempFile = await tempFolder.createFile("temp_input.png", { overwrite: true });
    const token = await fs.createSessionToken(tempFile);
    await batchPlay([{
        _obj: "save", as: { _obj: "PNGFormat", method: { _enum: "PNGMethod", _value: "quick" }, compression: 6 },
        in: { _path: token, _kind: "local" }, saveStage: { _enum: "saveStageType", _value: "saveStageOS" }
    }], { modalBehavior: "execute" });
    const buffer = await tempFile.read({ format: formats.binary });
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return `data:image/png;base64,${btoa(binary)}`;
}

async function insertImageLayer(url) {
    let blob;
    if (url.startsWith("http")) {
        const r = await fetch(url);
        blob = await r.arrayBuffer();
    } else {
        const clean = url.replace(/^data:image\/\w+;base64,/, "");
        blob = Uint8Array.from(atob(clean), c => c.charCodeAt(0));
    }
    const fs = require('uxp').storage.localFileSystem;
    const folder = await fs.getTemporaryFolder();
    const file = await folder.createFile("temp_result.png", { overwrite: true });
    await file.write(blob, { format: formats.binary });
    const token = await fs.createSessionToken(file);
    await batchPlay([{
        _obj: "placeEvent", ID: 4, null: { _path: token, _kind: "local" },
        freeTransformCenterState: { _enum: "quadCenterState", _value: "QCSAverage" },
        offset: { _obj: "offset", horizontal: { _unit: "pixels", _value: 0 }, vertical: { _unit: "pixels", _value: 0 } }
    }], { modalBehavior: "execute" });
}