const SPEED_TEST_ORIGIN = "https://speed.cloudflare.com";
const DOWNLOAD_BYTES = 10_000_000;
const UPLOAD_BYTES = 5_000_000;
const PING_ATTEMPTS = 5;

const elements = {
  startButton: document.querySelector("#start-button"),
  buttonLabel: document.querySelector("#button-label"),
  cancelButton: document.querySelector("#cancel-button"),
  statusText: document.querySelector("#status-text"),
  statusIndicator: document.querySelector("#status-indicator"),
  testNote: document.querySelector("#test-note"),
  progressTrack: document.querySelector("#progress-track"),
  progressFill: document.querySelector("#progress-fill"),
  dial: document.querySelector(".dial"),
  dialCaption: document.querySelector("#dial-caption"),
  dialValue: document.querySelector("#dial-value"),
  dialUnit: document.querySelector("#dial-unit"),
  downloadResult: document.querySelector("#download-result"),
  uploadResult: document.querySelector("#upload-result"),
  pingResult: document.querySelector("#ping-result"),
};

let activeController;

function setProgress(percent) {
  const progress = Math.max(0, Math.min(100, percent));
  elements.progressFill.style.width = `${progress}%`;
  elements.progressTrack.setAttribute("aria-valuenow", String(Math.round(progress)));
}

function setStatus(message, state = "ready") {
  elements.statusText.textContent = message;
  elements.statusIndicator.classList.toggle("is-active", state === "active");
  elements.statusIndicator.classList.toggle("is-error", state === "error");
}

function setDial(value, unit, caption) {
  elements.dialValue.textContent = value;
  elements.dialUnit.textContent = unit;
  elements.dialCaption.textContent = caption;
}

function formatSpeed(value) {
  return value >= 100 ? value.toFixed(0) : value.toFixed(2);
}

async function measurePing(signal) {
  const samples = [];

  for (let attempt = 0; attempt < PING_ATTEMPTS; attempt += 1) {
    const url = `${SPEED_TEST_ORIGIN}/__down?bytes=0&cache=${Date.now()}-${attempt}`;
    const startedAt = performance.now();
    const response = await fetch(url, { cache: "no-store", signal });
    if (!response.ok) {
      throw new Error(`The latency check failed (HTTP ${response.status}).`);
    }
    await response.arrayBuffer();
    samples.push(performance.now() - startedAt);
  }

  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

async function measureDownload(signal) {
  const startedAt = performance.now();
  const url = `${SPEED_TEST_ORIGIN}/__down?bytes=${DOWNLOAD_BYTES}&cache=${Date.now()}`;
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) {
    throw new Error(`The download check failed (HTTP ${response.status}).`);
  }
  if (!response.body) {
    throw new Error("This browser does not support streaming the download test.");
  }

  const reader = response.body.getReader();
  let bytesReceived = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytesReceived += value.byteLength;
    const elapsed = (performance.now() - startedAt) / 1000;
    const liveMbps = (bytesReceived * 8) / (elapsed * 1_000_000);
    setDial(formatSpeed(liveMbps), "Mbps", "DOWNLOADING");
  }

  const elapsedSeconds = (performance.now() - startedAt) / 1000;
  if (bytesReceived === 0 || elapsedSeconds <= 0) {
    throw new Error("The download check returned no measurable data.");
  }
  return (bytesReceived * 8) / (elapsedSeconds * 1_000_000);
}

async function measureUpload(signal) {
  const payload = new Blob([new Uint8Array(UPLOAD_BYTES)], { type: "application/octet-stream" });
  const startedAt = performance.now();
  const response = await fetch(`${SPEED_TEST_ORIGIN}/__up?cache=${Date.now()}`, {
    method: "POST",
    body: payload,
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new Error(`The upload check failed (HTTP ${response.status}).`);
  }
  await response.arrayBuffer();

  const elapsedSeconds = (performance.now() - startedAt) / 1000;
  if (elapsedSeconds <= 0) {
    throw new Error("The upload check completed too quickly to measure.");
  }
  return (UPLOAD_BYTES * 8) / (elapsedSeconds * 1_000_000);
}

function setBusy(isBusy) {
  elements.startButton.disabled = isBusy;
  elements.cancelButton.hidden = !isBusy;
  elements.buttonLabel.textContent = isBusy ? "Testing connection" : "Test again";
}

async function runTest() {
  if (activeController) return;
  const controller = new AbortController();
  activeController = controller;
  setBusy(true);
  setProgress(0);
  elements.testNote.textContent = "Keep this tab open while the test runs.";
  setStatus("Checking response time…", "active");
  setDial("—", "ms", "MEASURING PING");

  try {
    const ping = await measurePing(controller.signal);
    elements.pingResult.textContent = ping.toFixed(0);
    setProgress(20);

    setStatus("Measuring download speed…", "active");
    const download = await measureDownload(controller.signal);
    elements.downloadResult.textContent = formatSpeed(download);
    setDial(formatSpeed(download), "Mbps", "DOWNLOAD SPEED");
    setProgress(65);

    setStatus("Measuring upload speed…", "active");
    setDial("…", "Mbps", "UPLOADING");
    const upload = await measureUpload(controller.signal);
    elements.uploadResult.textContent = formatSpeed(upload);
    setDial(formatSpeed(download), "Mbps", "DOWNLOAD SPEED");
    setProgress(100);
    setStatus("Test complete", "ready");
    elements.testNote.textContent = "Results are estimates and may vary with network conditions.";
  } catch (error) {
    if (error.name === "AbortError") {
      setStatus("Test cancelled", "ready");
      elements.testNote.textContent = "Start a new test whenever you're ready.";
      setDial("—", "Mbps", "TEST CANCELLED");
    } else {
      console.error("Speed test failed:", error);
      setStatus("Could not complete the test", "error");
      elements.testNote.textContent = `${error.message} Check your connection and try again.`;
      setDial("—", "Mbps", "TEST UNAVAILABLE");
    }
  } finally {
    activeController = undefined;
    setBusy(false);
  }
}

elements.startButton.addEventListener("click", runTest);
elements.cancelButton.addEventListener("click", () => activeController?.abort());
