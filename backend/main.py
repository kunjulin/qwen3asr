# -*- coding: utf-8 -*-
"""ASR API Gateway - 接收前端上傳的音訊，轉發至 Qwen3-ASR 服務並回傳辨識結果"""

import os
import uuid
import httpx
from pathlib import Path

from fastapi import FastAPI, File, Form, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

# 僅用於解析 ASR 輸出，避免載入完整模型
from qwen_asr import parse_asr_output
from opencc import OpenCC

app = FastAPI(title="Qwen3-ASR API Gateway", version="1.0.0")

# CORS：允許前端從不同埠存取
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # 開發環境；正式環境可改為具體來源
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 環境變數
ASR_1_7B_URL = os.getenv("ASR_1_7B_URL", "http://asr:8000")
ASR_0_6B_URL = os.getenv("ASR_0_6B_URL", "http://asr-light:8000")
API_HOST = os.getenv("API_HOST", "api")
API_PORT = int(os.getenv("API_PORT", "8001"))

UPLOAD_DIR = Path("./uploads")

# 最小音訊大小（bytes），避免空檔
MIN_AUDIO_SIZE = 1000
UPLOAD_DIR.mkdir(exist_ok=True)

# 支援的音訊副檔名
ALLOWED_EXTENSIONS = {".wav", ".mp3", ".ogg", ".webm", ".m4a", ".flac"}

# 模型選項：對應至 ASR 服務 URL 與 model 名稱
MODEL_MAP = {
    "1.7b": (ASR_1_7B_URL, "Qwen/Qwen3-ASR-1.7B"),
    "0.6b": (ASR_0_6B_URL, "Qwen/Qwen3-ASR-0.6B"),
}

# 前端語言選項對應至 Qwen3-ASR 的 language 參數
LANGUAGE_MAP = {
    "auto": None,
    "minnan": "Minnan",
    "chinese_tw": "Chinese",
    "english": "English",
    "vietnamese": "Vietnamese",
    "cantonese": "Cantonese",
    "indonesian": "Indonesian",
    "malay": "Malay",
}


# 簡體轉正體中文
_cc_s2t = OpenCC("s2twp")  # 簡體→台灣正體（含慣用詞）


def to_traditional_chinese(text: str) -> str:
    """將簡體中文轉為正體中文，非中文內容維持不變"""
    if not text or not text.strip():
        return text
    try:
        return _cc_s2t.convert(text)
    except Exception:
        return text


def get_audio_url(filename: str) -> str:
    """產生 ASR 容器可存取的音訊 URL（Docker 內部網路）"""
    return f"http://{API_HOST}:{API_PORT}/uploads/{filename}"


@app.get("/languages")
async def get_languages():
    """回傳支援的語言選項（供前端下拉選單）"""
    return {
        "languages": [
            {"id": "auto", "name": "自動偵測"},
            {"id": "minnan", "name": "閩南話"},
            {"id": "chinese_tw", "name": "台灣中文"},
            {"id": "english", "name": "英文"},
            {"id": "vietnamese", "name": "越南話"},
            {"id": "cantonese", "name": "廣東話"},
            {"id": "indonesian", "name": "印尼話"},
            {"id": "malay", "name": "馬來語"},
        ]
    }


@app.get("/models")
async def get_models():
    """回傳支援的模型選項（供前端下拉選單）"""
    return {
        "models": [
            {"id": "1.7b", "name": "Qwen3-ASR-1.7B（較準確）"},
            {"id": "0.6b", "name": "Qwen3-ASR-0.6B（輕量、較快）"},
        ]
    }


