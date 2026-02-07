# Qwen3-ASR 語音轉文字應用

以 [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) 為核心的本地語音辨識服務，包含後端 API 與前端網頁應用。

## 架構

- **ASR 服務**：使用官方 `qwenllm/qwen3-asr` Docker 映像，執行 `qwen-asr-serve` 提供辨識能力
- **API Gateway**：FastAPI 服務，接收前端上傳音訊、轉發至 ASR、回傳辨識結果
- **前端**：純 HTML/CSS/JS 網頁，支援麥克風錄音與檔案上傳

## 環境需求

- **NVIDIA GPU**（約 6–8GB 顯存，使用 Qwen3-ASR-1.7B）
- **Docker** 與 **Docker Compose**
- **NVIDIA Container Toolkit**（使 Docker 可存取 GPU）

### 安裝 NVIDIA Container Toolkit

- [Linux 安裝指引](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html)
- Windows：使用 Docker Desktop，並確認已安裝支援的 NVIDIA 驅動程式

## 快速啟動

### 1. 啟動後端（Docker）

```bash
cd e:\repos\qwen3asr
docker-compose up -d
```

初次啟動時會拉取映像並下載模型，ASR 服務約需 1–2 分鐘完成載入。

### 2. 啟動前端

```bash
cd frontend
python -m http.server 3000
```

或使用 VS Code Live Server 開啟 `frontend/index.html`。

### 3. 使用應用

瀏覽器開啟：`http://localhost:3000`

- **開始錄音**：點擊「開始錄音」，對著麥克風說話後按「停止錄音」
- **上傳音訊檔**：點擊「上傳音訊檔」，選擇 wav、mp3、ogg、webm 等格式

## API 規格

### POST /transcribe

將音訊檔上傳並取得辨識結果。

- **Content-Type**：`multipart/form-data`
- **欄位**：
  - `audio`（音訊檔）
  - `language`（選填，預設 `auto`）：`auto`、`minnan`、`chinese_tw`、`english`、`vietnamese`、`cantonese`、`indonesian`、`malay`
  - `model`（選填，預設 `1.7b`）：`1.7b`（較準確）、`0.6b`（輕量、較快）
  - `output_traditional`（選填，預設 `true`）：`true` 時將辨識結果轉為正體中文
- **支援格式**：wav、mp3、ogg、webm、m4a、flac

**回應範例**

```json
{
  "language": "Chinese",
  "text": "辨識結果文字"
}
```

**範例（curl）**

```bash
curl -X POST http://localhost:8001/transcribe \
  -F "audio=@your_audio.wav" \
  -F "language=minnan"
```

### GET /languages

回傳支援的語言選項（供前端下拉選單使用）。

## 埠位說明

| 埠位  | 服務         | 說明                     |
|-------|--------------|--------------------------|
| 8000  | ASR          | 預設 1.7B，可改為 0.6B   |
| 8001  | API Gateway  | 前端使用的轉寫 API       |

## 輕量模式（0.6B  only）

若 GPU 記憶體較小，或只想使用較輕量的 0.6B 模型，請用：

```bash
docker compose -f docker-compose.yml -f docker-compose.light.yml up -d
```

**注意**：1.7B 與 0.6B 不可同時執行，會導致 GPU 記憶體不足。

## 模型下載（選用）

若網路環境不適合在容器內下載，可事先下載模型後以 volume 掛載：

```bash
# Hugging Face
pip install -U "huggingface_hub[cli]"
huggingface-cli download Qwen/Qwen3-ASR-1.7B --local-dir ./models/Qwen3-ASR-1.7B

# 或 ModelScope（中國大陸較快）
pip install -U modelscope
modelscope download --model Qwen/Qwen3-ASR-1.7B --local_dir ./models/Qwen3-ASR-1.7B
```

並在 `docker-compose.yml` 的 `asr` 服務中新增 volume，並將啟動指令改為使用本地路徑。

## 授權

本專案遵循 [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR) 的 Apache-2.0 授權。
