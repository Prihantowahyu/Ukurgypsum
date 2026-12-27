/**
 * UkurPresisi — Main Application Controller
 */
(function () {
  'use strict';

  const PRESETS = {
    gypsum: { label: 'Gypsum 120×240', w: 2400.0, h: 1200.0 },
    tile60: { label: 'Keramik 60×60', w: 600.0, h: 600.0 },
    switch: { label: 'Saklar 8,6×8,6', w: 86.0, h: 86.0 },
    idcard: { label: 'e-KTP / ATM', w: 85.6, h: 53.98 },
    a4: { label: 'Kertas A4', w: 210.0, h: 297.0 },
    custom: { label: 'Kustom', w: 1200.0, h: 600.0 }
  };

  const GYPSUM_SHEET_M2 = 1.2 * 2.4; // 2.88 m² per lembar standar

  const HISTORY_KEY = 'ukurpresisi_history_v1';

  const state = {
    view: 'camera', // 'camera' | 'workspace' | 'ar'
    cameraMode: 'fov', // 'fov' (no card) | 'card' (e-KTP/A4/gypsum)
    fovDeg: 65, // typical rear phone main lens horizontal FOV
    fovDistanceCm: 150,
    calMode: 'card', // 'card' | 'fov' (used by workspace step 2)
    step: 1, // 1 = calibrate, 2 = measure
    unit: 'm', // 'mm' | 'cm' | 'm' | 'in'
    preset: 'gypsum',
    facingMode: 'environment',
    stream: null,
    torchOn: false,
    sourceCanvas: null,
    refQuad: null, // 4 points in sourceCanvas pixel coords
    rectified: null,
    showRectified: true,
    tool: 'auto', // 'auto' | 'ruler'
    sensitivity: 0.5,
    detectedObjects: [],
    selectedObjId: null,
    rulers: [], // { id, p1Mm, p2Mm, label }
    activeRulerDraft: null, // { p1Mm, p2Mm }
    draggingCornerIdx: -1,
    draggingRuler: null, // { id, end: 1|2 }
    pointerDown: false,
    renderTransform: null, // { dx, dy, dw, dh, scale, imgW, imgH }
    toastTimer: null
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const els = {
    viewCamera: $('view-camera'),
    viewWorkspace: $('view-workspace'),
    video: $('camera-video'),
    captureCanvas: $('capture-canvas'),
    levelIndicator: $('level-indicator'),
    levelBubble: $('level-bubble'),
    levelText: $('level-text'),
    btnTorch: $('btn-torch'),
    btnSwitchCam: $('btn-switch-cam'),
    btnShutter: $('btn-shutter'),
    btnUpload: $('btn-upload'),
    btnUploadFallback: $('btn-upload-fallback'),
    btnDemo: $('btn-demo'),
    btnDemoFallback: $('btn-demo-fallback'),
    btnRetryCam: $('btn-retry-cam'),
    cameraFallback: $('camera-fallback'),
    cameraFallbackMsg: $('camera-fallback-msg'),
    fileInput: $('file-input'),

    btnModeAr: $('btn-mode-ar'),
    btnModeFov: $('btn-mode-fov'),
    btnModeCard: $('btn-mode-card'),
    fovDistanceBar: $('fov-distance-bar'),
    fovDistanceRange: $('fov-distance-range'),
    fovDistanceVal: $('fov-distance-val'),
    cardHintPill: $('card-hint-pill'),
    wsFovBar: $('ws-fov-bar'),
    wsFovDistLabel: $('ws-fov-dist-label'),
    wsFovDistSlider: $('ws-fov-dist-slider'),
    btnWsRecalcFov: $('btn-ws-recalc-fov'),

    viewAr: $('view-ar'),
    arOverlay: $('ar-overlay'),
    arStatusPill: $('ar-status-pill'),
    arDistanceVal: $('ar-distance-val'),
    arPointsInfo: $('ar-points-info'),
    btnExitAr: $('btn-exit-ar'),
    btnArUndo: $('btn-ar-undo'),
    btnArClear: $('btn-ar-clear'),
    btnArAddPoint: $('btn-ar-add-point'),

    btnBackCam: $('btn-back-cam'),
    stepPill1: $('step-pill-1'),
    stepPill2: $('step-pill-2'),
    unitSelect: $('unit-select'),
    canvasStage: $('canvas-stage'),
    workCanvas: $('work-canvas'),
    statusBadge: $('status-badge'),
    loupe: $('loupe'),
    loupeCanvas: $('loupe-canvas'),

    panelCalibrate: $('panel-calibrate'),
    panelMeasure: $('panel-measure'),
    customRefRow: $('custom-ref-row'),
    customW: $('custom-w'),
    customH: $('custom-h'),
    calibrateTip: $('calibrate-tip'),
    btnAutoDetectRef: $('btn-autodetect-ref'),
    btnApplyCal: $('btn-apply-calibration'),

    toolAuto: $('tool-auto'),
    toolRuler: $('tool-ruler'),
    btnToggleView: $('btn-toggle-view'),
    autoControls: $('auto-controls'),
    rulerControls: $('ruler-controls'),
    sensitivitySlider: $('sensitivity-slider'),
    btnRerunDetect: $('btn-rerun-detect'),
    btnUndoRuler: $('btn-undo-ruler'),
    resultsStrip: $('results-strip'),
    btnSaveHistory: $('btn-save-history'),
    btnExportPng: $('btn-export-png'),

    modalHistory: $('modal-history'),
    historyList: $('history-list'),
    btnExportCsv: $('btn-export-csv'),
    btnClearHistory: $('btn-clear-history'),
    modalHelp: $('modal-help'),
    toast: $('toast')
  };

  const wctx = els.workCanvas.getContext('2d');
  const lctx = els.loupeCanvas.getContext('2d');

  // ==================== UTILITIES ====================
  function showToast(msg, duration = 2600) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, duration);
  }

  function getRefDims() {
    if (state.preset === 'custom') {
      const w = Math.max(5, parseFloat(els.customW.value) || 85.6);
      const h = Math.max(5, parseFloat(els.customH.value) || 54.0);
      return { label: 'Kustom', w, h };
    }
    return PRESETS[state.preset];
  }

  function formatLen(mm, withUnit = true) {
    if (!Number.isFinite(mm)) return '-';
    let val = mm;
    let dec = 1;
    let u = 'mm';
    if (state.unit === 'cm') {
      val = mm / 10;
      dec = 2;
      u = 'cm';
    } else if (state.unit === 'm') {
      val = mm / 1000;
      dec = 3;
      u = 'm';
    } else if (state.unit === 'in') {
      val = mm / 25.4;
      dec = 2;
      u = 'in';
    }
    return withUnit ? `${val.toFixed(dec)} ${u}` : val.toFixed(dec);
  }

  function formatArea(mm2) {
    if (!Number.isFinite(mm2)) return '-';
    if (state.unit === 'cm') return `${(mm2 / 100).toFixed(1)} cm²`;
    if (state.unit === 'm') return `${(mm2 / 1000000).toFixed(3)} m²`;
    if (state.unit === 'in') return `${(mm2 / 645.16).toFixed(2)} in²`;
    return `${Math.round(mm2)} mm²`;
  }

  function dist2D(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  // ==================== CAMERA ====================
  async function startCamera() {
    stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraFallback('Browser ini tidak mendukung akses kamera langsung (atau butuh HTTPS). Anda tetap bisa unggah foto atau coba foto contoh.');
      return;
    }

    try {
      const constraints = {
        audio: false,
        video: {
          facingMode: { ideal: state.facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      state.stream = stream;
      els.video.srcObject = stream;
      els.cameraFallback.hidden = true;
      await els.video.play();

      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      els.btnTorch.hidden = !caps.torch;
      els.btnSwitchCam.hidden = false;
    } catch (err) {
      let msg = 'Tidak dapat membuka kamera.';
      if (err.name === 'NotAllowedError') {
        msg = 'Izin kamera ditolak. Silakan izinkan kamera di pengaturan browser, atau unggah foto dari galeri.';
      } else if (err.name === 'NotFoundError') {
        msg = 'Kamera tidak ditemukan di perangkat ini. Gunakan tombol Unggah Foto atau Coba Foto Contoh.';
      }
      showCameraFallback(msg);
    }
  }

  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    state.torchOn = false;
    els.btnTorch.classList.remove('active');
  }

  function showCameraFallback(msg) {
    els.cameraFallbackMsg.textContent = msg;
    els.cameraFallback.hidden = false;
  }

  async function toggleTorch() {
    if (!state.stream) return;
    const track = state.stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    try {
      state.torchOn = !state.torchOn;
      await track.applyConstraints({ advanced: [{ torch: state.torchOn }] });
      els.btnTorch.classList.toggle('active', state.torchOn);
    } catch {
      showToast('Senter tidak didukung di perangkat ini.');
    }
  }

  function captureFromVideo() {
    if (!state.stream || !els.video.videoWidth) {
      showToast('Kamera belum siap.');
      return;
    }
    const maxDim = 1600;
    const vw = els.video.videoWidth;
    const vh = els.video.videoHeight;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const c = document.createElement('canvas');
    c.width = Math.round(vw * scale);
    c.height = Math.round(vh * scale);
    c.getContext('2d').drawImage(els.video, 0, 0, c.width, c.height);

    if (state.cameraMode === 'fov') {
      openWorkspaceWithFov(c);
    } else {
      openWorkspaceWithCanvas(c);
    }
  }

  function buildFovRectifiedPlane(sourceCanvas, distanceCm, fovDeg) {
    const imgW = sourceCanvas.width;
    const imgH = sourceCanvas.height;
    const halfFovRad = ((fovDeg * 0.5) * Math.PI) / 180;
    const realWidthMm = 2 * (distanceCm * 10) * Math.tan(halfFovRad);
    const pxPerMm = imgW / realWidthMm;
    const realHeightMm = imgH / pxPerMm;
    const identity = [1 / pxPerMm, 0, 0, 0, 1 / pxPerMm, 0, 0, 0, 1];
    const invIdentity = [pxPerMm, 0, 0, 0, pxPerMm, 0, 0, 0, 1];
    return {
      canvas: sourceCanvas,
      H_srcToMm: identity,
      H_mmToSrc: invIdentity,
      pxPerMm,
      mmPerPx: 1 / pxPerMm,
      nativePxPerMm: pxPerMm,
      mmBounds: { minX: 0, minY: 0, widthMm: realWidthMm, heightMm: realHeightMm },
      refRectMm: { x: -100, y: -100, w: 0, h: 0 }, // no physical card to exclude
      orderedQuad: null,
      tilt: { skew: 0, label: `Tanpa Kartu (Jarak ${distanceCm} cm)`, level: 'warn' }
    };
  }

  function openWorkspaceWithFov(canvas) {
    state.sourceCanvas = canvas;
    state.calMode = 'fov';
    state.refQuad = null;
    state.rectified = buildFovRectifiedPlane(canvas, state.fovDistanceCm, state.fovDeg);
    state.detectedObjects = [];
    state.rulers = [];
    state.selectedObjId = null;
    state.step = 2;
    state.showRectified = true;
    state.tool = 'auto';
    els.wsFovDistSlider.value = String(state.fovDistanceCm);
    els.wsFovDistLabel.textContent = `${state.fovDistanceCm} cm`;

    updateStepUI();
    switchView('workspace');
    runAutoDetectObjects();
    showToast(`Mode Tanpa Kartu aktif (jarak ${state.fovDistanceCm} cm). Sesuaikan jarak jika perlu.`, 3200);
  }

  function updateCameraModeUI() {
    els.btnModeFov.classList.toggle('active', state.cameraMode === 'fov');
    els.btnModeCard.classList.toggle('active', state.cameraMode === 'card');
    els.fovDistanceBar.hidden = state.cameraMode !== 'fov';
    els.cardHintPill.hidden = state.cameraMode !== 'card';
  }

  // Device orientation bubble level indicator
  function initOrientation() {
    if (!window.DeviceOrientationEvent) return;
    window.addEventListener('deviceorientation', (e) => {
      if (state.view !== 'camera') return;
      if (e.beta === null || e.gamma === null) return;
      // Flat phone facing floor: beta ~ 0, gamma ~ 0
      const beta = Math.max(-35, Math.min(35, e.beta));
      const gamma = Math.max(-35, Math.min(35, e.gamma));
      const maxOffset = 22;
      const ox = (gamma / 35) * maxOffset;
      const oy = (beta / 35) * maxOffset;
      els.levelBubble.style.transform = `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`;
      const tiltMag = Math.hypot(beta, gamma);
      const isFlat = tiltMag < 6;
      els.levelIndicator.classList.toggle('flat', isFlat);
      els.levelText.textContent = isFlat ? 'Posisi datar & siap foto!' : `Miring ${tiltMag.toFixed(0)}° — ratakan HP`;
    });
  }

  // ==================== VIEW SWITCHING ====================
  function switchView(viewName) {
    state.view = viewName;
    els.viewCamera.classList.toggle('active', viewName === 'camera');
    els.viewWorkspace.classList.toggle('active', viewName === 'workspace');
    els.viewAr.classList.toggle('active', viewName === 'ar');
    if (viewName === 'camera') {
      startCamera();
    } else if (viewName === 'workspace') {
      stopCamera();
      resizeCanvas();
      render();
    } else {
      stopCamera();
    }
  }

  function openWorkspaceWithCanvas(canvas, initialQuad = null, toastText = null) {
    state.sourceCanvas = canvas;
    state.calMode = 'card';
    state.rectified = null;
    state.detectedObjects = [];
    state.rulers = [];
    state.selectedObjId = null;
    state.step = 1;
    state.showRectified = true;
    state.tool = 'auto';

    if (initialQuad) {
      state.refQuad = initialQuad.map((p) => ({ x: p.x, y: p.y }));
    } else {
      const ref = getRefDims();
      const det = UkurCV.autoDetectReferenceQuad(canvas, ref.w, ref.h);
      state.refQuad = det.quad;
      if (det.autoDetected) {
        toastText = `Kartu acuan terdeteksi otomatis (${Math.round(det.confidence * 100)}%). Periksa sudutnya.`;
      }
    }

    updateStepUI();
    switchView('workspace');
    if (toastText) showToast(toastText, 3000);
  }

  function updateStepUI() {
    const isStep1 = state.step === 1;
    els.panelCalibrate.hidden = !isStep1;
    els.panelMeasure.hidden = isStep1;
    els.stepPill1.classList.toggle('active', isStep1);
    els.stepPill2.classList.toggle('active', !isStep1);
    els.stepPill2.disabled = !state.rectified;

    if (isStep1) {
      updateCalibrationBadge();
    } else {
      const mmRes = state.rectified ? (1 / state.rectified.nativePxPerMm) : 0;
      const tilt = state.rectified ? state.rectified.tilt : { label: '', level: 'good' };
      els.statusBadge.textContent = `Resolusi ~${mmRes.toFixed(2)} mm/px • ${tilt.label}`;
      els.statusBadge.className = `status-badge ${tilt.level}`;
      els.statusBadge.hidden = false;
      els.btnToggleView.textContent = state.showRectified ? 'Tampilan Lurus' : 'Foto Asli';
      els.btnToggleView.classList.toggle('active', state.showRectified);
      els.toolAuto.classList.toggle('active', state.tool === 'auto');
      els.toolRuler.classList.toggle('active', state.tool === 'ruler');
      els.autoControls.hidden = state.tool !== 'auto';
      els.rulerControls.hidden = state.tool !== 'ruler';
      els.wsFovBar.hidden = state.calMode !== 'fov';
      els.btnToggleView.hidden = state.calMode === 'fov';
      els.stepPill1.disabled = state.calMode === 'fov';
      renderResultsStrip();
    }
  }

  function updateCalibrationBadge() {
    if (!state.refQuad) {
      els.statusBadge.hidden = true;
      return;
    }
    const tilt = UkurCV.estimatePerspectiveTilt(UkurCV.orderQuad(state.refQuad));
    els.statusBadge.textContent = `Perspektif: ${tilt.label}`;
    els.statusBadge.className = `status-badge ${tilt.level}`;
    els.statusBadge.hidden = false;
  }

  // ==================== CALIBRATION & DETECTION ====================
  function runAutoDetectRef() {
    if (!state.sourceCanvas) return;
    const ref = getRefDims();
    const det = UkurCV.autoDetectReferenceQuad(state.sourceCanvas, ref.w, ref.h);
    state.refQuad = det.quad;
    updateCalibrationBadge();
    render();
    if (det.autoDetected) {
      showToast(`Acuan ditemukan (${Math.round(det.confidence * 100)}%). Rapikan sudut bila perlu.`);
    } else {
      showToast('Kartu acuan belum jelas. Geser 4 titik biru secara manual.');
    }
  }

  function applyCalibrationAndMeasure() {
    if (!state.sourceCanvas || !state.refQuad) return;
    const ref = getRefDims();
    try {
      const rect = UkurCV.buildRectifiedPlane(state.sourceCanvas, state.refQuad, ref.w, ref.h, 1280);
      state.rectified = rect;
      state.refQuad = rect.orderedQuad;
      state.step = 2;
      state.showRectified = true;
      state.tool = 'auto';
      runAutoDetectObjects();
      updateStepUI();
      render();
      if (state.detectedObjects.length > 0) {
        showToast(`${state.detectedObjects.length} benda berhasil diukur otomatis!`);
      } else {
        showToast('Tidak ada benda terdeteksi. Coba geser slider Sensitivitas atau pakai Penggaris.');
      }
    } catch (err) {
      showToast(err.message || 'Gagal mengkalibrasi gambar.', 3600);
    }
  }

  function runAutoDetectObjects() {
    if (!state.rectified) return;
    const res = UkurCV.autoDetectObjects(state.rectified, {
      sensitivity: state.sensitivity,
      minSizeMm: 8
    });
    state.detectedObjects = res.objects;
    if (state.detectedObjects.length > 0) {
      state.selectedObjId = state.detectedObjects[0].id;
    } else {
      state.selectedObjId = null;
    }
    renderResultsStrip();
    render();
  }

  // ==================== CANVAS COORDINATE MAPPING ====================
  function resizeCanvas() {
    const rect = els.canvasStage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    els.workCanvas.width = Math.round(w * dpr);
    els.workCanvas.height = Math.round(h * dpr);
    els.workCanvas.style.width = `${w}px`;
    els.workCanvas.style.height = `${h}px`;
    wctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getActiveImageCanvas() {
    if (state.step === 2 && state.showRectified && state.rectified) {
      return state.rectified.canvas;
    }
    return state.sourceCanvas;
  }

  function computeFitTransform(imgW, imgH, viewW, viewH, pad = 16) {
    const availW = Math.max(1, viewW - pad * 2);
    const availH = Math.max(1, viewH - pad * 2);
    const scale = Math.min(availW / imgW, availH / imgH);
    const dw = imgW * scale;
    const dh = imgH * scale;
    const dx = (viewW - dw) * 0.5;
    const dy = (viewH - dh) * 0.5;
    return { dx, dy, dw, dh, scale, imgW, imgH };
  }

  function imgToScreen(pt, tf = state.renderTransform) {
    return { x: tf.dx + pt.x * tf.scale, y: tf.dy + pt.y * tf.scale };
  }

  function screenToImg(pt, tf = state.renderTransform) {
    return {
      x: (pt.x - tf.dx) / tf.scale,
      y: (pt.y - tf.dy) / tf.scale
    };
  }

  function mmToScreen(mmPt, tf = state.renderTransform) {
    if (!state.rectified) return { x: 0, y: 0 };
    if (state.showRectified) {
      const rx = (mmPt.x - state.rectified.mmBounds.minX) * state.rectified.pxPerMm;
      const ry = (mmPt.y - state.rectified.mmBounds.minY) * state.rectified.pxPerMm;
      return imgToScreen({ x: rx, y: ry }, tf);
    }
    const srcPt = UkurCV.applyHomography(state.rectified.H_mmToSrc, mmPt.x, mmPt.y);
    return imgToScreen(srcPt, tf);
  }

  function screenToMm(scrPt, tf = state.renderTransform) {
    if (!state.rectified) return { x: 0, y: 0 };
    const ip = screenToImg(scrPt, tf);
    if (state.showRectified) {
      return {
        x: state.rectified.mmBounds.minX + ip.x / state.rectified.pxPerMm,
        y: state.rectified.mmBounds.minY + ip.y / state.rectified.pxPerMm
      };
    }
    return UkurCV.applyHomography(state.rectified.H_srcToMm, ip.x, ip.y);
  }

  // ==================== RENDERING ====================
  function render() {
    const viewW = els.workCanvas.clientWidth;
    const viewH = els.workCanvas.clientHeight;
    if (!viewW || !viewH) return;

    wctx.clearRect(0, 0, viewW, viewH);
    const activeCanvas = getActiveImageCanvas();
    if (!activeCanvas) return;

    const tf = computeFitTransform(activeCanvas.width, activeCanvas.height, viewW, viewH, 16);
    state.renderTransform = tf;

    wctx.drawImage(activeCanvas, tf.dx, tf.dy, tf.dw, tf.dh);

    if (state.step === 1 && state.refQuad) {
      drawCalibrationOverlay(wctx, tf);
    } else if (state.step === 2 && state.rectified) {
      drawMeasurementsOverlay(wctx, tf, mmToScreen);
    }
  }

  function drawCalibrationOverlay(ctx, tf) {
    const quadScr = state.refQuad.map((p) => imgToScreen(p, tf));

    // Dim outside area
    ctx.save();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.48)';
    ctx.beginPath();
    ctx.rect(tf.dx, tf.dy, tf.dw, tf.dh);
    quadScr.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill('evenodd');

    // Outline
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    quadScr.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();

    // Subtle edge labels showing reference dimensions
    const ref = getRefDims();
    const orient = UkurCV.resolveRefOrientation(UkurCV.orderQuad(state.refQuad), ref.w, ref.h);
    const midTop = { x: (quadScr[0].x + quadScr[1].x) * 0.5, y: (quadScr[0].y + quadScr[1].y) * 0.5 };
    const midRight = { x: (quadScr[1].x + quadScr[2].x) * 0.5, y: (quadScr[1].y + quadScr[2].y) * 0.5 };
    drawPill(ctx, midTop.x, midTop.y - 14, formatLen(orient.widthMm), '#0284c7', '#ffffff');
    drawPill(ctx, midRight.x + 28, midRight.y, formatLen(orient.heightMm), '#0284c7', '#ffffff');

    // Handles
    const labels = ['1', '2', '3', '4'];
    quadScr.forEach((p, idx) => {
      const isDrag = idx === state.draggingCornerIdx;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isDrag ? 20 : 14, 0, Math.PI * 2);
      ctx.fillStyle = isDrag ? 'rgba(45, 212, 191, 0.35)' : 'rgba(56, 189, 248, 0.25)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, isDrag ? 10 : 8, 0, Math.PI * 2);
      ctx.fillStyle = isDrag ? '#2dd4bf' : '#38bdf8';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#04121b';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[idx], p.x, p.y + 0.5);
    });
    ctx.restore();
  }

  function drawMeasurementsOverlay(ctx, tf, projectFn, isExport = false) {
    const r = state.rectified.refRectMm;
    ctx.save();

    if (state.calMode === 'card' && r.w > 0 && r.h > 0) {
      // Reference card outline (dashed blue)
      const refCornersMm = [
        { x: r.x, y: r.y },
        { x: r.x + r.w, y: r.y },
        { x: r.x + r.w, y: r.y + r.h },
        { x: r.x, y: r.y + r.h }
      ];
      const refScr = refCornersMm.map((p) => projectFn(p, tf));
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = isExport ? 3 : 2;
      ctx.beginPath();
      refScr.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      const refCenter = projectFn({ x: r.x + r.w * 0.5, y: r.y + r.h * 0.5 }, tf);
      drawPill(ctx, refCenter.x, refCenter.y, `Acuan ${formatLen(r.w, false)}×${formatLen(r.h)}`, 'rgba(14, 165, 233, 0.85)', '#ffffff', isExport ? 1.25 : 0.9);
    }

    // Auto-detected objects
    for (const obj of state.detectedObjects) {
      const selected = obj.id === state.selectedObjId && !isExport;
      const cs = obj.cornersMm.map((p) => projectFn(p, tf));

      ctx.beginPath();
      cs.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = selected ? 'rgba(45, 212, 191, 0.16)' : 'rgba(45, 212, 191, 0.08)';
      ctx.fill();
      ctx.strokeStyle = selected ? '#2dd4bf' : 'rgba(45, 212, 191, 0.85)';
      ctx.lineWidth = selected ? 3 : isExport ? 3 : 2;
      ctx.stroke();

      // Side dimension callouts (edge 0-1 = length, edge 1-2 = width)
      const midL = { x: (cs[0].x + cs[1].x) * 0.5, y: (cs[0].y + cs[1].y) * 0.5 };
      const midW = { x: (cs[1].x + cs[2].x) * 0.5, y: (cs[1].y + cs[2].y) * 0.5 };
      const center = projectFn(obj.centroidMm, tf);

      if (obj.isCircle) {
        drawPill(ctx, center.x, center.y, `Ø ${formatLen(obj.diameterMm)}`, selected ? '#0d9488' : '#0f172a', '#5eead4', isExport ? 1.3 : 1);
      } else {
        drawPill(ctx, midL.x, midL.y, formatLen(obj.lengthMm), '#0f172a', '#2dd4bf', isExport ? 1.2 : 0.92);
        drawPill(ctx, midW.x, midW.y, formatLen(obj.widthMm), '#0f172a', '#38bdf8', isExport ? 1.2 : 0.92);
        if (selected || isExport) {
          drawPill(ctx, center.x, center.y, obj.label, selected ? '#14b8a6' : 'rgba(15,23,42,0.85)', selected ? '#042f2e' : '#f8fafc', isExport ? 1.15 : 0.88);
        }
      }
    }

    // Manual ruler lines
    const allRulers = state.activeRulerDraft
      ? [...state.rulers, { ...state.activeRulerDraft, id: 'draft', draft: true }]
      : state.rulers;

    for (const rl of allRulers) {
      const a = projectFn(rl.p1Mm, tf);
      const b = projectFn(rl.p2Mm, tf);
      const dMm = dist2D(rl.p1Mm, rl.p2Mm);

      ctx.strokeStyle = rl.draft ? '#fbbf24' : '#f97316';
      ctx.lineWidth = isExport ? 4 : 3;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // Endpoint ticks
      [a, b].forEach((pt) => {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isExport ? 7 : 6, 0, Math.PI * 2);
        ctx.fillStyle = rl.draft ? '#fde047' : '#fb923c';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
      });

      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      drawPill(ctx, mx, my - 16, formatLen(dMm), '#7c2d12', '#ffedd5', isExport ? 1.3 : 1);
    }

    ctx.restore();
  }

  function drawPill(ctx, x, y, text, bg, fg, scale = 1) {
    ctx.save();
    const fontSize = Math.round(12 * scale);
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
    const metrics = ctx.measureText(text);
    const px = 8 * scale;
    const py = 4 * scale;
    const w = metrics.width + px * 2;
    const h = fontSize + py * 2;
    const r = h * 0.5;

    ctx.fillStyle = bg;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x - w * 0.5, y - h * 0.5, w, h, r);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  function updateLoupe(screenPt) {
    const activeCanvas = getActiveImageCanvas();
    if (!activeCanvas || !state.renderTransform) return;

    const ip = screenToImg(screenPt);
    const stageW = els.canvasStage.clientWidth;
    const loupeSize = 136;
    const zoom = 2.6;
    const sampleRadius = loupeSize / (2 * zoom * state.renderTransform.scale);

    lctx.fillStyle = '#05080f';
    lctx.fillRect(0, 0, loupeSize, loupeSize);
    lctx.imageSmoothingEnabled = true;
    lctx.drawImage(
      activeCanvas,
      ip.x - sampleRadius,
      ip.y - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      0,
      0,
      loupeSize,
      loupeSize
    );

    // Position loupe comfortably above finger
    let lx = screenPt.x - loupeSize * 0.5;
    let ly = screenPt.y - loupeSize - 34;
    if (ly < 8) ly = screenPt.y + 34;
    lx = Math.max(8, Math.min(stageW - loupeSize - 8, lx));
    els.loupe.style.left = `${lx}px`;
    els.loupe.style.top = `${ly}px`;
    els.loupe.hidden = false;
  }

  function hideLoupe() {
    els.loupe.hidden = true;
  }

  // ==================== POINTER INTERACTIONS ====================
  function getCanvasPointer(e) {
    const rect = els.workCanvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }

  function onPointerDown(e) {
    if (state.view !== 'workspace' || !state.renderTransform) return;
    e.preventDefault();
    const pt = getCanvasPointer(e);
    state.pointerDown = true;

    if (state.step === 1 && state.refQuad) {
      // Hit-test 4 calibration handles
      let hit = -1;
      let bestD = 34;
      state.refQuad.forEach((p, idx) => {
        const sp = imgToScreen(p);
        const d = dist2D(sp, pt);
        if (d < bestD) {
          bestD = d;
          hit = idx;
        }
      });
      if (hit >= 0) {
        state.draggingCornerIdx = hit;
        els.workCanvas.setPointerCapture(e.pointerId);
        updateLoupe(pt);
        render();
      }
      return;
    }

    if (state.step === 2 && state.rectified) {
      if (state.tool === 'ruler') {
        // Check existing ruler endpoints first for fine-tuning
        for (const rl of state.rulers) {
          const a = mmToScreen(rl.p1Mm);
          const b = mmToScreen(rl.p2Mm);
          if (dist2D(a, pt) < 26) {
            state.draggingRuler = { id: rl.id, end: 1 };
            els.workCanvas.setPointerCapture(e.pointerId);
            updateLoupe(pt);
            return;
          }
          if (dist2D(b, pt) < 26) {
            state.draggingRuler = { id: rl.id, end: 2 };
            els.workCanvas.setPointerCapture(e.pointerId);
            updateLoupe(pt);
            return;
          }
        }
        const mm = screenToMm(pt);
        state.activeRulerDraft = { p1Mm: mm, p2Mm: mm };
        els.workCanvas.setPointerCapture(e.pointerId);
        updateLoupe(pt);
        render();
      } else {
        // Auto mode: tap an object to select it
        const mm = screenToMm(pt);
        let picked = null;
        let minD = Infinity;
        for (const obj of state.detectedObjects) {
          const d = dist2D(obj.centroidMm, mm);
          if (d < Math.max(obj.lengthMm, obj.widthMm) * 0.65 && d < minD) {
            minD = d;
            picked = obj;
          }
        }
        if (picked) {
          state.selectedObjId = picked.id;
          renderResultsStrip();
          render();
        }
      }
    }
  }

  function onPointerMove(e) {
    if (!state.pointerDown || !state.renderTransform) return;
    const pt = getCanvasPointer(e);

    if (state.step === 1 && state.draggingCornerIdx >= 0) {
      const ip = screenToImg(pt);
      ip.x = Math.max(0, Math.min(state.sourceCanvas.width, ip.x));
      ip.y = Math.max(0, Math.min(state.sourceCanvas.height, ip.y));
      state.refQuad[state.draggingCornerIdx] = ip;
      updateCalibrationBadge();
      updateLoupe(pt);
      render();
      return;
    }

    if (state.step === 2 && state.tool === 'ruler') {
      const mm = screenToMm(pt);
      if (state.draggingRuler) {
        const target = state.rulers.find((r) => r.id === state.draggingRuler.id);
        if (target) {
          if (state.draggingRuler.end === 1) target.p1Mm = mm;
          else target.p2Mm = mm;
          updateLoupe(pt);
          renderResultsStrip();
          render();
        }
      } else if (state.activeRulerDraft) {
        state.activeRulerDraft.p2Mm = mm;
        updateLoupe(pt);
        render();
      }
    }
  }

  function onPointerUp() {
    state.pointerDown = false;
    state.draggingCornerIdx = -1;
    state.draggingRuler = null;
    hideLoupe();

    if (state.activeRulerDraft) {
      const d = dist2D(state.activeRulerDraft.p1Mm, state.activeRulerDraft.p2Mm);
      if (d >= 1.5) {
        state.rulers.push({
          id: `r-${Date.now()}`,
          label: `Garis #${state.rulers.length + 1}`,
          p1Mm: state.activeRulerDraft.p1Mm,
          p2Mm: state.activeRulerDraft.p2Mm
        });
        renderResultsStrip();
      }
      state.activeRulerDraft = null;
    }
    render();
  }

  // ==================== RESULTS STRIP ====================
  function renderResultsStrip() {
    const strip = els.resultsStrip;
    strip.innerHTML = '';

    const items = [];
    for (const obj of state.detectedObjects) {
      const areaM2 = obj.areaMm2 / 1000000;
      const sheets = areaM2 >= 0.3 ? Math.ceil(areaM2 / GYPSUM_SHEET_M2) : 0;
      items.push({
        type: 'obj',
        id: obj.id,
        title: obj.label,
        main: obj.isCircle
          ? `Ø ${formatLen(obj.diameterMm)}`
          : `${formatLen(obj.lengthMm, false)} × ${formatLen(obj.widthMm)}`,
        sub: sheets > 0 ? `${formatArea(obj.areaMm2)} (~${sheets} lbr gypsum)` : `Luas ${formatArea(obj.areaMm2)}`,
        selected: obj.id === state.selectedObjId
      });
    }
    for (const rl of state.rulers) {
      const d = dist2D(rl.p1Mm, rl.p2Mm);
      items.push({
        type: 'ruler',
        id: rl.id,
        title: rl.label,
        main: formatLen(d),
        sub: 'Garis Manual',
        selected: false
      });
    }

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'result-empty';
      empty.textContent = state.tool === 'auto'
        ? 'Belum ada benda terdeteksi. Atur sensitivitas atau gunakan Penggaris.'
        : 'Belum ada garis penggaris. Seret di gambar untuk mengukur.';
      strip.appendChild(empty);
      return;
    }

    for (const item of items) {
      const chip = document.createElement('div');
      chip.className = `result-chip${item.selected ? ' selected' : ''}`;
      chip.innerHTML = `
        <div class="rc-title"><span>${item.title}</span></div>
        <div class="rc-main">${item.main}</div>
        <div class="rc-sub">${item.sub}</div>
      `;
      chip.addEventListener('click', () => {
        if (item.type === 'obj') {
          state.selectedObjId = item.id;
          renderResultsStrip();
          render();
        }
      });
      strip.appendChild(chip);
    }
  }

  // ==================== EXPORT & HISTORY ====================
  function buildAnnotatedExportCanvas() {
    if (!state.rectified) return null;
    const base = state.showRectified ? state.rectified.canvas : state.sourceCanvas;
    const out = document.createElement('canvas');
    out.width = base.width;
    out.height = base.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(base, 0, 0);

    const tf = { dx: 0, dy: 0, dw: out.width, dh: out.height, scale: 1 };
    const projectExport = (mmPt) => {
      if (state.showRectified) {
        return {
          x: (mmPt.x - state.rectified.mmBounds.minX) * state.rectified.pxPerMm,
          y: (mmPt.y - state.rectified.mmBounds.minY) * state.rectified.pxPerMm
        };
      }
      return UkurCV.applyHomography(state.rectified.H_mmToSrc, mmPt.x, mmPt.y);
    };

    drawMeasurementsOverlay(ctx, tf, projectExport, true);

    // Watermark timestamp footer bar
    ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
    ctx.fillRect(0, out.height - 34, out.width, 34);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ref = getRefDims();
    const calText = state.calMode === 'fov'
      ? `Tanpa Kartu (Jarak ${state.fovDistanceCm} cm, FOV ${state.fovDeg}°)`
      : `Acuan: ${ref.label} (${ref.w}×${ref.h} mm)`;
    ctx.fillText(`UkurPresisi • ${calText} • ${new Date().toLocaleString('id-ID')}`, 14, out.height - 17);

    return out;
  }

  function exportPNG() {
    const out = buildAnnotatedExportCanvas();
    if (!out) return;
    const link = document.createElement('a');
    link.download = `ukurpresisi-${Date.now()}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
    showToast('Gambar hasil pengukuran berhasil diunduh.');
  }

  function loadHistory() {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function saveHistoryItem() {
    if (!state.rectified) return;
    if (state.detectedObjects.length === 0 && state.rulers.length === 0) {
      showToast('Belum ada hasil ukur untuk disimpan.');
      return;
    }

    const out = buildAnnotatedExportCanvas();
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 160;
    thumbCanvas.height = 160;
    const tctx = thumbCanvas.getContext('2d');
    const sc = Math.max(160 / out.width, 160 / out.height);
    const sw = out.width * sc;
    const sh = out.height * sc;
    tctx.drawImage(out, (160 - sw) * 0.5, (160 - sh) * 0.5, sw, sh);

    const summary = state.detectedObjects.map((o) =>
      o.isCircle
        ? { label: o.label, type: 'Lingkaran', lengthMm: +o.diameterMm.toFixed(1), widthMm: +o.diameterMm.toFixed(1), areaMm2: +o.areaMm2.toFixed(1) }
        : { label: o.label, type: 'Benda', lengthMm: +o.lengthMm.toFixed(1), widthMm: +o.widthMm.toFixed(1), areaMm2: +o.areaMm2.toFixed(1) }
    );
    state.rulers.forEach((r) => {
      summary.push({
        label: r.label,
        type: 'Penggaris',
        lengthMm: +dist2D(r.p1Mm, r.p2Mm).toFixed(1),
        widthMm: 0,
        areaMm2: 0
      });
    });

    const history = loadHistory();
    history.unshift({
      id: `h-${Date.now()}`,
      timestamp: new Date().toISOString(),
      refLabel: getRefDims().label,
      thumb: thumbCanvas.toDataURL('image/jpeg', 0.7),
      items: summary
    });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 30)));
    showToast('Hasil pengukuran disimpan ke riwayat!');
  }

  function renderHistoryModal() {
    const list = els.historyList;
    const history = loadHistory();
    list.innerHTML = '';

    if (history.length === 0) {
      list.innerHTML = '<div class="result-empty" style="text-align:center;padding:24px 0;">Belum ada riwayat tersimpan.</div>';
      return;
    }

    for (const h of history) {
      const el = document.createElement('div');
      el.className = 'history-item';
      const detailText = h.items
        .map((it) =>
          it.type === 'Penggaris'
            ? `${it.label}: ${(it.lengthMm / 10).toFixed(2)} cm`
            : `${it.label}: ${(it.lengthMm / 10).toFixed(2)}×${(it.widthMm / 10).toFixed(2)} cm`
        )
        .join(' • ');

      el.innerHTML = `
        <img class="history-thumb" src="${h.thumb}" alt="">
        <div class="history-info">
          <div class="history-date">${new Date(h.timestamp).toLocaleString('id-ID')} • ${h.refLabel}</div>
          <div class="history-summary">${h.items.length} Pengukuran</div>
          <div class="history-detail">${detailText}</div>
        </div>
        <button class="icon-btn" title="Hapus" data-del="${h.id}">✕</button>
      `;
      el.querySelector('[data-del]').addEventListener('click', () => {
        const next = loadHistory().filter((x) => x.id !== h.id);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        renderHistoryModal();
      });
      list.appendChild(el);
    }
  }

  function exportHistoryCsv() {
    const history = loadHistory();
    if (!history.length) {
      showToast('Riwayat masih kosong.');
      return;
    }
    const rows = [['Waktu', 'Acuan', 'Label', 'Tipe', 'Panjang (mm)', 'Lebar (mm)', 'Luas (mm2)']];
    for (const h of history) {
      for (const it of h.items) {
        rows.push([
          new Date(h.timestamp).toLocaleString('id-ID'),
          h.refLabel,
          it.label,
          it.type,
          it.lengthMm,
          it.widthMm,
          it.areaMm2
        ]);
      }
    }
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.download = `riwayat-ukurpresisi-${Date.now()}.csv`;
    link.href = URL.createObjectURL(blob);
    link.click();
    showToast('File CSV berhasil diekspor.');
  }

  // ==================== FILE UPLOAD & DEMO ====================
  function handleFileUpload(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1600;
        const sc = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * sc);
        c.height = Math.round(img.height * sc);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        openWorkspaceWithCanvas(c);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function loadDemoScene() {
    state.preset = 'idcard';
    document.querySelectorAll('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === 'idcard');
    });
    els.customRefRow.hidden = true;
    const demo = UkurCV.generateDemoScene();
    openWorkspaceWithCanvas(
      demo.canvas,
      demo.trueRefQuad,
      'Foto contoh dimuat (kartu e-KTP 85,6×54,0 mm). Tekan "Luruskan & Ukur"!'
    );
  }

  // ==================== WEBXR AR DIRECT (NO REFERENCE CARD) ====================
  const arState = {
    session: null,
    refSpace: null,
    hitTestSource: null,
    latestHitPose: null,
    points: [] // array of { x, y, z } in meters
  };

  async function detectArSupport() {
    if (!navigator.xr || !navigator.xr.isSessionSupported) return;
    try {
      const ok = await navigator.xr.isSessionSupported('immersive-ar');
      els.btnModeAr.hidden = !ok;
    } catch {
      els.btnModeAr.hidden = true;
    }
  }

  function arDist3(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }

  function computeArPolygonArea(pts) {
    if (pts.length < 3) return 0;
    // Project onto best-fit horizontal/vertical axes using cross-product magnitude sum
    const p0 = pts[0];
    let sx = 0, sy = 0, sz = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const ax = pts[i].x - p0.x, ay = pts[i].y - p0.y, az = pts[i].z - p0.z;
      const bx = pts[i + 1].x - p0.x, by = pts[i + 1].y - p0.y, bz = pts[i + 1].z - p0.z;
      sx += ay * bz - az * by;
      sy += az * bx - ax * bz;
      sz += ax * by - ay * bx;
    }
    return 0.5 * Math.hypot(sx, sy, sz);
  }

  function formatDistanceCmLabel(cm) {
    if (cm >= 100) return `${cm} cm (${(cm / 100).toFixed(2)} m)`;
    return `${cm} cm`;
  }

  function updateArReadout() {
    const pts = arState.points;
    let totalM = 0;
    for (let i = 1; i < pts.length; i++) {
      totalM += arDist3(pts[i - 1], pts[i]);
    }
    let liveM = 0;
    if (pts.length > 0 && arState.latestHitPose) {
      liveM = arDist3(pts[pts.length - 1], arState.latestHitPose);
    }
    const displayM = pts.length === 0 ? 0 : (arState.latestHitPose ? liveM : totalM);
    els.arDistanceVal.textContent = formatLen(displayM * 1000);

    const areaM2 = computeArPolygonArea(pts);
    if (pts.length >= 3) {
      const sheets = Math.max(1, Math.ceil(areaM2 / GYPSUM_SHEET_M2));
      els.arPointsInfo.textContent = `${pts.length} titik • Total ${formatLen(totalM * 1000)} • Luas ${areaM2.toFixed(2)} m² (~${sheets} lbr)`;
    } else if (pts.length === 2) {
      els.arPointsInfo.textContent = `2 titik • Panjang ${formatLen(totalM * 1000)}`;
    } else {
      els.arPointsInfo.textContent = `${pts.length} titik • Tandai minimal 2 titik`;
    }
  }

  async function startArSession() {
    if (!navigator.xr) {
      showToast('AR langsung membutuhkan Chrome Android dengan dukungan ARCore.');
      return;
    }
    try {
      stopCamera();
      const session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['hit-test', 'local-floor'],
        optionalFeatures: ['dom-overlay'],
        domOverlay: { root: els.arOverlay }
      });
      arState.session = session;
      arState.points = [];
      arState.latestHitPose = null;
      switchView('ar');

      const glCanvas = document.createElement('canvas');
      const gl = glCanvas.getContext('webgl', { xrCompatible: true });
      await session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });

      const refSpace = await session.requestReferenceSpace('local-floor');
      const viewerSpace = await session.requestReferenceSpace('viewer');
      const hitTestSource = await session.requestHitTestSource({ space: viewerSpace });
      arState.refSpace = refSpace;
      arState.hitTestSource = hitTestSource;

      session.addEventListener('end', () => {
        arState.session = null;
        arState.hitTestSource = null;
        switchView('camera');
      });

      const onXrFrame = (time, frame) => {
        if (!arState.session) return;
        const hits = frame.getHitTestResults(arState.hitTestSource);
        if (hits.length > 0) {
          const pose = hits[0].getPose(arState.refSpace);
          if (pose) {
            const p = pose.transform.position;
            arState.latestHitPose = { x: p.x, y: p.y, z: p.z };
            els.arStatusPill.textContent = 'Bidang terkunci — siap tandai titik';
            els.arStatusPill.className = 'status-badge good';
          }
        } else {
          arState.latestHitPose = null;
          els.arStatusPill.textContent = 'Gerakkan HP pelan mencari bidang...';
          els.arStatusPill.className = 'status-badge warn';
        }
        updateArReadout();
        session.requestAnimationFrame(onXrFrame);
      };
      session.requestAnimationFrame(onXrFrame);
    } catch (err) {
      showToast('AR langsung tidak tersedia di perangkat/browser ini. Gunakan mode Tanpa Kartu (FOV).', 3400);
      switchView('camera');
    }
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    els.btnModeAr.addEventListener('click', startArSession);
    els.btnModeFov.addEventListener('click', () => {
      state.cameraMode = 'fov';
      updateCameraModeUI();
    });
    els.btnModeCard.addEventListener('click', () => {
      state.cameraMode = 'card';
      updateCameraModeUI();
    });
    els.fovDistanceRange.addEventListener('input', (e) => {
      state.fovDistanceCm = Number(e.target.value);
      els.fovDistanceVal.textContent = formatDistanceCmLabel(state.fovDistanceCm);
    });
    els.wsFovDistSlider.addEventListener('input', (e) => {
      state.fovDistanceCm = Number(e.target.value);
      els.wsFovDistLabel.textContent = formatDistanceCmLabel(state.fovDistanceCm);
    });
    els.btnWsRecalcFov.addEventListener('click', () => {
      if (!state.sourceCanvas || state.calMode !== 'fov') return;
      state.rectified = buildFovRectifiedPlane(state.sourceCanvas, state.fovDistanceCm, state.fovDeg);
      updateStepUI();
      runAutoDetectObjects();
      showToast(`Skala diperbarui ke jarak ${state.fovDistanceCm} cm.`);
    });

    els.btnExitAr.addEventListener('click', () => {
      if (arState.session) arState.session.end();
      else switchView('camera');
    });
    els.btnArAddPoint.addEventListener('click', () => {
      if (!arState.latestHitPose) {
        showToast('Arahkan ke bidang sampai status terkunci hijau.');
        return;
      }
      arState.points.push({ ...arState.latestHitPose });
      updateArReadout();
    });
    els.btnArUndo.addEventListener('click', () => {
      arState.points.pop();
      updateArReadout();
    });
    els.btnArClear.addEventListener('click', () => {
      arState.points = [];
      updateArReadout();
    });
    els.btnShutter.addEventListener('click', captureFromVideo);
    els.btnTorch.addEventListener('click', toggleTorch);
    els.btnSwitchCam.addEventListener('click', () => {
      state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
      startCamera();
    });
    els.btnRetryCam.addEventListener('click', startCamera);

    els.btnUpload.addEventListener('click', () => els.fileInput.click());
    els.btnUploadFallback.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', (e) => {
      handleFileUpload(e.target.files[0]);
      e.target.value = '';
    });

    els.btnDemo.addEventListener('click', loadDemoScene);
    els.btnDemoFallback.addEventListener('click', loadDemoScene);

    els.btnBackCam.addEventListener('click', () => switchView('camera'));
    els.stepPill1.addEventListener('click', () => {
      state.step = 1;
      updateStepUI();
      render();
    });
    els.stepPill2.addEventListener('click', () => {
      if (!state.rectified) return;
      state.step = 2;
      updateStepUI();
      render();
    });

    els.unitSelect.addEventListener('change', (e) => {
      state.unit = e.target.value;
      renderResultsStrip();
      render();
    });

    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.preset = btn.dataset.preset;
        document.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('active', b === btn));
        els.customRefRow.hidden = state.preset !== 'custom';
        render();
      });
    });

    [els.customW, els.customH].forEach((inp) => {
      inp.addEventListener('input', () => render());
    });

    els.btnAutoDetectRef.addEventListener('click', runAutoDetectRef);
    els.btnApplyCal.addEventListener('click', applyCalibrationAndMeasure);

    els.toolAuto.addEventListener('click', () => {
      state.tool = 'auto';
      updateStepUI();
      render();
    });
    els.toolRuler.addEventListener('click', () => {
      state.tool = 'ruler';
      updateStepUI();
      render();
    });
    els.btnToggleView.addEventListener('click', () => {
      state.showRectified = !state.showRectified;
      updateStepUI();
      render();
    });

    els.sensitivitySlider.addEventListener('input', (e) => {
      state.sensitivity = Number(e.target.value) / 100;
    });
    els.sensitivitySlider.addEventListener('change', () => runAutoDetectObjects());
    els.btnRerunDetect.addEventListener('click', () => runAutoDetectObjects());
    els.btnUndoRuler.addEventListener('click', () => {
      state.rulers.pop();
      renderResultsStrip();
      render();
    });

    els.btnSaveHistory.addEventListener('click', saveHistoryItem);
    els.btnExportPng.addEventListener('click', exportPNG);

    // Modals
    $('btn-open-history-cam').addEventListener('click', () => {
      renderHistoryModal();
      els.modalHistory.hidden = false;
    });
    $('btn-open-history-ws').addEventListener('click', () => {
      renderHistoryModal();
      els.modalHistory.hidden = false;
    });
    $('btn-open-help').addEventListener('click', () => {
      els.modalHelp.hidden = false;
    });
    els.btnExportCsv.addEventListener('click', exportHistoryCsv);
    els.btnClearHistory.addEventListener('click', () => {
      localStorage.removeItem(HISTORY_KEY);
      renderHistoryModal();
      showToast('Semua riwayat dihapus.');
    });

    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        $(el.dataset.close).hidden = true;
      });
    });

    // Canvas pointer events
    els.workCanvas.addEventListener('pointerdown', onPointerDown);
    els.workCanvas.addEventListener('pointermove', onPointerMove);
    els.workCanvas.addEventListener('pointerup', onPointerUp);
    els.workCanvas.addEventListener('pointercancel', onPointerUp);

    window.addEventListener('resize', () => {
      if (state.view === 'workspace') {
        resizeCanvas();
        render();
      }
    });
  }

  // Register Service Worker for offline PWA
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  bindEvents();
  updateCameraModeUI();
  detectArSupport();
  initOrientation();
  startCamera();
})();