@app.post("/transcribe")
async def transcribe(
    audio: UploadFile = File(...),
    language: str = Form("auto"),
    model: str = Form("1.7b"),
    output_traditional: str = Form("true"),
):
    """
    接收音訊檔，轉發至 ASR 服務，回傳辨識文字與語言。
    language: 語言代碼，見 GET /languages
    model: 模型代碼，見 GET /models
    """
    # 檢查副檔名
    suffix = Path(audio.filename or "").suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支援的檔案格式。支援：{', '.join(ALLOWED_EXTENSIONS)}",
        )

    # 儲存上傳檔案（UUID 命名避免衝突）
    filename = f"{uuid.uuid4().hex}{suffix}"
    filepath = UPLOAD_DIR / filename

    try:
        content = await audio.read()
        if len(content) < MIN_AUDIO_SIZE:
            raise HTTPException(
                status_code=400,
                detail="音訊檔過小或為空，請錄製至少 1 秒或上傳有效的音訊檔",
            )
        filepath.write_bytes(content)

        audio_url = get_audio_url(filename)

        # 取得對應的 ASR URL 與 model 名稱
        model_key = model if model in MODEL_MAP else "1.7b"
        asr_url, model_name = MODEL_MAP[model_key]

        # 將 language 代碼轉為 ASR 可辨識的名稱
        asr_language = LANGUAGE_MAP.get(language, LANGUAGE_MAP["auto"])

        messages = []
        use_traditional = output_traditional.lower() in ("true", "1", "yes")
        system_parts = [f"Transcribe the following audio. The spoken language is: {asr_language}."] if asr_language else ["Transcribe the following audio."]
        if use_traditional:
            system_parts.append("Always output the transcription in Traditional Chinese (正體中文) when the content is in any Chinese variety (Mandarin, Minnan, Cantonese, etc.).")
        if system_parts:
            messages.append({"role": "system", "content": " ".join(system_parts)})
        messages.append({
            "role": "user",
            "content": [
                {
                    "type": "audio_url",
                    "audio_url": {"url": audio_url},
                }
            ],
        })

        payload = {
            "model": model_name,
            "messages": messages,
        }

        async with httpx.AsyncClient(timeout=300.0) as client:
            response = await client.post(
                f"{asr_url}/v1/chat/completions",
                json=payload,
            )
            response.raise_for_status()
            data = response.json()

        content_str = data.get("choices", [{}])[0].get("message", {}).get("content", "")
        if not content_str:
            raise HTTPException(status_code=502, detail="ASR 未回傳辨識內容")

        language, text = parse_asr_output(content_str)
        text = text or ""
        if use_traditional:
            text = to_traditional_chinese(text)
        return {"language": language or "Unknown", "text": text}

    except httpx.HTTPStatusError as e:
        raise HTTPException(
            status_code=502,
            detail=f"ASR 服務錯誤: {e.response.status_code} - {e.response.text[:500]}",
        )
    except httpx.RequestError as e:
        raise HTTPException(
            status_code=503,
            detail=f"無法連線至 ASR 服務（{model_key}）。模型載入約需 2–5 分鐘，請稍後再試或切換至另一模型。",
        )
    finally:
        # 辨識完成後刪除暫存檔案
        if filepath.exists():
            try:
                filepath.unlink()
            except OSError:
                pass


def _get_media_type(suffix: str) -> str:
    """依副檔名回傳 MIME 類型"""
    mime_map = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".webm": "audio/webm",
        ".m4a": "audio/mp4",
        ".flac": "audio/flac",
    }
    return mime_map.get(suffix.lower(), "application/octet-stream")


@app.get("/uploads/{filename}")
async def serve_upload(filename: str):
    """提供 ASR 容器抓取音訊檔（內部使用）"""
    filepath = UPLOAD_DIR / filename
    if not filepath.exists():
        raise HTTPException(status_code=404, detail="檔案不存在")
    suffix = Path(filename).suffix
    return FileResponse(filepath, media_type=_get_media_type(suffix))


@app.get("/health")
async def health():
    """健康檢查"""
    return {"status": "ok"}


@app.get("/asr-health")
async def asr_health():
    """檢查 ASR 服務是否可連線（供前端判斷是否可開始辨識）"""
    result = {}
    for name, url in [("1.7b", ASR_1_7B_URL), ("0.6b", ASR_0_6B_URL)]:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                r = await client.get(f"{url}/health")
                result[f"asr_{name}_ready"] = r.status_code == 200
        except httpx.RequestError:
            result[f"asr_{name}_ready"] = False
    return result
