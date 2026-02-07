/**
 * 語音轉文字 - Qwen3-ASR 前端
 * 支援錄音與檔案上傳，呼叫後端 /transcribe API
 */

const API_BASE = 'http://localhost:8001';

const recordBtn = document.getElementById('recordBtn');
const fileInput = document.getElementById('fileInput');
const modelSelect = document.getElementById('modelSelect');
const languageSelect = document.getElementById('languageSelect');
const outputTraditional = document.getElementById('outputTraditional');
const statusText = document.getElementById('statusText');
const recordingIndicator = document.getElementById('recordingIndicator');
const resultContent = document.getElementById('resultContent');
const languageTag = document.getElementById('languageTag');

let mediaRecorder = null;
let audioChunks = [];

/**
 * 更新狀態訊息
 */
function setStatus(msg) {
  statusText.textContent = msg;
  statusText.classList.remove('hidden');
  recordingIndicator.classList.add('hidden');
}

/**
 * 顯示錄音中
 */
function showRecording() {
  statusText.classList.add('hidden');
  recordingIndicator.classList.remove('hidden');
}

/**
 * 顯示辨識結果
 */
function showResult(language, text) {
  resultContent.innerHTML = '';
  resultContent.classList.remove('placeholder', 'loading', 'error');
  
  const textEl = document.createElement('p');
  textEl.className = 'text';
  textEl.textContent = text || '（無辨識結果）';
  resultContent.appendChild(textEl);

  if (language) {
    languageTag.textContent = `偵測語言：${language}`;
    languageTag.classList.remove('hidden');
  } else {
    languageTag.classList.add('hidden');
  }
}

/**
 * 顯示錯誤
 */
function showError(msg) {
  resultContent.innerHTML = `<p class="error">${escapeHtml(msg)}</p>`;
  resultContent.classList.add('error');
  languageTag.classList.add('hidden');
}

/**
 * 顯示載入中
 */
function showLoading() {
  resultContent.innerHTML = '<p class="loading">辨識中，請稍候...</p>';
  resultContent.classList.add('loading');
  languageTag.classList.add('hidden');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * 將 WebM/Opus 等錄音格式轉為 WAV（ASR 較穩定支援）
 */
async function convertToWav(blob) {
  const arrayBuffer = await blob.arrayBuffer();
  const audioContext = new (window.AudioContext || window.webkitAudioContext)();
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length * numChannels * 2; // 16-bit = 2 bytes
  const buffer = new ArrayBuffer(44 + length);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true);  // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length, true);

  const channels = [];
  for (let c = 0; c < numChannels; c++) channels.push(audioBuffer.getChannelData(c));
  const out = new Int16Array(buffer, 44);
  for (let i = 0; i < audioBuffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      out[i * numChannels + c] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * 發送音訊至 API 並取得辨識結果
 */
async function transcribeAudio(blob) {
  let audioBlob = blob;
  const needsConvert = blob.type && (blob.type.includes('webm') || blob.type.includes('ogg'));
  if (needsConvert) {
    audioBlob = await convertToWav(blob);
  }

  const formData = new FormData();
  const ext = audioBlob.type.includes('wav') ? '.wav' :
              audioBlob.type.includes('mp3') ? '.mp3' :
              (blob.name && blob.name.match(/\.[^.]+$/)) ? blob.name.match(/\.[^.]+$/)[0] : '.wav';
  formData.append('audio', audioBlob, `audio${ext}`);
  formData.append('language', languageSelect ? languageSelect.value : 'auto');
  formData.append('model', modelSelect ? modelSelect.value : '1.7b');
  formData.append('output_traditional', outputTraditional?.checked !== false ? 'true' : 'false');

  const response = await fetch(`${API_BASE}/transcribe`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.detail || `請求失敗 (${response.status})`);
  }

  return response.json();
}

/**
 * 處理辨識請求（錄音或檔案）
 */
async function handleTranscribe(blob) {
  setStatus('正在辨識...');
  showLoading();
  recordBtn.disabled = true;

  try {
    const result = await transcribeAudio(blob);
    showResult(result.language, result.text);
    setStatus('辨識完成');
  } catch (err) {
    console.error(err);
    let msg = err.message || '辨識失敗，請檢查 API 服務是否已啟動';
    if (msg.includes('503') || msg.includes('無法連線')) {
      msg += ' 若剛啟動 Docker，請等待 2–5 分鐘讓模型載入完成。';
    }
    showError(msg);
    setStatus('辨識失敗');
  } finally {
    recordBtn.disabled = false;
  }
}

/**
 * 錄音控制
 */
async function toggleRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    recordBtn.classList.remove('recording');
    recordBtn.querySelector('.btn-text').textContent = '開始錄音';
    setStatus('處理錄音中...');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    audioChunks = [];

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      if (blob.size > 0) {
        handleTranscribe(blob);
      } else {
        setStatus('錄音為空，請再試一次');
        showError('沒有錄到音訊');
      }
    };

    mediaRecorder.start();
    recordBtn.classList.add('recording');
    recordBtn.querySelector('.btn-text').textContent = '停止錄音';
    showRecording();
  } catch (err) {
    console.error(err);
    showError('無法取得麥克風權限');
    setStatus('請允許麥克風存取');
  }
}

/**
 * 檔案上傳
 */
function handleFileSelect(e) {
  const file = e.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith('audio/')) {
    showError('請選擇音訊檔案');
    setStatus('檔案格式不支援');
    return;
  }

  setStatus(`已選擇：${file.name}`);
  handleTranscribe(file);
  fileInput.value = '';
}

/**
 * 檢查 ASR 是否就緒
 */
async function checkAsrReady() {
  try {
    const r = await fetch(`${API_BASE}/asr-health`);
    const data = await r.json();
    updateModelStatus(data);
    return (data["asr_1.7b_ready"] === true) || (data["asr_0.6b_ready"] === true);
  } catch {
    return false;
  }
}

function updateModelStatus(data) {
  const el = document.getElementById('modelStatus');
  if (!el || !modelSelect) return;
  const selected = modelSelect.value;
  const ready = selected === '1.7b' ? data["asr_1.7b_ready"] : data["asr_0.6b_ready"];
  el.textContent = ready ? '✓ 已就緒' : '載入中…';
  el.className = 'model-status ' + (ready ? 'ready' : 'loading');
}

/**
 * 頁面載入時檢查 ASR 狀態（asr-health 可能不存在，忽略 404）
 */
async function init() {
  try {
    const ready = await checkAsrReady();
    if (ready) {
      setStatus('選擇錄音或上傳音訊檔');
    } else {
      setStatus('選擇錄音或上傳音訊檔');
    }
  } catch {
    setStatus('選擇錄音或上傳音訊檔');
  }
}

// 事件綁定
recordBtn.addEventListener('click', toggleRecording);
fileInput.addEventListener('change', handleFileSelect);
if (modelSelect) {
  modelSelect.addEventListener('change', () => {
    checkAsrReady();
  });
}

// 頁面載入時檢查
init();

// 每 10 秒檢查一次模型就緒狀態（載入完成後會顯示✓）
setInterval(checkAsrReady, 10000);
