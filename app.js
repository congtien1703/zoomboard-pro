import { ACCENT_HEX, SOCIAL_ICONS, PAGE_WIREFRAMES, PALETTE_ITEMS } from './templates.js?v=20261227n';
import { runFunnelSimulation, parseSmartNumber, formatNumber, formatMoney } from './simulator.js?v=20261227n';

// =========================================================
// CLIENT-ONLY LOCAL SESSION (100% BROWSER STORAGE, ZERO SERVER)
// =========================================================
function getOrCreateClientId() {
  const KEY = 'zbp_client_id';
  try {
    let cid = localStorage.getItem(KEY);
    if (!cid) {
      cid = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(KEY, cid);
    }
    return cid;
  } catch {
    return 'local_guest';
  }
}

const CLIENT_ID = getOrCreateClientId();
const AUTOSAVE_KEY = `zbp_${CLIENT_ID}_autosave`;
const LESSONS_KEY = `zbp_${CLIENT_ID}_projects`;

const state = {
  theme: 'white',
  simEnabled: false,
  currency: 'VND',
  title: 'Bài giảng mới',
  nodes: [],
  arrows: [],
  strokes: [],
  pan: { x: 0, y: 0 },
  zoom: 1,
};

let activeProjectId = null;
let activeTool = 'select'; // select | whitebox | text | arrow | pen | highlighter | eraser | laser | pan
let selected = null;       // { type: 'node' | 'arrow' | 'stroke', id: string }
const selectedIds = new Set(); // Multi-select node IDs
let simBaseline = null;    // Snapshot of Scenario A KPIs for A/B comparison
let copiedNodes = [];      // Internal clipboard for Ctrl/Cmd + C / V
let penColor = '#38bdf8';
let penSize = 5;
let spacePressed = false;
let historyStack = [];
let redoStack = [];

// Performance caches (prevent layout thrashing & full DOM rebuilds)
const nodeDataMap = new Map();    // nodeId -> node object (O(1) lookup at 60Hz)
const nodeElMap = new Map();      // nodeId -> HTMLElement
const nodeSizeCache = new Map();  // nodeId -> { w, h }
const arrowDomMap = new Map();    // arrowId -> { arrow, hit, base, flow, badgeWrap }
const nodeArrowsIdx = new Map();  // nodeId -> Set<arrowId>

// DOM refs
const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const stage = $('stage');
const nodesLayer = $('nodesLayer');
const arrowsGroup = $('arrowsGroup');
const guidesGroup = $('guidesGroup');
const arrowLabelsLayer = $('arrowLabelsLayer');
const tempArrow = $('tempArrow');
const drawCanvas = $('drawCanvas');
const drawCtx = drawCanvas.getContext('2d');
const laserCanvas = $('laserCanvas');
const laserCtx = laserCanvas.getContext('2d');

const boardTitleInput = $('boardTitle');
const palette = $('palette');
const paletteList = $('paletteList');
const contextBar = $('contextBar');
const ctxFlowToggle = $('ctxFlowToggle');
const penBar = $('penBar');
const textFormatBar = $('textFormatBar');
const ctxMenu = $('ctxMenu');
const zoomLabel = $('zoomLabel');
const toastEl = $('toast');

const STICKY_PALETTE = {
  amber:  { bg: '#fef9c3', border: '#eab308' },
  cyan:   { bg: '#e0f2fe', border: '#0284c7' },
  pink:   { bg: '#ffe4e6', border: '#e11d48' },
  green:  { bg: '#dcfce7', border: '#16a34a' },
  violet: { bg: '#f3e8ff', border: '#9333ea' },
};

// Synchronized line colors across all 3 corners of a Triangle node
const TRI_LINE_COLORS = ['#0284c7', '#d97706', '#e11d48', '#15803d', '#7c3aed', '#0891b2'];

let activeEditNodeId = null;

// =========================================================
// UTILITIES
// =========================================================
const uid = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const clone = (obj) => JSON.parse(JSON.stringify(obj));

// =========================================================
// SECURITY HELPERS (XSS & PROTOTYPE-POLLUTION GUARDS)
// =========================================================
const VALID_HEX = /^#[0-9a-fA-F]{3,8}$/;
const VALID_IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i;
const VALID_NODE_KINDS = new Set(['white', 'funnel', 'social', 'pyramid', 'shape', 'text', 'image', 'video', 'table', 'waterfall', 'emoji', 'compare', 'mindmap', 'orgchart']);
const ALLOWED_HTML_TAGS = new Set(['B', 'I', 'U', 'S', 'STRONG', 'EM', 'BR', 'DIV', 'P', 'UL', 'OL', 'LI', 'SPAN', 'FONT']);
const ALLOWED_FONT_FAMILIES = new Set([
  "'Be Vietnam Pro', sans-serif",
  "'Lexend', sans-serif",
  "'Montserrat', sans-serif",
  "'Merriweather', serif",
  "'Patrick Hand', cursive",
  "'JetBrains Mono', monospace",
]);

function parseHexRgb(hex, fallback = '#ffffff') {
  const safe = sanitizeColor(hex, fallback);
  const raw = safe === 'transparent' ? fallback.slice(1) : safe.slice(1);
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw.slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return {
    r: Number.isNaN(r) ? 255 : r,
    g: Number.isNaN(g) ? 255 : g,
    b: Number.isNaN(b) ? 255 : b,
  };
}

function getContrastText(hex) {
  const { r, g, b } = parseHexRgb(hex, '#ffffff');
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.54 ? '#ffffff' : '#0f172a';
}

let extraFontsLoaded = false;
function ensureExtraFontsLoaded() {
  if (extraFontsLoaded) return;
  extraFontsLoaded = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=Lexend:wght@400;600;700&family=Merriweather:ital,wght@0,400;0,700;1,400&family=Montserrat:ital,wght@0,500;0,700;1,500&family=Patrick+Hand&display=swap';
  document.head.appendChild(link);
}

function parseVideoEmbedUrl(raw) {
  if (typeof raw !== 'string') return '';
  const url = raw.trim();
  if (!url) return '';

  // YouTube: watch?v=, youtu.be/, shorts/, embed/, live/
  const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (ytMatch) {
    return `https://www.youtube.com/embed/${ytMatch[1]}?rel=0`;
  }

  // Google Drive: /file/d/<ID>/view, open?id=<ID>, uc?id=<ID>
  const gdMatch = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:.*&)?id=)([A-Za-z0-9_-]{10,})/);
  if (gdMatch) {
    return `https://drive.google.com/file/d/${gdMatch[1]}/preview`;
  }

  return '';
}

function compressImageFile(file, onDone) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      onDone(c.toDataURL('image/jpeg', 0.86), w, h);
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(file);
}

function sanitizeColor(val, fallback = '#38bdf8') {
  if (val === 'transparent') return 'transparent';
  return typeof val === 'string' && VALID_HEX.test(val.trim()) ? val.trim() : fallback;
}

function sanitizeRichHtml(rawHtml) {
  if (typeof rawHtml !== 'string' || !rawHtml) return '';
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const walk = (parent) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.remove();
        continue;
      }
      if (!ALLOWED_HTML_TAGS.has(child.tagName)) {
        const txt = doc.createTextNode(child.textContent || '');
        parent.replaceChild(txt, child);
        continue;
      }
      // Strip all attributes except safe color / text-align
      const safeColor = child.getAttribute('color');
      const styleColor = child.style?.color || '';
      const styleAlign = child.style?.textAlign || '';
      for (const attr of Array.from(child.attributes)) {
        child.removeAttribute(attr.name);
      }
      if (safeColor && VALID_HEX.test(safeColor)) child.setAttribute('color', safeColor);
      if (styleColor) child.style.color = styleColor;
      if (['left', 'center', 'right'].includes(styleAlign)) child.style.textAlign = styleAlign;
      walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

function safeJsonParse(raw) {
  return JSON.parse(raw, (key, value) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return undefined;
    return value;
  });
}

function sanitizeMindmapTree(raw, depth = 0) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  const id = typeof safe.id === 'string' && safe.id ? safe.id : uid('mm');
  const text = typeof safe.text === 'string' ? safe.text.slice(0, 140) : (depth === 0 ? 'CHỦ ĐỀ CHÍNH' : 'Nhánh mới');
  const children = depth < 7 && Array.isArray(safe.children)
    ? safe.children.slice(0, 24).map((c) => sanitizeMindmapTree(c, depth + 1))
    : [];
  return { id, text, children };
}

function sanitizeOrgTree(raw, depth = 0) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  const id = typeof safe.id === 'string' && safe.id ? safe.id : uid('org');
  const title = typeof safe.title === 'string' ? safe.title.slice(0, 100) : (depth === 0 ? 'GIÁM ĐỐC' : 'Bộ phận mới');
  const role = typeof safe.role === 'string' ? safe.role.slice(0, 120) : '';
  const children = depth < 7 && Array.isArray(safe.children)
    ? safe.children.slice(0, 20).map((c) => sanitizeOrgTree(c, depth + 1))
    : [];
  return { id, title, role, children };
}

function validateProjectPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const nodes = Array.isArray(parsed.nodes)
    ? parsed.nodes
        .filter((n) => n && typeof n === 'object' && VALID_NODE_KINDS.has(n.kind))
        .map((n) => {
          const clean = {
            ...n,
            id: typeof n.id === 'string' && n.id ? n.id : uid('n'),
            x: Number.isFinite(Number(n.x)) ? Number(n.x) : 100,
            y: Number.isFinite(Number(n.y)) ? Number(n.y) : 100,
            w: Math.max(80, Number.isFinite(Number(n.w)) ? Number(n.w) : 240),
            h: Math.max(40, Number.isFinite(Number(n.h)) ? Number(n.h) : 120),
            customBg: n.customBg ? sanitizeColor(n.customBg, '') : '',
            customBorder: n.customBorder ? sanitizeColor(n.customBorder, '') : '',
            fontFamily: typeof n.fontFamily === 'string' && ALLOWED_FONT_FAMILIES.has(n.fontFamily) ? n.fontFamily : '',
            bodyHtml: n.bodyHtml ? sanitizeRichHtml(n.bodyHtml) : '',
            imageSrc: typeof n.imageSrc === 'string' && VALID_IMAGE_DATA_URL.test(n.imageSrc) ? n.imageSrc : '',
            videoUrl: typeof n.videoUrl === 'string' ? n.videoUrl : '',
            embedUrl: typeof n.embedUrl === 'string' ? parseVideoEmbedUrl(n.embedUrl) : (typeof n.videoUrl === 'string' ? parseVideoEmbedUrl(n.videoUrl) : ''),
          };
          if (clean.kind === 'pyramid') {
            clean.pyramidMode = ['normal', 'reverse', 'hybrid'].includes(n.pyramidMode) ? n.pyramidMode : 'normal';
            clean.tiers = Array.isArray(n.tiers) && n.tiers.length
              ? n.tiers.slice(0, 8).map((t, i) => ({
                  label: typeof t?.label === 'string' ? t.label : `TẦNG ${i + 1}`,
                  sub: typeof t?.sub === 'string' ? t.sub : (typeof t?.stat === 'string' ? t.stat : ''),
                  bg: t?.bg ? sanitizeColor(t.bg, '') : '',
                }))
              : [{ label: 'TẦNG 1', sub: '' }, { label: 'TẦNG 2', sub: '' }, { label: 'TẦNG 3', sub: '' }];
          } else if (clean.kind === 'waterfall') {
            clean.branches = Array.isArray(n.branches) && n.branches.length
              ? n.branches.slice(0, 8).map((b, i) => ({
                  title: typeof b?.title === 'string' ? b.title : `NHÁNH ${i + 1}`,
                  items: Array.isArray(b?.items) ? b.items.slice(0, 12).map((x) => String(x ?? '')) : [],
                }))
              : [{ title: 'NHÁNH 1', items: ['Kênh đăng'] }];
          } else if (clean.kind === 'table' && n.table && typeof n.table === 'object') {
            const rows = Math.min(12, Math.max(1, Number(n.table.rows) || 3));
            const cols = Math.min(10, Math.max(1, Number(n.table.cols) || 3));
            const cellColors = {};
            if (n.table.cellColors && typeof n.table.cellColors === 'object') {
              for (const [k, v] of Object.entries(n.table.cellColors)) {
                const m = /^(\d+),(\d+)$/.exec(k);
                if (m && Number(m[1]) < rows && Number(m[2]) < cols) {
                  const sc = sanitizeColor(v, '');
                  if (sc && sc !== 'transparent') cellColors[k] = sc;
                }
              }
            }
            clean.table = {
              rows,
              cols,
              headerBg: sanitizeColor(n.table.headerBg, '#0f172a'),
              rowHeaderBg: sanitizeColor(n.table.rowHeaderBg, '#f1f5f9'),
              zebraBg: sanitizeColor(n.table.zebraBg, '#f8fafc'),
              cells: Array.from({ length: rows }, (_, r) =>
                Array.from({ length: cols }, (_, c) => String(n.table.cells?.[r]?.[c] ?? ''))
              ),
              cellColors,
            };
          } else if (clean.kind === 'emoji') {
            clean.emoji = typeof n.emoji === 'string' && n.emoji.trim() ? n.emoji.trim().slice(0, 8) : '🔥';
          } else if (clean.kind === 'compare') {
            clean.leftTitle = typeof n.leftTitle === 'string' ? n.leftTitle : '❌ Cách cũ / Sai lầm';
            clean.rightTitle = typeof n.rightTitle === 'string' ? n.rightTitle : '✅ Cách mới / Đúng';
            clean.leftBody = typeof n.leftBody === 'string' ? n.leftBody : '';
            clean.rightBody = typeof n.rightBody === 'string' ? n.rightBody : '';
          } else if (clean.kind === 'mindmap') {
            clean.mindmap = sanitizeMindmapTree(n.mindmap, 0);
          } else if (clean.kind === 'orgchart') {
            clean.orgRoots = Array.isArray(n.orgRoots) && n.orgRoots.length
              ? n.orgRoots.slice(0, 6).map((r) => sanitizeOrgTree(r, 0))
              : [sanitizeOrgTree(null, 0)];
          }
          return clean;
        })
    : [];
  const arrows = Array.isArray(parsed.arrows)
    ? parsed.arrows
        .filter((a) => a && typeof a === 'object' && typeof a.from === 'string' && typeof a.to === 'string')
        .map((a) => ({
          ...a,
          id: typeof a.id === 'string' && a.id ? a.id : uid('arr'),
          color: typeof a.color === 'string' && ACCENT_HEX[a.color] ? a.color : 'cyan',
          color2: typeof a.color2 === 'string' && ACCENT_HEX[a.color2] ? a.color2 : getPairedSecondColor(a.color || 'cyan'),
          customColor: a.customColor ? sanitizeColor(a.customColor, '') : '',
          cr: Number.isFinite(Number(a.cr)) ? Number(a.cr) : 100,
        }))
    : [];
  const strokes = Array.isArray(parsed.strokes)
    ? parsed.strokes
        .filter((s) => s && typeof s === 'object' && Array.isArray(s.points))
        .map((s) => ({
          ...s,
          id: typeof s.id === 'string' && s.id ? s.id : uid('str'),
          color: sanitizeColor(s.color, '#f43f5e'),
          size: Math.min(24, Math.max(1, Number(s.size) || 4)),
          points: s.points
            .filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
            .map((p) => ({ x: Number(p.x), y: Number(p.y) })),
        }))
    : [];
  return {
    theme: parsed.theme === 'neon' ? 'neon' : 'white',
    simEnabled: parsed.simEnabled === true,
    currency: parsed.currency === 'USD' ? 'USD' : 'VND',
    title: typeof parsed.title === 'string' ? parsed.title : 'Bài giảng đã nhập',
    nodes,
    arrows,
    strokes,
  };
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2000);
}

function screenToWorld(clientX, clientY) {
  return {
    x: (clientX - state.pan.x) / state.zoom,
    y: (clientY - state.pan.y) / state.zoom,
  };
}

function isEditingText() {
  const el = document.activeElement;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
}

let autosaveTimer = null;
function buildCurrentProjectPayload() {
  return {
    theme: state.theme,
    simEnabled: state.simEnabled,
    currency: state.currency,
    title: state.title || 'Bài giảng mới',
    nodes: state.nodes,
    arrows: state.arrows,
    strokes: state.strokes,
  };
}

function saveActiveProjectNow() {
  if (!activeProjectId || document.body.classList.contains('on-home')) return;
  const payload = buildCurrentProjectPayload();
  const projects = getSavedLessons();
  const nowStr = new Date().toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  const idx = projects.findIndex((p) => p.id === activeProjectId);
  const entry = {
    id: activeProjectId,
    name: payload.title,
    savedAt: nowStr,
    data: payload,
  };
  if (idx >= 0) projects[idx] = entry;
  else projects.unshift(entry);
  saveLessonsList(projects);
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota
  }
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(saveActiveProjectNow, 280);
}

function pushHistory() {
  const snap = JSON.stringify({
    title: state.title,
    nodes: state.nodes,
    arrows: state.arrows,
    strokes: state.strokes,
  });
  if (historyStack.length && historyStack[historyStack.length - 1] === snap) {
    scheduleAutosave();
    return;
  }
  historyStack.push(snap);
  if (historyStack.length > 50) historyStack.shift();
  redoStack = [];
  scheduleAutosave();
}

function undo() {
  if (historyStack.length <= 1) return showToast('Không còn bước để hoàn tác');
  redoStack.push(historyStack.pop());
  applySnapshot(JSON.parse(historyStack[historyStack.length - 1]));
  showToast('Đã hoàn tác');
}

function redo() {
  if (!redoStack.length) return showToast('Không có bước để làm lại');
  const next = redoStack.pop();
  historyStack.push(next);
  applySnapshot(JSON.parse(next));
  showToast('Đã làm lại');
}

function applySnapshot(snap) {
  state.title = snap.title;
  state.nodes = snap.nodes;
  state.arrows = snap.arrows;
  state.strokes = snap.strokes;
  boardTitleInput.value = state.title;
  selected = null;
  selectedIds.clear();
  activeEditNodeId = null;
  renderAll();
  scheduleAutosave();
}

// =========================================================
// STAGE TRANSFORM (SHARP VECTOR 2D SCALE — ZERO BLUR AT ANY ZOOM)
// =========================================================
function updateInfiniteGrid() {
  const step = Math.max(10, 28 * state.zoom);
  viewport.style.backgroundSize = `${step}px ${step}px, 100% 100%`;
  viewport.style.backgroundPosition = `${state.pan.x}px ${state.pan.y}px, 0 0`;
}

let transformRaf = null;
function scheduleStageTransform() {
  if (transformRaf) return;
  transformRaf = requestAnimationFrame(() => {
    transformRaf = null;
    stage.style.transform = `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom})`;
    updateInfiniteGrid();
    zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    renderAllStrokes();
  });
}

function applyStageTransformImmediate() {
  stage.style.transform = `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom})`;
  updateInfiniteGrid();
  zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  renderAllStrokes();
}

function fitBoardToView() {
  if (!state.nodes.length) {
    state.zoom = 1;
    state.pan = { x: 0, y: 0 };
    applyStageTransformImmediate();
    return;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of state.nodes) {
    const sz = getCachedNodeSize(n);
    const extraX = n.kind === 'shape' && n.shapeType === 'triangle' ? 70 : 0;
    const extraY = n.kind === 'shape' && n.shapeType === 'triangle' ? 56 : 0;
    minX = Math.min(minX, n.x - extraX);
    minY = Math.min(minY, n.y - extraY);
    maxX = Math.max(maxX, n.x + sz.w + extraX);
    maxY = Math.max(maxY, n.y + sz.h + extraY);
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const presenting = document.body.classList.contains('presenting');
  const leftReserve = palette.classList.contains('collapsed') || presenting ? 36 : 268;
  const topReserve = presenting ? (state.simEnabled ? 72 : 24) : (state.simEnabled ? 128 : 74);
  const bottomReserve = presenting ? 24 : 84;

  const availW = Math.max(300, vw - leftReserve - 36);
  const availH = Math.max(260, vh - topReserve - bottomReserve);
  const contentW = Math.max(200, maxX - minX);
  const contentH = Math.max(200, maxY - minY);

  const z = Math.min(1.05, Math.max(0.5, Math.min(availW / contentW, availH / contentH) * 0.94));
  state.zoom = Number(z.toFixed(2));
  state.pan.x = Math.round(leftReserve + (availW - contentW * state.zoom) / 2 - minX * state.zoom);
  state.pan.y = Math.round(topReserve + (availH - contentH * state.zoom) / 2 - minY * state.zoom);
  applyStageTransformImmediate();
}

// =========================================================
// FUNNELYTICS LIVE SIMULATION UPDATE (ZERO DOM REBUILD)
// =========================================================
function recomputeMetrics() {
  if (!state.simEnabled) return;
  const { perNode, summary } = runFunnelSimulation(state.nodes, state.arrows);
  const cur = state.currency;

  // Update top KPI bar
  $('kpiTraffic').textContent = formatNumber(summary.totalTraffic);
  $('kpiOrders').textContent = formatNumber(summary.totalOrders);
  $('kpiSpend').textContent = formatMoney(summary.totalSpend, cur);
  $('kpiRevenue').textContent = formatMoney(summary.totalRevenue, cur);

  const profitEl = $('kpiProfit');
  profitEl.textContent = formatMoney(summary.totalProfit, cur);
  profitEl.classList.toggle('green', summary.totalProfit >= 0);
  profitEl.classList.toggle('neg', summary.totalProfit < 0);

  $('kpiCpa').textContent = summary.totalOrders > 0 ? formatMoney(summary.cpa, cur) : '—';
  $('kpiRoas').textContent = summary.totalSpend > 0 ? `${summary.roas.toFixed(2)}x` : '∞';

  const roiEl = $('kpiRoi');
  roiEl.textContent = summary.totalSpend + summary.totalCogs > 0 ? `${Math.round(summary.roi)}%` : '—';
  roiEl.classList.toggle('green', summary.roi >= 0);
  roiEl.classList.toggle('neg', summary.roi < 0);

  // Scenario A vs B live comparison deltas
  const setDelta = (elId, diff, fmtFn, lowerIsBetter = false) => {
    const el = $(elId);
    if (!el) return;
    if (!simBaseline || Math.abs(diff) < 0.01) {
      el.textContent = '';
      el.className = 'kpi-delta';
      return;
    }
    const isGood = lowerIsBetter ? diff < 0 : diff > 0;
    const prefix = diff > 0 ? '+' : '-';
    el.textContent = `(${prefix}${fmtFn(Math.abs(diff))})`;
    el.className = `kpi-delta ${isGood ? 'up' : 'down'}`;
  };
  setDelta('kpiOrdersDelta', simBaseline ? summary.totalOrders - simBaseline.totalOrders : 0, formatNumber);
  setDelta('kpiRevenueDelta', simBaseline ? summary.totalRevenue - simBaseline.totalRevenue : 0, (v) => formatMoney(v, cur));
  setDelta('kpiProfitDelta', simBaseline ? summary.totalProfit - simBaseline.totalProfit : 0, (v) => formatMoney(v, cur));
  setDelta('kpiCpaDelta', simBaseline ? summary.cpa - simBaseline.cpa : 0, (v) => formatMoney(v, cur), true);

  // Update per-node live output badges in place
  for (const n of state.nodes) {
    const el = nodeElMap.get(n.id);
    const res = perNode.get(n.id);
    if (!el || !res) continue;

    const livePill = el.querySelector('[data-live-pill]');
    if (livePill) {
      if (n.simRole === 'page') {
        livePill.textContent = `${formatNumber(res.inTraffic)} người`;
      } else if (n.simRole === 'offer') {
        livePill.textContent = `${formatNumber(res.orders)} đơn • ${formatMoney(res.revenue, cur)}`;
      }
    }
  }
}

// =========================================================
// RENDERING: NODES (GPU TRANSLATE3D + CACHED DIMENSIONS)
// =========================================================
function getCachedNodeSize(node) {
  const cached = nodeSizeCache.get(node.id);
  if (cached) return cached;
  return { w: node.w, h: node.h };
}

function measureAndCacheNodeSize(node, el) {
  if (!el) return;
  nodeSizeCache.set(node.id, {
    w: el.offsetWidth || node.w,
    h: el.offsetHeight || node.h,
  });
}

function renderNodes() {
  nodesLayer.innerHTML = '';
  nodeDataMap.clear();
  nodeElMap.clear();
  nodeSizeCache.clear();

  const frag = document.createDocumentFragment();
  for (const node of state.nodes) {
    nodeDataMap.set(node.id, node);
    const el = createNodeElement(node);
    nodeElMap.set(node.id, el);
    frag.appendChild(el);
  }
  nodesLayer.appendChild(frag);

  // Measure once after batch DOM insert (zero layout thrash during drag)
  for (const node of state.nodes) {
    measureAndCacheNodeSize(node, nodeElMap.get(node.id));
  }
  updateContextBar();
}

function getShapeSvgHtml(shapeType, fill, stroke) {
  const safeFill = fill === 'transparent' ? 'none' : sanitizeColor(fill, '#ffffff');
  const safeStroke = sanitizeColor(stroke, '#38bdf8');
  const common = `fill="${safeFill}" stroke="${safeStroke}" stroke-width="3" vector-effect="non-scaling-stroke"`;
  if (shapeType === 'circle') {
    return `<svg class="shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><ellipse cx="50" cy="50" rx="47" ry="47" ${common}/></svg>`;
  }
  if (shapeType === 'triangle') {
    return `<svg class="shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="50,4 96,95 4,95" stroke-linejoin="round" ${common}/></svg>`;
  }
  if (shapeType === 'diamond') {
    return `<svg class="shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="50,4 96,50 50,96 4,50" stroke-linejoin="round" ${common}/></svg>`;
  }
  if (shapeType === 'star') {
    return `<svg class="shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="50,4 63,36 97,38 70,59 79,93 50,73 21,93 30,59 3,38 37,36" stroke-linejoin="round" ${common}/></svg>`;
  }
  const rx = shapeType === 'square' ? 8 : 12;
  return `<svg class="shape-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect x="3" y="3" width="94" height="94" rx="${rx}" ${common}/></svg>`;
}

function hexToRgba(hex, alpha = 0.45) {
  const { r, g, b } = parseHexRgb(hex, '#facc15');
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const ARROW_COLOR_CYCLE = ['cyan', 'amber', 'pink', 'green', 'violet'];
function getPairedSecondColor(firstColor) {
  const idx = ARROW_COLOR_CYCLE.indexOf(firstColor);
  return ARROW_COLOR_CYCLE[(idx >= 0 ? idx + 1 : 1) % ARROW_COLOR_CYCLE.length];
}

function ensureArrowMarker(hex, customKey = '') {
  const raw = sanitizeColor(hex, '#38bdf8');
  const safeHex = raw === 'transparent' ? '#38bdf8' : raw;
  const id = customKey ? `arrow-m-${customKey}` : `arrow-hex-${safeHex.slice(1).toLowerCase()}`;
  const svg = arrowsGroup.closest('svg');
  const defs = svg?.querySelector('defs');
  if (defs) {
    let marker = defs.querySelector(`#${id}`);
    if (!marker) {
      marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
      marker.setAttribute('id', id);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '8');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '7');
      marker.setAttribute('markerHeight', '7');
      marker.setAttribute('orient', 'auto-start-reverse');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
      path.setAttribute('fill', safeHex);
      marker.appendChild(path);
      defs.appendChild(marker);
    } else if (customKey) {
      marker.firstElementChild?.setAttribute('fill', safeHex);
    }
  }
  return `url(#${id})`;
}

function updateArrowColorInPlace(arrow) {
  const entry = arrowDomMap.get(arrow.id);
  if (!entry) return;
  const colorKey = arrow.color || 'cyan';
  const rawHex = arrow.customColor ? sanitizeColor(arrow.customColor, ACCENT_HEX[colorKey] || ACCENT_HEX.cyan) : (ACCENT_HEX[colorKey] || ACCENT_HEX.cyan);
  const hex = rawHex === 'transparent' ? ACCENT_HEX.cyan : rawHex;
  const markerUrl = ensureArrowMarker(hex, arrow.customColor ? arrow.id : '');
  entry.base.setAttribute('stroke', hex);
  entry.base.setAttribute('marker-end', markerUrl);
  if (entry.flow) entry.flow.setAttribute('stroke', hex);
}

function applyNodeVisualStyles(node, el) {
  if (!el) return;
  el.dataset.color = node.color || 'cyan';
  const borderHex = node.customBorder || ACCENT_HEX[node.color || 'cyan'] || ACCENT_HEX.cyan;

  if (node.kind === 'shape') {
    const isTrans = node.customBg === 'transparent';
    const fillHex = isTrans ? 'none' : (node.customBg || '#ffffff');
    el.classList.toggle('is-transparent', isTrans);
    const svg = el.querySelector('.shape-svg');
    if (svg) {
      const prim = svg.firstElementChild;
      if (prim) {
        prim.setAttribute('fill', fillHex);
        prim.setAttribute('stroke', borderHex);
      }
    }
    return;
  }

  if (node.kind === 'text') {
    el.classList.toggle('is-highlight', Boolean(node.highlightText));
    if (node.highlightText) {
      el.style.background = 'transparent';
      el.style.setProperty('--hl-bg', hexToRgba(node.customBg || '#facc15', 0.48));
    } else {
      el.style.background = node.customBg || 'transparent';
      el.style.removeProperty('--hl-bg');
    }
    el.style.borderColor = node.customBorder || '';
    return;
  }

  if (node.customBg) {
    el.style.background = node.customBg;
  } else {
    el.style.background = '';
  }

  if (node.customBorder) {
    el.style.borderColor = node.customBorder;
    el.style.setProperty('--accent', node.customBorder);
  } else {
    el.style.borderColor = '';
    el.style.removeProperty('--accent');
  }
}

const FUNNEL_TIER_COLORS = [
  '#0b2e33', '#103c42', '#166556', '#ea4c0b', '#f95c14', '#0284c7', '#7c3aed', '#db2777',
];

const MINDMAP_BRANCH_COLORS = [
  '#0284c7', '#7c3aed', '#e11d48', '#16a34a', '#d97706', '#4f46e5', '#0d9488', '#db2777',
];

function renderMindmapInside(node, el, focusMmId = null) {
  if (!node.mindmap || typeof node.mindmap !== 'object') {
    node.mindmap = sanitizeMindmapTree(null, 0);
  }
  el.querySelector('.mm-hint-bar')?.remove();
  el.querySelector('.mm-canvas')?.remove();

  const hint = document.createElement('div');
  hint.className = 'mm-hint-bar';
  hint.innerHTML = '<span><kbd>Tab</kbd> thêm nhánh con · <kbd>Enter</kbd> thêm ngang cấp · <kbd>Backspace</kbd> (khi trống) xóa</span>';

  const canvas = document.createElement('div');
  canvas.className = 'mm-canvas';

  const ns = 'http://www.w3.org/2000/svg';
  const linksSvg = document.createElementNS(ns, 'svg');
  linksSvg.setAttribute('class', 'mm-links-svg');
  canvas.appendChild(linksSvg);

  const pillMap = new Map();
  const edges = [];

  const drawLinks = () => {
    const cRect = canvas.getBoundingClientRect();
    const z = state.zoom || 1;
    linksSvg.innerHTML = '';
    for (const { fromId, toId, color } of edges) {
      const pEl = pillMap.get(fromId);
      const cEl = pillMap.get(toId);
      if (!pEl || !cEl) continue;
      const pr = pEl.getBoundingClientRect();
      const cr = cEl.getBoundingClientRect();
      const x1 = (pr.right - cRect.left) / z;
      const y1 = (pr.top + pr.height / 2 - cRect.top) / z;
      const x2 = (cr.left - cRect.left) / z;
      const y2 = (cr.top + cr.height / 2 - cRect.top) / z;
      const mx = x1 + (x2 - x1) * 0.52;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${mx.toFixed(1)} ${y1.toFixed(1)}, ${mx.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', '2.4');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-opacity', '0.72');
      linksSvg.appendChild(path);
    }
    measureAndCacheNodeSize(node, el);
    updateArrowsForNode(node.id);
  };

  let linkRaf = null;
  const scheduleLinks = () => {
    if (linkRaf) return;
    linkRaf = requestAnimationFrame(() => {
      linkRaf = null;
      drawLinks();
    });
  };

  const buildBranch = (item, depth, branchColor, parentArr, idxInParent, parentId) => {
    const branchEl = document.createElement('div');
    branchEl.className = 'mm-branch';

    const wrap = document.createElement('div');
    wrap.className = 'mm-pill-wrap';
    wrap.style.setProperty('--mm-color', branchColor);

    const pill = document.createElement('div');
    pill.className = `mm-pill ${depth === 0 ? 'mm-lvl-0' : depth === 1 ? 'mm-lvl-1' : 'mm-lvl-sub'}`;
    pill.contentEditable = 'false';
    pill.spellcheck = false;
    pill.textContent = item.text || '';
    pillMap.set(item.id, pill);

    const activateEdit = (selectAll = false) => {
      selectItem('node', node.id);
      pill.contentEditable = 'true';
      el.classList.add('is-editing');
      pill.focus();
      const range = document.createRange();
      range.selectNodeContents(pill);
      if (!selectAll) range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    };

    pill.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      activateEdit(false);
    });
    pill.addEventListener('pointerdown', (e) => {
      if (pill.isContentEditable) e.stopPropagation();
    });
    pill.addEventListener('paste', (e) => {
      const plain = e.clipboardData?.getData('text/plain');
      if (typeof plain === 'string') {
        e.preventDefault();
        document.execCommand('insertText', false, plain.replace(/\s+/g, ' '));
      }
    });
    pill.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        const child = { id: uid('mm'), text: '', children: [] };
        item.children.push(child);
        renderMindmapInside(node, el, child.id);
        pushHistory();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        const fresh = { id: uid('mm'), text: '', children: [] };
        if (parentArr) {
          parentArr.splice(idxInParent + 1, 0, fresh);
        } else {
          item.children.push(fresh);
        }
        renderMindmapInside(node, el, fresh.id);
        pushHistory();
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && parentArr && pill.innerText.trim() === '') {
        e.preventDefault();
        e.stopPropagation();
        parentArr.splice(idxInParent, 1);
        const fallbackFocus = parentArr[Math.max(0, idxInParent - 1)]?.id || parentId;
        renderMindmapInside(node, el, fallbackFocus);
        pushHistory();
      } else if (e.key === 'Escape') {
        pill.blur();
      }
    });
    pill.addEventListener('input', () => {
      item.text = pill.innerText;
      scheduleLinks();
      scheduleAutosave();
    });
    pill.addEventListener('blur', () => {
      pill.contentEditable = 'false';
      el.classList.remove('is-editing');
      pushHistory();
    });

    const tools = document.createElement('div');
    tools.className = 'mm-node-tools';
    tools.addEventListener('pointerdown', (e) => e.stopPropagation());

    const addBtn = document.createElement('button');
    addBtn.className = 'mm-mini-btn';
    addBtn.title = 'Thêm nhánh con (Tab)';
    addBtn.textContent = '+';
    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const child = { id: uid('mm'), text: '', children: [] };
      item.children.push(child);
      renderMindmapInside(node, el, child.id);
      pushHistory();
    });
    tools.appendChild(addBtn);

    if (parentArr) {
      const delBtn = document.createElement('button');
      delBtn.className = 'mm-mini-btn del';
      delBtn.title = 'Xóa nhánh này';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        parentArr.splice(idxInParent, 1);
        renderMindmapInside(node, el);
        pushHistory();
      });
      tools.appendChild(delBtn);
    }

    wrap.append(pill, tools);
    branchEl.appendChild(wrap);

    if (item.children && item.children.length) {
      const childrenEl = document.createElement('div');
      childrenEl.className = 'mm-children';
      item.children.forEach((child, cIdx) => {
        const nextColor = depth === 0
          ? MINDMAP_BRANCH_COLORS[cIdx % MINDMAP_BRANCH_COLORS.length]
          : branchColor;
        edges.push({ fromId: item.id, toId: child.id, color: nextColor });
        childrenEl.appendChild(buildBranch(child, depth + 1, nextColor, item.children, cIdx, item.id));
      });
      branchEl.appendChild(childrenEl);
    }

    if (focusMmId && item.id === focusMmId) {
      requestAnimationFrame(() => activateEdit(false));
    }
    return branchEl;
  };

  canvas.appendChild(buildBranch(node.mindmap, 0, '#0f172a', null, 0, null));
  const firstPort = el.querySelector('.port');
  if (firstPort) {
    el.insertBefore(hint, firstPort);
    el.insertBefore(canvas, firstPort);
  } else {
    el.append(hint, canvas);
  }
  requestAnimationFrame(drawLinks);
}

function renderOrgChartInside(node, el, focusOrgId = null) {
  if (!Array.isArray(node.orgRoots) || !node.orgRoots.length) {
    node.orgRoots = [sanitizeOrgTree(null, 0)];
  }
  el.querySelector('.org-top-bar')?.remove();
  el.querySelector('.org-canvas')?.remove();

  const topBar = document.createElement('div');
  topBar.className = 'org-top-bar';
  const hint = document.createElement('span');
  hint.className = 'org-hint';
  hint.textContent = 'Nhấn đúp để sửa · Tab thêm cấp dưới · Bấm + dưới thẻ để rẽ nhánh';

  const addRootBtn = document.createElement('button');
  addRootBtn.className = 'org-add-root-btn';
  addRootBtn.textContent = '+ Thêm đầu nhánh';
  addRootBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  addRootBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (node.orgRoots.length >= 6) return showToast('Tối đa 6 đầu nhánh song song');
    const nr = { id: uid('org'), title: `ĐẦU NHÁNH ${node.orgRoots.length + 1}`, role: '', children: [] };
    node.orgRoots.push(nr);
    renderOrgChartInside(node, el, nr.id);
    pushHistory();
  });
  topBar.append(hint, addRootBtn);

  const canvas = document.createElement('div');
  canvas.className = 'org-canvas';

  const ns = 'http://www.w3.org/2000/svg';
  const linksSvg = document.createElementNS(ns, 'svg');
  linksSvg.setAttribute('class', 'org-links-svg');
  canvas.appendChild(linksSvg);

  const cardMap = new Map();
  const edges = [];

  const drawLinks = () => {
    const cRect = canvas.getBoundingClientRect();
    const z = state.zoom || 1;
    linksSvg.innerHTML = '';
    for (const { fromId, toId, color } of edges) {
      const pEl = cardMap.get(fromId);
      const cEl = cardMap.get(toId);
      if (!pEl || !cEl) continue;
      const pr = pEl.getBoundingClientRect();
      const cr = cEl.getBoundingClientRect();
      const x1 = (pr.left + pr.width / 2 - cRect.left) / z;
      const y1 = (pr.bottom - cRect.top) / z;
      const x2 = (cr.left + cr.width / 2 - cRect.left) / z;
      const y2 = (cr.top - cRect.top) / z;
      const my = y1 + (y2 - y1) * 0.5;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${my.toFixed(1)} L ${x2.toFixed(1)} ${my.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', '2.2');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-opacity', '0.72');
      linksSvg.appendChild(path);
    }
    measureAndCacheNodeSize(node, el);
    updateArrowsForNode(node.id);
  };

  let linkRaf = null;
  const scheduleLinks = () => {
    if (linkRaf) return;
    linkRaf = requestAnimationFrame(() => {
      linkRaf = null;
      drawLinks();
    });
  };

  const buildSubtree = (item, depth, branchColor, parentArr, idxInParent) => {
    const subtreeEl = document.createElement('div');
    subtreeEl.className = 'org-subtree';

    const wrap = document.createElement('div');
    wrap.className = 'org-card-wrap';
    wrap.style.setProperty('--org-color', branchColor);

    const card = document.createElement('div');
    card.className = `org-card ${depth === 0 ? 'org-lvl-0' : depth === 1 ? 'org-lvl-1' : 'org-lvl-sub'}`;
    cardMap.set(item.id, card);

    const titleEl = document.createElement('div');
    titleEl.className = 'org-card-title';
    titleEl.contentEditable = 'false';
    titleEl.spellcheck = false;
    titleEl.textContent = item.title || '';

    const roleEl = document.createElement('div');
    roleEl.className = 'org-card-role';
    roleEl.contentEditable = 'false';
    roleEl.spellcheck = false;
    roleEl.textContent = item.role || '';

    const activateField = (targetEl) => {
      selectItem('node', node.id);
      targetEl.contentEditable = 'true';
      el.classList.add('is-editing');
      targetEl.focus();
      const range = document.createRange();
      range.selectNodeContents(targetEl);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    };

    const bindField = (fieldDom, key) => {
      fieldDom.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        activateField(fieldDom);
      });
      fieldDom.addEventListener('pointerdown', (e) => {
        if (fieldDom.isContentEditable) e.stopPropagation();
      });
      fieldDom.addEventListener('paste', (e) => {
        const plain = e.clipboardData?.getData('text/plain');
        if (typeof plain === 'string') {
          e.preventDefault();
          document.execCommand('insertText', false, plain.replace(/\s+/g, ' '));
        }
      });
      fieldDom.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          const child = { id: uid('org'), title: 'Nhánh mới', role: '', children: [] };
          item.children.push(child);
          renderOrgChartInside(node, el, child.id);
          pushHistory();
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (key === 'title') {
            fieldDom.contentEditable = 'false';
            activateField(roleEl);
          } else {
            const sib = { id: uid('org'), title: 'Nhánh mới', role: '', children: [] };
            if (depth === 0) {
              if (node.orgRoots.length < 6) node.orgRoots.splice(idxInParent + 1, 0, sib);
            } else if (parentArr) {
              parentArr.splice(idxInParent + 1, 0, sib);
            }
            renderOrgChartInside(node, el, sib.id);
            pushHistory();
          }
        } else if (e.key === 'Escape') {
          fieldDom.blur();
        }
      });
      fieldDom.addEventListener('input', () => {
        item[key] = fieldDom.innerText;
        scheduleLinks();
        scheduleAutosave();
      });
      fieldDom.addEventListener('blur', () => {
        fieldDom.contentEditable = 'false';
        el.classList.remove('is-editing');
        pushHistory();
      });
    };

    bindField(titleEl, 'title');
    bindField(roleEl, 'role');
    card.append(titleEl, roleEl);

    card.addEventListener('dblclick', (e) => {
      if (e.target === titleEl || e.target === roleEl) return;
      e.stopPropagation();
      activateField(titleEl);
    });

    const addChildBtn = document.createElement('button');
    addChildBtn.className = 'org-add-child';
    addChildBtn.title = 'Rẽ nhánh xuống cấp dưới (Tab)';
    addChildBtn.textContent = '+';
    addChildBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    addChildBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const child = { id: uid('org'), title: 'Nhánh mới', role: '', children: [] };
      item.children.push(child);
      renderOrgChartInside(node, el, child.id);
      pushHistory();
    });

    wrap.append(card, addChildBtn);

    if (depth > 0 || node.orgRoots.length > 1) {
      const delBtn = document.createElement('button');
      delBtn.className = 'org-del-btn';
      delBtn.title = 'Xóa nhánh này';
      delBtn.textContent = '×';
      delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        parentArr.splice(idxInParent, 1);
        renderOrgChartInside(node, el);
        pushHistory();
      });
      wrap.appendChild(delBtn);
    }

    subtreeEl.appendChild(wrap);

    if (item.children && item.children.length) {
      const childrenEl = document.createElement('div');
      childrenEl.className = 'org-children';
      item.children.forEach((child, cIdx) => {
        const nextColor = depth === 0
          ? MINDMAP_BRANCH_COLORS[cIdx % MINDMAP_BRANCH_COLORS.length]
          : branchColor;
        edges.push({ fromId: item.id, toId: child.id, color: nextColor });
        childrenEl.appendChild(buildSubtree(child, depth + 1, nextColor, item.children, cIdx));
      });
      subtreeEl.appendChild(childrenEl);
    }

    if (focusOrgId && item.id === focusOrgId) {
      requestAnimationFrame(() => activateField(titleEl));
    }
    return subtreeEl;
  };

  node.orgRoots.forEach((rootItem, rIdx) => {
    const rootAccent = MINDMAP_BRANCH_COLORS[rIdx % MINDMAP_BRANCH_COLORS.length];
    canvas.appendChild(buildSubtree(rootItem, 0, rootAccent, node.orgRoots, rIdx));
  });

  const firstPort = el.querySelector('.port');
  if (firstPort) {
    el.insertBefore(topBar, firstPort);
    el.insertBefore(canvas, firstPort);
  } else {
    el.append(topBar, canvas);
  }
  requestAnimationFrame(drawLinks);
}

const EMOJI_CATALOG = [
  {
    name: 'Cảm xúc',
    items: ['😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🙂','😉','😌','😍','🥰','😘','😋','😛','😜','🤪','🤨','🧐','🤓','😎','🤩','🥳','😏','😒','😞','😔','😟','😕','🙁','😣','😖','😫','😩','🥺','😢','😭','😤','😠','😡','🤬','🤯','😳','🥵','🥶','😱','😨','😰','😥','😓','🤗','🤔','🤭','🤫','😶','😐','😑','😬','🙄','😯','😦','😧','😮','😲','🥱','😴','🤤','😪','😵','🤐','🥴','🤢','🤮','🤧','😷','🤒','🤕','🤑','🤠','😈','👻','💀','🤡','💩','🤖'],
  },
  {
    name: 'Cử chỉ',
    items: ['👍','👎','👏','🙌','👐','🤲','🤝','🙏','✌️','🤞','🤟','🤘','👌','🤌','🤏','👈','👉','👆','👇','☝️','✋','🤚','🖐️','🖖','👋','🤙','💪','✍️','🫶','👀','👁️','🧠','🗣️','👤','👥','🫂','🙋','💁','🙆','🙅','🤷','🤦','👨‍🏫','👩‍🏫','🧑‍💻','👨‍💼','👩‍💼'],
  },
  {
    name: 'Marketing',
    items: ['🔥','💡','🎯','🚀','💰','💵','💳','💎','📈','📉','📊','📋','📝','📌','📍','🏆','🥇','🥈','🥉','⭐','🌟','✨','⚡','💥','💯','✅','❌','⚠️','❓','❗','👑','🎁','🎉','🎊','📣','📢','🔔','⏰','⏳','🧲','🔑','🔒','🔓','🛡️','⚙️','🔗','📱','💻','🎥','🎙️','🛒','📦'],
  },
  {
    name: 'Biểu tượng',
    items: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❤️‍🔥','💕','💞','💓','💗','💖','💘','💝','➡️','⬅️','⬆️','⬇️','↗️','↘️','↙️','↖️','↕️','↔️','🔄','🔁','🔀','▶️','⏸️','⏹️','🔴','🟠','🟡','🟢','🔵','🟣','⚫','⚪','🔶','🔷','🔺','🔻','💬','💭','🗯️','🏁','🚩'],
  },
];

let emojiPickerTabIdx = 0;
function closeEmojiPicker() {
  $('emojiPicker')?.classList.add('hidden');
}

function openEmojiPicker(node, anchorEl) {
  const picker = $('emojiPicker');
  if (!picker) return;

  const renderPicker = () => {
    picker.innerHTML = '';
    const tabs = document.createElement('div');
    tabs.className = 'emoji-picker-tabs';
    EMOJI_CATALOG.forEach((cat, idx) => {
      const btn = document.createElement('button');
      btn.className = `emoji-tab-btn${idx === emojiPickerTabIdx ? ' active' : ''}`;
      btn.textContent = cat.name;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        emojiPickerTabIdx = idx;
        renderPicker();
      });
      tabs.appendChild(btn);
    });
    picker.appendChild(tabs);

    const grid = document.createElement('div');
    grid.className = 'emoji-grid';
    EMOJI_CATALOG[emojiPickerTabIdx].items.forEach((emo) => {
      const cell = document.createElement('button');
      cell.className = 'emoji-cell';
      cell.textContent = emo;
      cell.addEventListener('click', (e) => {
        e.stopPropagation();
        node.emoji = emo;
        const dom = nodeElMap.get(node.id);
        const glyph = dom?.querySelector('.emoji-glyph');
        if (glyph) glyph.textContent = emo;
        closeEmojiPicker();
        pushHistory();
      });
      grid.appendChild(cell);
    });
    picker.appendChild(grid);
  };

  renderPicker();
  picker.classList.remove('hidden');

  const rect = anchorEl?.getBoundingClientRect();
  const pw = picker.offsetWidth || 332;
  const ph = picker.offsetHeight || 280;
  const rawLeft = rect ? rect.right + 10 : window.innerWidth / 2 - pw / 2;
  const rawTop = rect ? rect.top : window.innerHeight / 2 - ph / 2;
  const left = rawLeft + pw > window.innerWidth - 12
    ? Math.max(12, (rect ? rect.left - pw - 10 : window.innerWidth - pw - 12))
    : Math.max(12, rawLeft);
  const top = Math.min(Math.max(12, rawTop), window.innerHeight - ph - 12);
  picker.style.left = `${Math.round(left)}px`;
  picker.style.top = `${Math.round(top)}px`;
}

function getFunnelTrapezoid(mode, i, total) {
  const n = Math.max(1, total);
  let topW = 100;
  let botW = 100;
  if (mode === 'reverse') {
    if (n >= 4 && i === 0) {
      topW = 38;
      botW = 38;
    } else {
      const steps = n >= 4 ? n - 1 : n;
      const idx = n >= 4 ? i - 1 : i;
      topW = 38 + (idx / steps) * 62;
      botW = 38 + ((idx + 1) / steps) * 62;
    }
  } else if (mode === 'hybrid') {
    const half = n / 2;
    const wAt = (pos) => (pos <= half
      ? 100 - (pos / half) * 60
      : 40 + ((pos - half) / (n - half)) * 60);
    topW = wAt(i);
    botW = wAt(i + 1);
  } else {
    if (n >= 4 && i === n - 1) {
      topW = 38;
      botW = 38;
    } else {
      const steps = n >= 4 ? n - 1 : n;
      topW = 100 - (i / steps) * 62;
      botW = 100 - ((i + 1) / steps) * 62;
    }
  }
  const tl = Number(((100 - topW) / 2).toFixed(2));
  const tr = Number((100 - tl).toFixed(2));
  const bl = Number(((100 - botW) / 2).toFixed(2));
  const br = Number((100 - bl).toFixed(2));
  return { tl, tr, bl, br };
}

function enterFieldEdit(node, el, fieldEl) {
  if (!fieldEl) return;
  fieldEl.contentEditable = 'true';
  el.classList.add('is-editing');
  activeEditNodeId = node.id;
  showTextFormatBar(node);
  fieldEl.focus();
}

function createNodeElement(node) {
  const el = document.createElement('div');
  const isSel = selectedIds.has(node.id) || (selected?.type === 'node' && selected.id === node.id);
  const isMasked = Boolean(node.hiddenBody || node.revealMode === 'all' || node.revealMode === 'lines');
  el.className = `node node-${node.kind}${node.sticky ? ' sticky' : ''}${isMasked ? ' is-hidden-body' : ''}${isSel ? ' selected' : ''}`;
  el.dataset.id = node.id;
  el.dataset.color = node.color || 'cyan';
  el.style.transform = `translate(${node.x}px, ${node.y}px)`;
  el.style.width = `${node.w}px`;
  el.style.minHeight = `${node.h}px`;

  if (node.kind === 'white') {
    if (!node.sticky && !(node.title || '').trim()) {
      el.classList.add('no-title');
    }
    const catHtml = node.sticky && node.stickyCategory
      ? `<span class="sticky-cat-badge" contenteditable="false" spellcheck="false" data-field="stickyCategory"></span>`
      : '';
    el.innerHTML = `
      ${catHtml}
      <div class="node-white-top">
        <span class="node-accent-pill"></span>
        <div class="node-title" contenteditable="false" spellcheck="false" data-field="title"></div>
      </div>
      <div class="node-body" contenteditable="false" spellcheck="false" data-field="body"></div>
    `;
    const catEl = el.querySelector('[data-field="stickyCategory"]');
    if (catEl) catEl.textContent = node.stickyCategory || '';
    el.querySelector('[data-field="title"]').textContent = node.title || '';
    const bodyEl = el.querySelector('[data-field="body"]');
    if (node.bodyHtml) bodyEl.innerHTML = sanitizeRichHtml(node.bodyHtml);
    else bodyEl.textContent = node.body || '';

    const mode = node.revealMode || (node.hiddenBody ? 'all' : 'none');
    if (mode === 'all') {
      const curtain = document.createElement('div');
      curtain.className = 'reveal-curtain';
      curtain.title = 'Click để mở toàn bộ nội dung';
      curtain.textContent = '👁 Nhấn để lật toàn bộ đáp án';
      curtain.addEventListener('pointerdown', (e) => e.stopPropagation());
      curtain.addEventListener('click', (e) => {
        e.stopPropagation();
        node.hiddenBody = false;
        node.revealMode = 'none';
        node.revealedLines = [];
        renderAll();
        pushHistory();
      });
      el.appendChild(curtain);
    } else if (mode === 'lines') {
      const rawLines = String(node.body || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const lines = rawLines.length ? rawLines : ['(Chưa có nội dung)'];
      if (!Array.isArray(node.revealedLines)) node.revealedLines = [];
      const wrap = document.createElement('div');
      wrap.className = 'reveal-lines-list';
      wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

      lines.forEach((lineText, idx) => {
        const isShown = node.revealedLines.includes(idx);
        const row = document.createElement('div');
        row.className = `reveal-line-item ${isShown ? 'shown' : 'masked'}`;
        row.textContent = isShown ? lineText : `👁 Dòng ${idx + 1} — Nhấn để mở`;
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isShown) node.revealedLines = node.revealedLines.filter((x) => x !== idx);
          else node.revealedLines.push(idx);
          renderAll();
          pushHistory();
        });
        wrap.appendChild(row);
      });

      const foot = document.createElement('div');
      foot.className = 'reveal-lines-foot';
      const btnAll = document.createElement('button');
      btnAll.className = 'reveal-mini-btn';
      btnAll.textContent = 'Mở hết & Sửa';
      btnAll.addEventListener('click', (e) => {
        e.stopPropagation();
        node.hiddenBody = false;
        node.revealMode = 'none';
        node.revealedLines = [];
        renderAll();
        pushHistory();
      });
      foot.appendChild(btnAll);
      wrap.appendChild(foot);
      el.appendChild(wrap);
    }
  } else if (node.kind === 'image') {
    el.style.height = `${node.h}px`;
    const head = document.createElement('div');
    head.className = 'media-head';
    const titleEl = document.createElement('div');
    titleEl.className = 'node-title';
    titleEl.contentEditable = 'false';
    titleEl.spellcheck = false;
    titleEl.dataset.field = 'title';
    titleEl.textContent = node.title || '';
    head.appendChild(titleEl);
    el.appendChild(head);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.className = 'hidden';
    fileInput.dataset.role = 'img-picker';
    fileInput.addEventListener('change', (ev) => {
      const f = ev.target.files?.[0];
      if (!f) return;
      compressImageFile(f, (dataUrl) => {
        node.imageSrc = dataUrl;
        renderAll();
        pushHistory();
      });
      ev.target.value = '';
    });
    el.appendChild(fileInput);

    const stageBox = document.createElement('div');
    stageBox.className = 'media-stage';
    if (node.imageSrc) {
      const img = document.createElement('img');
      img.src = node.imageSrc;
      img.alt = node.title || 'Hình ảnh';
      stageBox.appendChild(img);
    } else {
      const dz = document.createElement('div');
      dz.className = 'media-dropzone clickable';
      const txt = document.createElement('span');
      txt.textContent = 'Nhấn đúp chọn ảnh, kéo thả ảnh vào hoặc dán Ctrl+V';
      dz.appendChild(txt);

      dz.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        fileInput.click();
      });
      dz.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add('drag-over'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dz.classList.remove('drag-over');
        const f = e.dataTransfer?.files?.[0];
        if (f && f.type.startsWith('image/')) {
          compressImageFile(f, (dataUrl) => {
            node.imageSrc = dataUrl;
            renderAll();
            pushHistory();
          });
        }
      });
      stageBox.appendChild(dz);
    }
    el.appendChild(stageBox);
  } else if (node.kind === 'video') {
    el.style.height = `${node.h}px`;
    const head = document.createElement('div');
    head.className = 'media-head';
    const titleEl = document.createElement('div');
    titleEl.className = 'node-title';
    titleEl.contentEditable = 'false';
    titleEl.spellcheck = false;
    titleEl.dataset.field = 'title';
    titleEl.textContent = node.title || '';
    head.appendChild(titleEl);
    el.appendChild(head);

    const stageBox = document.createElement('div');
    stageBox.className = 'media-stage';
    if (node.embedUrl) {
      const iframe = document.createElement('iframe');
      iframe.src = node.embedUrl;
      iframe.loading = 'lazy';
      iframe.allowFullscreen = true;
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      stageBox.appendChild(iframe);
    } else {
      const dz = document.createElement('div');
      dz.className = 'media-dropzone';
      const hint = document.createElement('span');
      hint.textContent = 'Dán link YouTube hoặc Google Drive — tự động phát ngay';
      const inp = document.createElement('input');
      inp.type = 'url';
      inp.className = 'video-url-input';
      inp.style.width = '100%';
      inp.style.maxWidth = '360px';
      inp.placeholder = 'Dán link YouTube hoặc Google Drive vào đây...';
      inp.value = node.videoUrl || '';
      inp.addEventListener('pointerdown', (e) => e.stopPropagation());

      const tryAutoEmbed = (val) => {
        const embed = parseVideoEmbedUrl(val);
        if (!embed) return;
        node.videoUrl = val.trim();
        node.embedUrl = embed;
        renderAll();
        pushHistory();
      };
      inp.addEventListener('input', () => tryAutoEmbed(inp.value));
      inp.addEventListener('paste', (e) => {
        const pasted = e.clipboardData?.getData('text') || '';
        if (parseVideoEmbedUrl(pasted)) {
          e.preventDefault();
          tryAutoEmbed(pasted);
        }
      });

      dz.append(hint, inp);
      stageBox.appendChild(dz);
    }
    el.appendChild(stageBox);
  } else if (node.kind === 'table') {
    el.style.height = `${node.h}px`;
    if (!node.table || typeof node.table !== 'object') {
      node.table = { rows: 3, cols: 3, headerBg: '#0f172a', rowHeaderBg: '#f1f5f9', zebraBg: '#f8fafc', cells: [], cellColors: {} };
    }
    const tbl = node.table;
    tbl.rows = Math.min(12, Math.max(1, Number(tbl.rows) || 3));
    tbl.cols = Math.min(10, Math.max(1, Number(tbl.cols) || 3));
    tbl.headerBg = sanitizeColor(tbl.headerBg, '#0f172a');
    tbl.rowHeaderBg = sanitizeColor(tbl.rowHeaderBg, '#f1f5f9');
    tbl.zebraBg = sanitizeColor(tbl.zebraBg, '#f8fafc');
    if (!tbl.cellColors || typeof tbl.cellColors !== 'object') tbl.cellColors = {};
    if (!Array.isArray(tbl.cells)) tbl.cells = [];
    while (tbl.cells.length < tbl.rows) tbl.cells.push(Array(tbl.cols).fill(''));
    tbl.cells.length = tbl.rows;
    for (let r = 0; r < tbl.rows; r++) {
      if (!Array.isArray(tbl.cells[r])) tbl.cells[r] = [];
      while (tbl.cells[r].length < tbl.cols) tbl.cells[r].push('');
      tbl.cells[r].length = tbl.cols;
    }

    let activeCellKey = null;

    const headBar = document.createElement('div');
    headBar.className = 'table-head-bar';

    const titleEl = document.createElement('div');
    titleEl.className = 'node-title';
    titleEl.contentEditable = 'false';
    titleEl.spellcheck = false;
    titleEl.dataset.field = 'title';
    titleEl.textContent = node.title || '';
    headBar.appendChild(titleEl);

    const ctrls = document.createElement('div');
    ctrls.className = 'table-controls';
    ctrls.addEventListener('pointerdown', (e) => e.stopPropagation());

    const makeDimInput = (labelText, val, min, max, onChange) => {
      const lbl = document.createElement('label');
      lbl.className = 'tbl-dim-lbl';
      lbl.textContent = labelText;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = String(min);
      inp.max = String(max);
      inp.value = String(val);
      inp.className = 'tbl-dim-input';
      inp.addEventListener('change', () => onChange(Math.min(max, Math.max(min, Number(inp.value) || min))));
      lbl.appendChild(inp);
      return lbl;
    };

    const makeColorPill = (labelText, hexVal, titleTip, onInput) => {
      const lbl = document.createElement('label');
      lbl.className = 'tbl-color-pill';
      lbl.title = titleTip;
      lbl.textContent = labelText;
      const inp = document.createElement('input');
      inp.type = 'color';
      inp.value = sanitizeColor(hexVal, '#ffffff');
      inp.addEventListener('input', () => onInput(inp.value, false));
      inp.addEventListener('change', () => onInput(inp.value, true));
      lbl.appendChild(inp);
      return { lbl, inp };
    };

    const pruneCellColors = () => {
      for (const k of Object.keys(tbl.cellColors)) {
        const [rr, cc] = k.split(',').map(Number);
        if (rr >= tbl.rows || cc >= tbl.cols) delete tbl.cellColors[k];
      }
    };

    ctrls.appendChild(makeDimInput('Hàng', tbl.rows, 1, 12, (n) => {
      tbl.rows = n;
      pruneCellColors();
      node.h = Math.max(node.h, 64 + n * 42);
      renderAll();
      pushHistory();
    }));
    ctrls.appendChild(makeDimInput('Cột', tbl.cols, 1, 10, (n) => {
      tbl.cols = n;
      pruneCellColors();
      node.w = Math.max(node.w, 80 + n * 115);
      renderAll();
      pushHistory();
    }));

    const colHdrPick = makeColorPill('Tiêu đề cột', tbl.headerBg, 'Màu nền hàng tiêu đề cột (hàng 1)', (hex, done) => {
      tbl.headerBg = hex;
      paintTableCells();
      if (done) pushHistory(); else scheduleAutosave();
    });
    const rowHdrPick = makeColorPill('Tiêu đề hàng', tbl.rowHeaderBg, 'Màu nền cột tiêu đề hàng (cột 1)', (hex, done) => {
      tbl.rowHeaderBg = hex;
      paintTableCells();
      if (done) pushHistory(); else scheduleAutosave();
    });
    const zebraPick = makeColorPill('Xen kẽ', tbl.zebraBg, 'Màu nền song song các dòng dữ liệu chẵn', (hex, done) => {
      tbl.zebraBg = hex;
      paintTableCells();
      if (done) pushHistory(); else scheduleAutosave();
    });
    const cellPick = makeColorPill('Ô chọn', '#fef9c3', 'Click chọn 1 ô rồi đổi màu nền riêng cho ô đó', (hex, done) => {
      if (!activeCellKey) return showToast('Click chọn 1 ô trong bảng trước khi tô màu ô');
      tbl.cellColors[activeCellKey] = hex;
      paintTableCells();
      if (done) pushHistory(); else scheduleAutosave();
    });

    ctrls.append(colHdrPick.lbl, rowHdrPick.lbl, zebraPick.lbl, cellPick.lbl);
    headBar.appendChild(ctrls);
    el.appendChild(headBar);

    const tableEl = document.createElement('table');
    tableEl.className = 'board-table';
    const tbody = document.createElement('tbody');
    const cellDomGrid = [];

    const getCellBg = (r, c) => {
      const custom = tbl.cellColors[`${r},${c}`];
      if (custom) return sanitizeColor(custom, '#ffffff');
      if (r === 0) return tbl.headerBg;
      if (c === 0) return tbl.rowHeaderBg;
      return r % 2 === 0 ? tbl.zebraBg : '#ffffff';
    };

    const paintTableCells = () => {
      for (let r = 0; r < tbl.rows; r++) {
        for (let c = 0; c < tbl.cols; c++) {
          const td = cellDomGrid[r]?.[c];
          if (!td) continue;
          const bg = getCellBg(r, c);
          td.style.background = bg;
          td.style.color = getContrastText(bg);
        }
      }
    };

    for (let r = 0; r < tbl.rows; r++) {
      const tr = document.createElement('tr');
      const rowRefs = [];
      for (let c = 0; c < tbl.cols; c++) {
        const cell = document.createElement(r === 0 ? 'th' : 'td');
        if (r > 0 && c === 0) cell.className = 'row-header-cell';
        cell.contentEditable = 'false';
        cell.spellcheck = false;
        cell.textContent = tbl.cells[r][c] || '';
        const key = `${r},${c}`;

        cell.addEventListener('click', () => {
          tableEl.querySelectorAll('.cell-active').forEach((x) => x.classList.remove('cell-active'));
          cell.classList.add('cell-active');
          activeCellKey = key;
          cellPick.inp.value = sanitizeColor(getCellBg(r, c), '#ffffff');
        });
        cell.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          selectItem('node', node.id);
          cell.contentEditable = 'true';
          el.classList.add('is-editing');
          cell.focus();
        });
        cell.addEventListener('pointerdown', (e) => {
          if (cell.isContentEditable) e.stopPropagation();
        });
        cell.addEventListener('input', () => {
          tbl.cells[r][c] = cell.innerText;
          scheduleAutosave();
        });
        cell.addEventListener('blur', () => {
          cell.contentEditable = 'false';
          el.classList.remove('is-editing');
          measureAndCacheNodeSize(node, el);
          updateArrowsForNode(node.id);
          pushHistory();
        });
        tr.appendChild(cell);
        rowRefs.push(cell);
      }
      tbody.appendChild(tr);
      cellDomGrid.push(rowRefs);
    }

    tableEl.appendChild(tbody);
    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-wrap';
    tableWrap.appendChild(tableEl);
    el.appendChild(tableWrap);
    paintTableCells();
  } else if (node.kind === 'shape') {
    const fillHex = sanitizeColor(node.customBg, '#ffffff');
    const borderHex = sanitizeColor(node.customBorder, ACCENT_HEX[node.color || 'cyan'] || ACCENT_HEX.cyan);
    const shapeType = node.shapeType || 'rect';
    el.dataset.shape = shapeType;
    el.style.height = `${node.h}px`;

    if (shapeType === 'triangle') {
      if (!node.corners) {
        node.corners = {
          top: ['Góc 1'],
          left: ['Góc 2'],
          right: ['Góc 3'],
        };
      }
      el.innerHTML = `
        ${getShapeSvgHtml('triangle', fillHex, borderHex)}
        <div class="tri-center-wrap">
          <div class="node-body" contenteditable="false" spellcheck="false" data-field="body"></div>
        </div>
      `;
      const bodyEl = el.querySelector('[data-field="body"]');
      if (node.bodyHtml) bodyEl.innerHTML = sanitizeRichHtml(node.bodyHtml);
      else bodyEl.textContent = node.body || '';

      ['top', 'left', 'right'].forEach((cornerKey) => {
        const box = document.createElement('div');
        box.className = `tri-corner tri-corner-${cornerKey}`;
        box.dataset.corner = cornerKey;
        renderTriangleCornerLines(node, cornerKey, box);
        el.appendChild(box);
      });
    } else {
      el.innerHTML = `
        ${getShapeSvgHtml(shapeType, fillHex, borderHex)}
        <div class="shape-inner">
          <div class="node-body" contenteditable="false" spellcheck="false" data-field="body"></div>
        </div>
      `;
      const bodyEl = el.querySelector('[data-field="body"]');
      if (node.bodyHtml) bodyEl.innerHTML = sanitizeRichHtml(node.bodyHtml);
      else bodyEl.textContent = node.body || '';
    }
  } else if (node.kind === 'text') {
    el.innerHTML = `<div class="node-body" contenteditable="false" spellcheck="false" data-field="body"></div>`;
    const bodyEl = el.querySelector('[data-field="body"]');
    if (node.bodyHtml) bodyEl.innerHTML = sanitizeRichHtml(node.bodyHtml);
    else bodyEl.textContent = node.body || '';
  } else if (node.kind === 'funnel') {
    const isOffer = node.simRole === 'offer';
    const inferVisual = () => {
      if (node.pageVisual && PAGE_WIREFRAMES[node.pageVisual]) return node.pageVisual;
      const b = String(node.badge || '').toUpperCase();
      if (isOffer) {
        if (b.includes('BUMP')) return 'offer_bump';
        if (b.includes('UPSELL')) return 'offer_upsell';
        if (b.includes('DOWNSELL')) return 'offer_downsell';
        if (b.includes('TRIPWIRE')) return 'offer_tripwire';
        if (b.includes('SUB')) return 'offer_sub';
        if (b.includes('HIGH-TICKET')) return 'offer_highticket';
        return 'offer_main';
      }
      if (b.includes('OPT-IN')) return 'optin';
      if (b.includes('QUIZ')) return 'quiz';
      if (b.includes('SALES')) return 'sales';
      if (b.includes('VSL')) return 'vsl';
      if (b.includes('BOOKING')) return 'booking';
      if (b.includes('NURTURE')) return 'nurture';
      if (b.includes('ZOOM') || b.includes('EVENT')) return 'webinar';
      if (b.includes('COMMUNITY')) return 'community';
      if (b.includes('THANK')) return 'thankyou';
      return '';
    };
    const visualKey = inferVisual();
    const visualHtml = visualKey ? `<div class="funnel-visual">${PAGE_WIREFRAMES[visualKey]}</div>` : '';
    el.innerHTML = `
      <div class="funnel-head">
        <span class="funnel-badge" contenteditable="false" spellcheck="false" data-field="badge"></span>
        <span class="funnel-live-pill" data-live-pill></span>
      </div>
      ${visualHtml}
      <div class="node-title" contenteditable="false" spellcheck="false" data-field="title"></div>
      <div class="node-body" contenteditable="false" spellcheck="false" data-field="body"></div>
      ${
        isOffer
          ? `<div class="sim-strip">
               <div class="sim-field">
                 <label>Giá bán</label>
                 <input class="sim-input" data-sim-key="price" />
               </div>
               <div class="sim-field">
                 <label>Giá vốn</label>
                 <input class="sim-input" data-sim-key="cogs" />
               </div>
             </div>`
          : ''
      }
    `;
    el.querySelector('[data-field="badge"]').textContent = node.badge || 'PAGE';
    el.querySelector('[data-field="title"]').textContent = node.title || '';
    const fBody = el.querySelector('[data-field="body"]');
    if (node.bodyHtml) fBody.innerHTML = sanitizeRichHtml(node.bodyHtml);
    else fBody.textContent = node.body || '';
    if (isOffer) {
      el.querySelector('[data-sim-key="price"]').value = formatRawInput(parseSmartNumber(node.sim?.price));
      el.querySelector('[data-sim-key="cogs"]').value = formatRawInput(parseSmartNumber(node.sim?.cogs));
    }
  } else if (node.kind === 'social') {
    const iconSvg = SOCIAL_ICONS[node.socialKey] || SOCIAL_ICONS.web;
    const socialVisualMap = {
      facebook: 'traffic_fb',
      fb_page: 'traffic_fb',
      fb_group: 'traffic_fb',
      ads: 'traffic_ads',
      tiktok: 'traffic_tiktok',
      youtube: 'traffic_youtube',
      instagram: 'traffic_ig',
      threads: 'traffic_threads',
      zalo: 'traffic_zalo',
      zalo_group: 'traffic_zalo',
      google: 'traffic_search',
      search: 'traffic_search',
      email: 'traffic_email',
      live: 'traffic_podcast',
      podcast: 'traffic_podcast',
      web: 'traffic_web',
    };
    const tVisKey = socialVisualMap[node.socialKey] || 'traffic_web';
    const tVisHtml = PAGE_WIREFRAMES[tVisKey] ? `<div class="funnel-visual">${PAGE_WIREFRAMES[tVisKey]}</div>` : '';
    el.innerHTML = `
      ${tVisHtml}
      <div class="social-top">
        <div class="social-icon-box">${iconSvg}</div>
        <div class="social-content">
          <div class="node-title" contenteditable="false" spellcheck="false" data-field="title"></div>
          <div class="node-body" contenteditable="false" spellcheck="false" data-field="body"></div>
        </div>
      </div>
      <div class="sim-strip">
        <div class="sim-field">
          <label>Traffic</label>
          <input class="sim-input" data-sim-key="traffic" />
        </div>
        <div class="sim-field">
          <label>Chi phí Ads</label>
          <input class="sim-input" data-sim-key="spend" />
        </div>
      </div>
    `;
    el.querySelector('[data-field="title"]').textContent = node.title || '';
    const sBody = el.querySelector('[data-field="body"]');
    if (node.bodyHtml) sBody.innerHTML = sanitizeRichHtml(node.bodyHtml);
    else sBody.textContent = node.body || '';
    el.querySelector('[data-sim-key="traffic"]').value = String(parseSmartNumber(node.sim?.traffic));
    el.querySelector('[data-sim-key="spend"]').value = formatRawInput(parseSmartNumber(node.sim?.spend));
  } else if (node.kind === 'pyramid') {
    el.style.height = `${node.h}px`;
    const mode = node.pyramidMode || 'normal';
    if (!Array.isArray(node.tiers) || !node.tiers.length) {
      node.tiers = [
        { label: 'TẦNG 1', sub: '' },
        { label: 'TẦNG 2', sub: '' },
        { label: 'TẦNG 3', sub: '' },
      ];
    }

    const topBar = document.createElement('div');
    topBar.className = 'pyramid-top-bar';

    const header = document.createElement('div');
    header.className = 'pyramid-header';
    header.contentEditable = 'false';
    header.spellcheck = false;
    header.textContent = node.title || 'PHỄU MARKETING';
    header.addEventListener('dblclick', (e) => { e.stopPropagation(); enterFieldEdit(node, el, header); });
    header.addEventListener('pointerdown', (e) => { if (header.isContentEditable) e.stopPropagation(); });
    header.addEventListener('input', () => {
      node.title = header.textContent;
      scheduleAutosave();
    });
    header.addEventListener('blur', () => {
      header.contentEditable = 'false';
      el.classList.remove('is-editing');
      pushHistory();
    });
    topBar.appendChild(header);

    const ctrls = document.createElement('div');
    ctrls.className = 'table-controls';
    ctrls.addEventListener('pointerdown', (e) => e.stopPropagation());
    const minTiers = mode === 'hybrid' ? 3 : 2;
    const lbl = document.createElement('label');
    lbl.className = 'tbl-dim-lbl';
    lbl.textContent = 'Số tầng';
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = String(minTiers);
    inp.max = '8';
    inp.value = String(node.tiers.length);
    inp.className = 'tbl-dim-input';
    inp.addEventListener('change', () => {
      const targetCount = Math.min(8, Math.max(minTiers, Number(inp.value) || minTiers));
      while (node.tiers.length < targetCount) {
        node.tiers.push({ label: `TẦNG ${node.tiers.length + 1}`, sub: '' });
      }
      node.tiers.length = targetCount;
      node.h = Math.max(node.h, 64 + targetCount * 68);
      renderAll();
      pushHistory();
    });
    lbl.appendChild(inp);
    ctrls.appendChild(lbl);
    topBar.appendChild(ctrls);
    el.appendChild(topBar);

    const tiersWrap = document.createElement('div');
    tiersWrap.className = 'pyramid-tiers-wrap';
    const total = node.tiers.length;

    node.tiers.forEach((tier, idx) => {
      const { tl, tr, bl, br } = getFunnelTrapezoid(mode, idx, total);
      const bg = sanitizeColor(tier.bg, FUNNEL_TIER_COLORS[idx % FUNNEL_TIER_COLORS.length]);

      const row = document.createElement('div');
      row.className = 'pyramid-tier';
      row.style.background = bg;
      row.style.clipPath = `polygon(${tl}% 0%, ${tr}% 0%, ${br}% 100%, ${bl}% 100%)`;

      const titleSpan = document.createElement('div');
      titleSpan.className = 'tier-title';
      titleSpan.contentEditable = 'false';
      titleSpan.spellcheck = false;
      titleSpan.textContent = tier.label || '';

      const subSpan = document.createElement('div');
      subSpan.className = 'tier-sub';
      subSpan.contentEditable = 'false';
      subSpan.spellcheck = false;
      subSpan.textContent = tier.sub ?? tier.stat ?? '';

      titleSpan.addEventListener('dblclick', (e) => { e.stopPropagation(); enterFieldEdit(node, el, titleSpan); });
      titleSpan.addEventListener('pointerdown', (e) => { if (titleSpan.isContentEditable) e.stopPropagation(); });
      titleSpan.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          titleSpan.contentEditable = 'false';
          enterFieldEdit(node, el, subSpan);
        }
      });
      titleSpan.addEventListener('input', () => {
        tier.label = titleSpan.innerText;
        scheduleAutosave();
      });
      titleSpan.addEventListener('blur', () => {
        titleSpan.contentEditable = 'false';
        el.classList.remove('is-editing');
        pushHistory();
      });

      subSpan.addEventListener('dblclick', (e) => { e.stopPropagation(); enterFieldEdit(node, el, subSpan); });
      subSpan.addEventListener('pointerdown', (e) => { if (subSpan.isContentEditable) e.stopPropagation(); });
      subSpan.addEventListener('input', () => {
        tier.sub = subSpan.innerText;
        scheduleAutosave();
      });
      subSpan.addEventListener('blur', () => {
        subSpan.contentEditable = 'false';
        el.classList.remove('is-editing');
        pushHistory();
      });

      row.addEventListener('dblclick', (e) => {
        if (e.target === titleSpan || e.target === subSpan) return;
        e.stopPropagation();
        enterFieldEdit(node, el, titleSpan);
      });

      row.append(titleSpan, subSpan);
      tiersWrap.appendChild(row);
    });

    el.appendChild(tiersWrap);
  } else if (node.kind === 'waterfall') {
    if (!Array.isArray(node.branches) || !node.branches.length) {
      node.branches = [
        { title: 'BÀI NGẮN', items: ['IG/Facebook Post', 'Threads'] },
        { title: 'SHORTS', items: ['Reels', 'Tiktok'] },
        { title: 'VIDEO DÀI', items: ['Youtube'] },
      ];
    }

    const bindInlineEdit = (domEl, onSave) => {
      domEl.contentEditable = 'false';
      domEl.spellcheck = false;
      domEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        selectItem('node', node.id);
        enterFieldEdit(node, el, domEl);
      });
      domEl.addEventListener('pointerdown', (e) => {
        if (domEl.isContentEditable) e.stopPropagation();
      });
      domEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          domEl.blur();
        }
      });
      domEl.addEventListener('input', () => {
        onSave(domEl.innerText);
        measureAndCacheNodeSize(node, el);
        updateArrowsForNode(node.id);
        scheduleAutosave();
      });
      domEl.addEventListener('blur', () => {
        domEl.contentEditable = 'false';
        el.classList.remove('is-editing');
        measureAndCacheNodeSize(node, el);
        updateArrowsForNode(node.id);
        pushHistory();
      });
    };

    const topBar = document.createElement('div');
    topBar.className = 'wf-top-bar';

    const headStack = document.createElement('div');
    headStack.className = 'wf-heading-stack';
    const titleEl = document.createElement('div');
    titleEl.className = 'wf-title';
    titleEl.textContent = node.title ?? 'CONTENT';
    bindInlineEdit(titleEl, (v) => { node.title = v; });

    const subEl = document.createElement('div');
    subEl.className = 'wf-subtitle';
    subEl.textContent = node.subtitle ?? 'WATERFALL';
    bindInlineEdit(subEl, (v) => { node.subtitle = v; });
    headStack.append(titleEl, subEl);
    topBar.appendChild(headStack);

    const ctrls = document.createElement('div');
    ctrls.className = 'table-controls';
    ctrls.addEventListener('pointerdown', (e) => e.stopPropagation());
    const lbl = document.createElement('label');
    lbl.className = 'tbl-dim-lbl';
    lbl.textContent = 'Số nhánh';
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.min = '1';
    inp.max = '8';
    inp.value = String(node.branches.length);
    inp.className = 'tbl-dim-input';
    inp.addEventListener('change', () => {
      const target = Math.min(8, Math.max(1, Number(inp.value) || 1));
      while (node.branches.length < target) {
        node.branches.push({ title: `NHÁNH ${node.branches.length + 1}`, items: ['Kênh đăng'] });
      }
      node.branches.length = target;
      node.w = Math.max(node.w, target * 145);
      renderAll();
      pushHistory();
    });
    lbl.appendChild(inp);
    ctrls.appendChild(lbl);
    topBar.appendChild(ctrls);
    el.appendChild(topBar);

    const rootPill = document.createElement('div');
    rootPill.className = 'wf-root-pill';
    rootPill.textContent = node.rootLabel ?? 'BÀI VIẾT DÀI';
    bindInlineEdit(rootPill, (v) => { node.rootLabel = v; });
    el.appendChild(rootPill);

    const stem = document.createElement('div');
    stem.className = 'wf-stem';
    el.appendChild(stem);

    const colsWrap = document.createElement('div');
    colsWrap.className = 'wf-cols';

    node.branches.forEach((br) => {
      if (!Array.isArray(br.items)) br.items = [];
      const col = document.createElement('div');
      col.className = 'wf-col';

      const colHead = document.createElement('div');
      colHead.className = 'wf-col-head';
      colHead.textContent = br.title || '';
      bindInlineEdit(colHead, (v) => { br.title = v; });
      col.appendChild(colHead);

      const itemsWrap = document.createElement('div');
      itemsWrap.className = 'wf-items';

      br.items.forEach((itemTxt, idx) => {
        const row = document.createElement('div');
        row.className = 'wf-item-row';

        const pill = document.createElement('div');
        pill.className = 'wf-item-pill';
        pill.textContent = itemTxt || '';
        bindInlineEdit(pill, (v) => { br.items[idx] = v; });

        const delBtn = document.createElement('button');
        delBtn.className = 'wf-item-del';
        delBtn.title = 'Xóa mục này';
        delBtn.textContent = '×';
        delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          br.items.splice(idx, 1);
          renderAll();
          pushHistory();
        });

        row.append(pill, delBtn);
        itemsWrap.appendChild(row);
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'wf-add-btn';
      addBtn.textContent = '+ Mục';
      addBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        br.items.push('Kênh mới');
        renderAll();
        pushHistory();
      });

      col.append(itemsWrap, addBtn);
      colsWrap.appendChild(col);
    });

    el.appendChild(colsWrap);
  } else if (node.kind === 'emoji') {
    el.style.height = `${node.h}px`;
    const glyph = document.createElement('div');
    glyph.className = 'emoji-glyph';
    glyph.style.fontSize = `${Math.max(24, Math.round(Math.min(node.w, node.h) * 0.72))}px`;
    glyph.textContent = node.emoji || '🔥';
    el.appendChild(glyph);

    const changeBtn = document.createElement('button');
    changeBtn.className = 'emoji-change-btn';
    changeBtn.textContent = 'Đổi';
    changeBtn.title = 'Chọn biểu tượng cảm xúc khác';
    changeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    changeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      selectItem('node', node.id);
      openEmojiPicker(node, el);
    });
    el.appendChild(changeBtn);
  } else if (node.kind === 'compare') {
    el.innerHTML = `
      <div class="compare-head" contenteditable="false" spellcheck="false" data-field="title"></div>
      <div class="compare-grid">
        <div class="compare-col compare-col-left">
          <div class="compare-col-title" contenteditable="false" spellcheck="false" data-field="leftTitle"></div>
          <div class="compare-col-body" contenteditable="false" spellcheck="false" data-field="leftBody"></div>
        </div>
        <div class="compare-col compare-col-right">
          <div class="compare-col-title" contenteditable="false" spellcheck="false" data-field="rightTitle"></div>
          <div class="compare-col-body" contenteditable="false" spellcheck="false" data-field="rightBody"></div>
        </div>
      </div>
    `;
    el.querySelector('[data-field="title"]').textContent = node.title ?? 'SO SÁNH TƯ DUY';
    el.querySelector('[data-field="leftTitle"]').textContent = node.leftTitle ?? '❌ Cách cũ / Sai lầm';
    el.querySelector('[data-field="rightTitle"]').textContent = node.rightTitle ?? '✅ Cách mới / Đúng';
    el.querySelector('[data-field="leftBody"]').textContent = node.leftBody || '';
    el.querySelector('[data-field="rightBody"]').textContent = node.rightBody || '';
  } else if (node.kind === 'mindmap') {
    renderMindmapInside(node, el);
  } else if (node.kind === 'orgchart') {
    renderOrgChartInside(node, el);
  }

  // Apply custom font, size, background & border if saved on node
  if (node.fontFamily) {
    if (!node.fontFamily.includes('Be Vietnam Pro') && !node.fontFamily.includes('JetBrains Mono')) {
      ensureExtraFontsLoaded();
    }
    el.style.fontFamily = node.fontFamily;
  }
  const bodyNode = el.querySelector('[data-field="body"]');
  if (bodyNode && node.fontSize) bodyNode.style.fontSize = `${node.fontSize}px`;
  applyNodeVisualStyles(node, el);

  // Batched rAF node re-measurement to prevent layout thrashing while typing
  let measureRaf = null;
  const scheduleNodeMeasure = () => {
    if (measureRaf) return;
    measureRaf = requestAnimationFrame(() => {
      measureRaf = null;
      if (node.kind === 'shape' && node.shapeType !== 'triangle') {
        const inner = el.querySelector('.shape-inner');
        if (inner && inner.scrollHeight + 24 > node.h) {
          node.h = inner.scrollHeight + 24;
          el.style.height = `${node.h}px`;
        }
      }
      measureAndCacheNodeSize(node, el);
      updateArrowsForNode(node.id);
    });
  };

  // Bind editable fields: double-click to edit, single-click anywhere to drag!
  el.querySelectorAll('[data-field]').forEach((fieldEl) => {
    const field = fieldEl.dataset.field;
    fieldEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectItem('node', node.id);
      enterFieldEdit(node, el, fieldEl);
    });
    fieldEl.addEventListener('paste', (e) => {
      const plain = e.clipboardData?.getData('text/plain');
      if (typeof plain === 'string') {
        e.preventDefault();
        document.execCommand('insertText', false, plain);
      }
    });
    fieldEl.addEventListener('keydown', (e) => {
      if ((field === 'title' || field === 'leftTitle' || field === 'rightTitle') && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const nextField = field === 'leftTitle' ? 'leftBody' : field === 'rightTitle' ? 'rightBody' : 'body';
        const bodyTarget = el.querySelector(`[data-field="${nextField}"]`);
        if (bodyTarget) {
          fieldEl.contentEditable = 'false';
          enterFieldEdit(node, el, bodyTarget);
          const range = document.createRange();
          range.selectNodeContents(bodyTarget);
          range.collapse(false);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } else {
          fieldEl.blur();
        }
      }
    });
    fieldEl.addEventListener('input', () => {
      node[field] = fieldEl.innerText;
      if (field === 'body') node.bodyHtml = sanitizeRichHtml(fieldEl.innerHTML);
      scheduleNodeMeasure();
      scheduleAutosave();
    });
    fieldEl.addEventListener('blur', () => {
      fieldEl.contentEditable = 'false';
      el.classList.remove('is-editing');
      if (node.kind === 'white' && field === 'title') {
        el.classList.toggle('no-title', !node.sticky && !(node.title || '').trim());
      }
      measureAndCacheNodeSize(node, el);
      updateArrowsForNode(node.id);
      pushHistory();
    });
    fieldEl.addEventListener('pointerdown', (e) => {
      if (fieldEl.isContentEditable) e.stopPropagation();
    });
  });

  // Double-clicking anywhere on the node opens its primary editable field (or image picker)
  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('input') || e.target.closest('button')) return;
    e.stopPropagation();
    if (node.kind === 'emoji') {
      openEmojiPicker(node, el);
      return;
    }
    if (node.kind === 'image') {
      const titleHit = e.target.closest('[data-field="title"]');
      if (titleHit) enterFieldEdit(node, el, titleHit);
      else el.querySelector('input[data-role="img-picker"]')?.click();
      return;
    }
    const targetField = e.target.closest('[data-field]')
      || el.querySelector('[data-field="body"]')
      || el.querySelector('[data-field="title"]');
    if (targetField) enterFieldEdit(node, el, targetField);
  });

  // Bind Funnelytics live numeric inputs (traffic, spend, price, cogs)
  el.querySelectorAll('.sim-input').forEach((inp) => {
    const key = inp.dataset.simKey;
    inp.addEventListener('pointerdown', (e) => e.stopPropagation());
    inp.addEventListener('input', () => {
      if (!node.sim) node.sim = {};
      node.sim[key] = parseSmartNumber(inp.value);
      recomputeMetrics();
      scheduleAutosave();
    });
    inp.addEventListener('blur', () => pushHistory());
  });

  // Connection ports (Triangle gets 3 exact vertex ports for corner-to-corner arrows!)
  const portList = node.kind === 'shape' && node.shapeType === 'triangle'
    ? ['tri-top', 'tri-bl', 'tri-br']
    : ['top', 'right', 'bottom', 'left'];
  portList.forEach((portName) => {
    const port = document.createElement('div');
    port.className = `port port-${portName}`;
    port.dataset.port = portName;
    port.dataset.nodeId = node.id;
    port.title = 'Kéo để nối mũi tên (hỗ trợ kéo nối giữa các góc tam giác)';
    port.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      startArrowDrag(node.id, portName);
    });
    el.appendChild(port);
  });

  // Resize handle
  const resizer = document.createElement('div');
  resizer.className = 'resize-handle';
  resizer.title = 'Kéo để đổi kích thước';
  resizer.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    startNodeResize(node, el, e);
  });
  el.appendChild(resizer);

  // Node drag / Arrow tool click
  el.addEventListener('pointerdown', (e) => {
    if (activeTool === 'pen' || activeTool === 'highlighter' || activeTool === 'laser') return;
    if (activeTool === 'pan' || spacePressed) return;
    e.stopPropagation();

    if (activeTool === 'arrow') {
      startArrowDrag(node.id, 'right');
      return;
    }

    if (e.shiftKey) {
      if (selectedIds.has(node.id)) selectedIds.delete(node.id);
      else selectedIds.add(node.id);
      selected = selectedIds.size ? { type: 'node', id: [...selectedIds][0] } : null;
      syncSelectionClasses();
      updateContextBar();
      return;
    }

    if (!selectedIds.has(node.id)) {
      selectItem('node', node.id);
    }
    if (e.target.isContentEditable || e.target.tagName === 'INPUT') return;
    startNodeDrag(node, el, e);
  });

  return el;
}

function renderTriangleCornerLines(node, cornerKey, box, focusIdx = -1) {
  const lines = Array.isArray(node.corners[cornerKey]) && node.corners[cornerKey].length
    ? node.corners[cornerKey]
    : [''];
  node.corners[cornerKey] = lines;
  box.innerHTML = '';

  lines.forEach((txt, idx) => {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'tri-line-input';
    inp.value = txt;
    inp.placeholder = `Dòng ${idx + 1}...`;
    inp.style.color = TRI_LINE_COLORS[idx % TRI_LINE_COLORS.length];
    inp.addEventListener('pointerdown', (e) => {
      selectItem('node', node.id, false);
      e.stopPropagation();
    });
    inp.addEventListener('input', () => {
      node.corners[cornerKey][idx] = inp.value;
      scheduleAutosave();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        node.corners[cornerKey].splice(idx + 1, 0, '');
        renderTriangleCornerLines(node, cornerKey, box, idx + 1);
        pushHistory();
      } else if (e.key === 'Backspace' && inp.value === '' && node.corners[cornerKey].length > 1) {
        e.preventDefault();
        node.corners[cornerKey].splice(idx, 1);
        renderTriangleCornerLines(node, cornerKey, box, Math.max(0, idx - 1));
        pushHistory();
      } else if (e.key === 'ArrowDown' && idx < node.corners[cornerKey].length - 1) {
        e.preventDefault();
        box.children[idx + 1]?.focus();
      } else if (e.key === 'ArrowUp' && idx > 0) {
        e.preventDefault();
        box.children[idx - 1]?.focus();
      }
    });
    inp.addEventListener('blur', () => pushHistory());
    box.appendChild(inp);
  });

  if (focusIdx >= 0 && box.children[focusIdx]) {
    box.children[focusIdx].focus();
  }
}

function formatRawInput(val) {
  if (!val) return '0';
  if (val >= 1_000_000 && val % 100_000 === 0) return `${(val / 1_000_000).toString().replace('.', ',')}tr`;
  if (val >= 1_000 && val % 1_000 === 0) return `${val / 1_000}k`;
  return String(val);
}

function syncSelectionClasses() {
  for (const [id, el] of nodeElMap.entries()) {
    el.classList.toggle('selected', selectedIds.has(id));
  }
}

function selectItem(type, id, updateVisuals = true) {
  const prev = selected;
  selected = type ? { type, id } : null;
  selectedIds.clear();
  if (type === 'node' && id) selectedIds.add(id);

  if (updateVisuals) {
    syncSelectionClasses();
    if (prev?.type === 'arrow') {
      const aDom = arrowDomMap.get(prev.id);
      if (aDom) {
        aDom.base.classList.remove('arrow-selected');
        aDom.flow?.classList.remove('arrow-selected');
        aDom.base2?.classList.remove('arrow-selected');
        aDom.flow2?.classList.remove('arrow-selected');
        aDom.badgeWrap.classList.remove('selected');
      }
    }
    if (selected?.type === 'arrow') {
      const aDom = arrowDomMap.get(selected.id);
      if (aDom) {
        aDom.base.classList.add('arrow-selected');
        aDom.flow?.classList.add('arrow-selected');
        aDom.base2?.classList.add('arrow-selected');
        aDom.flow2?.classList.add('arrow-selected');
        aDom.badgeWrap.classList.add('selected');
      }
    }
    if (prev?.type === 'stroke' || selected?.type === 'stroke') {
      renderAllStrokes();
    }
  }
  updateContextBar();
}

function updateContextBar() {
  if (!selected && selectedIds.size === 0) {
    contextBar.classList.add('hidden');
    textFormatBar.classList.add('hidden');
    activeEditNodeId = null;
    return;
  }
  contextBar.classList.remove('hidden');
  const isArrow = selected?.type === 'arrow';
  const isStroke = selected?.type === 'stroke';
  const multi = selectedIds.size >= 2;
  ctxFlowToggle.classList.toggle('hidden', !isArrow);
  $('ctxBiDirToggle').classList.toggle('hidden', !isArrow);
  if (isArrow) {
    const curArr = state.arrows.find((a) => a.id === selected.id);
    $('ctxBiDirToggle').textContent = curArr?.bidirectional ? '→ 1 chiều' : '↔ 2 chiều';
    if (curArr) {
      $('ctxBorderPicker').value = sanitizeColor(curArr.customColor, ACCENT_HEX[curArr.color || 'cyan'] || '#38bdf8');
    }
  }
  $('ctxDuplicate').classList.toggle('hidden', isArrow || isStroke);
  $('ctxBgGroup').classList.toggle('hidden', isArrow || isStroke);
  $('ctxBgSep').classList.toggle('hidden', isArrow || isStroke);
  $('ctxColors').classList.toggle('hidden', isStroke);
  $('ctxBorderPicker').closest('.color-wheel-wrap')?.classList.toggle('hidden', isStroke);
  $('ctxAlignGroup').classList.toggle('hidden', !multi || isStroke);

  const primaryNode = !isArrow && !isStroke && selected?.id ? nodeDataMap.get(selected.id) : null;
  const canReveal = Boolean(primaryNode && primaryNode.kind === 'white' && !multi);
  const revBtn = $('ctxRevealToggle');
  const revLinesBtn = $('ctxRevealLines');
  revBtn.classList.toggle('hidden', !canReveal);
  revLinesBtn.classList.toggle('hidden', !canReveal);
  if (canReveal) {
    const curMode = primaryNode.revealMode || (primaryNode.hiddenBody ? 'all' : 'none');
    revBtn.textContent = curMode === 'all' ? '👁 Mở hết' : '👁 Che hết';
    revLinesBtn.textContent = curMode === 'lines' ? '👁 Tắt che dòng' : '👁 Từng dòng';
  }

  const canHighlight = Boolean(primaryNode && primaryNode.kind === 'text' && !multi);
  const hlBtn = $('ctxHighlightToggle');
  hlBtn.classList.toggle('hidden', !canHighlight);
  if (canHighlight) {
    hlBtn.textContent = primaryNode.highlightText ? '🖍 Tắt dạ quang' : '🖍 Dạ quang';
  }

  if (primaryNode) {
    const rawBg = primaryNode.customBg && primaryNode.customBg !== 'transparent' ? primaryNode.customBg : '';
    $('ctxBgPicker').value = rawBg || (primaryNode.sticky ? (STICKY_PALETTE[primaryNode.color || 'amber']?.bg || '#fef9c3') : (primaryNode.kind === 'white' || primaryNode.kind === 'shape' ? '#ffffff' : '#131126'));
    $('ctxBorderPicker').value = primaryNode.customBorder || ACCENT_HEX[primaryNode.color || 'cyan'] || '#38bdf8';
  }
}

function alignSelectedNodes(mode) {
  const nodes = [...selectedIds].map((id) => nodeDataMap.get(id)).filter(Boolean);
  if (nodes.length < 2) return;

  if (mode === 'left') {
    const minX = Math.min(...nodes.map((n) => n.x));
    nodes.forEach((n) => { n.x = minX; });
  } else if (mode === 'centerH') {
    const avgCx = nodes.reduce((sum, n) => sum + n.x + getCachedNodeSize(n).w / 2, 0) / nodes.length;
    nodes.forEach((n) => { n.x = Math.round(avgCx - getCachedNodeSize(n).w / 2); });
  } else if (mode === 'top') {
    const minY = Math.min(...nodes.map((n) => n.y));
    nodes.forEach((n) => { n.y = minY; });
  } else if (mode === 'centerV') {
    const avgCy = nodes.reduce((sum, n) => sum + n.y + getCachedNodeSize(n).h / 2, 0) / nodes.length;
    nodes.forEach((n) => { n.y = Math.round(avgCy - getCachedNodeSize(n).h / 2); });
  } else if (mode === 'distH' && nodes.length >= 3) {
    nodes.sort((a, b) => a.x - b.x);
    const first = nodes[0].x;
    const last = nodes[nodes.length - 1].x;
    const step = (last - first) / (nodes.length - 1);
    nodes.forEach((n, i) => { n.x = Math.round(first + step * i); });
  } else if (mode === 'distV' && nodes.length >= 3) {
    nodes.sort((a, b) => a.y - b.y);
    const first = nodes[0].y;
    const last = nodes[nodes.length - 1].y;
    const step = (last - first) / (nodes.length - 1);
    nodes.forEach((n, i) => { n.y = Math.round(first + step * i); });
  } else if (mode === 'distH' && nodes.length === 2) {
    nodes.sort((a, b) => a.x - b.x);
    const w0 = getCachedNodeSize(nodes[0]).w;
    nodes[1].x = nodes[0].x + w0 + 48;
  } else if (mode === 'distV' && nodes.length === 2) {
    nodes.sort((a, b) => a.y - b.y);
    const h0 = getCachedNodeSize(nodes[0]).h;
    nodes[1].y = nodes[0].y + h0 + 36;
  }

  nodes.forEach((n) => {
    const el = nodeElMap.get(n.id);
    if (el) el.style.transform = `translate(${n.x}px, ${n.y}px)`;
    updateArrowsForNode(n.id);
  });
  pushHistory();
  showToast('Đã căn thẳng hàng');
}

function showTextFormatBar(node) {
  if (!node || ['pyramid', 'waterfall', 'table', 'emoji', 'mindmap', 'orgchart'].includes(node.kind)) {
    textFormatBar.classList.add('hidden');
    return;
  }
  textFormatBar.classList.remove('hidden');
  $('tfFont').value = node.fontFamily || "'Be Vietnam Pro', sans-serif";
  $('tfSize').value = String(node.fontSize || (node.kind === 'text' ? 22 : 15));
}

function syncActiveNodeRichText() {
  const id = activeEditNodeId || (selected?.type === 'node' ? selected.id : null);
  const n = state.nodes.find((x) => x.id === id);
  const el = id ? nodeElMap.get(id) : null;
  if (!n || !el) return;
  const titleEl = el.querySelector('[data-field="title"]');
  const bodyEl = el.querySelector('[data-field="body"]');
  if (titleEl) n.title = titleEl.innerText;
  if (bodyEl) {
    n.body = bodyEl.innerText;
    n.bodyHtml = bodyEl.innerHTML;
  }
  measureAndCacheNodeSize(n, el);
  updateArrowsForNode(n.id);
  pushHistory();
}

// =========================================================
// RIGHT-CLICK CONTEXT MENU
// =========================================================
function closeCtxMenu() {
  ctxMenu.classList.add('hidden');
}

function openCtxMenu(clientX, clientY, itemsHtml, bindFn) {
  ctxMenu.innerHTML = itemsHtml;
  ctxMenu.classList.remove('hidden');
  const mw = ctxMenu.offsetWidth || 230;
  const mh = ctxMenu.offsetHeight || 240;
  const left = Math.min(clientX, window.innerWidth - mw - 12);
  const top = Math.min(clientY, window.innerHeight - mh - 12);
  ctxMenu.style.left = `${Math.max(8, left)}px`;
  ctxMenu.style.top = `${Math.max(8, top)}px`;
  bindFn();
}

function buildColorRowHtml() {
  return `
    <div class="ctx-menu-colors">
      <span>Màu thẻ</span>
      <div class="ctx-menu-swatches">
        <button class="swatch" data-c="cyan" style="--c:#38bdf8" title="Xanh dương"></button>
        <button class="swatch" data-c="violet" style="--c:#a855f7" title="Tím"></button>
        <button class="swatch" data-c="pink" style="--c:#f43f5e" title="Hồng"></button>
        <button class="swatch" data-c="green" style="--c:#22c55e" title="Xanh lá"></button>
        <button class="swatch" data-c="amber" style="--c:#f59e0b" title="Vàng cam"></button>
      </div>
    </div>
  `;
}

function toggleStickyStyle(nodeId) {
  const n = state.nodes.find((x) => x.id === nodeId);
  if (!n || n.kind !== 'white') return;
  n.sticky = !n.sticky;
  if (n.sticky && !n.color) n.color = 'amber';
  renderAll();
  pushHistory();
}

// =========================================================
// 60FPS NODE DRAG & RESIZE (rAF + INCREMENTAL ARROW UPDATE)
// =========================================================
// Reusable SVG guide lines (zero DOM allocation during 60fps drag)
const guideV = document.createElementNS('http://www.w3.org/2000/svg', 'line');
guideV.setAttribute('class', 'snap-guide hidden');
const guideH = document.createElementNS('http://www.w3.org/2000/svg', 'line');
guideH.setAttribute('class', 'snap-guide hidden');
guidesGroup.append(guideV, guideH);

function clearSnapGuides() {
  guideV.classList.add('hidden');
  guideH.classList.add('hidden');
}

function computeSnapForDrag(primaryNode, rawX, rawY, draggedIdSet) {
  const SNAP = 9;
  const pSz = getCachedNodeSize(primaryNode);
  const pW = pSz.w;
  const pH = pSz.h;
  const pCx = rawX + pW / 2;
  const pCy = rawY + pH / 2;

  let snapX = rawX;
  let snapY = rawY;
  let bestDx = SNAP + 1;
  let bestDy = SNAP + 1;
  let vGuide = null; // { x, y1, y2 }
  let hGuide = null; // { y, x1, x2 }

  for (const other of state.nodes) {
    if (draggedIdSet.has(other.id)) continue;
    const oSz = getCachedNodeSize(other);
    const oCx = other.x + oSz.w / 2;
    const oCy = other.y + oSz.h / 2;

    // Vertical axis alignment (center-to-center prioritized, then left/right edges)
    const xChecks = [
      { diff: Math.abs(pCx - oCx), targetX: Math.round(oCx - pW / 2), lineX: oCx, prio: 0 },
      { diff: Math.abs(rawX - other.x), targetX: other.x, lineX: other.x, prio: 1 },
      { diff: Math.abs(rawX + pW - (other.x + oSz.w)), targetX: Math.round(other.x + oSz.w - pW), lineX: other.x + oSz.w, prio: 1 },
    ];
    for (const c of xChecks) {
      if (c.diff <= SNAP && (c.diff < bestDx || (c.diff === bestDx && c.prio === 0))) {
        bestDx = c.diff;
        snapX = c.targetX;
        vGuide = {
          x: Math.round(c.lineX),
          y1: Math.min(rawY, other.y) - 24,
          y2: Math.max(rawY + pH, other.y + oSz.h) + 24,
        };
      }
    }

    // Horizontal axis alignment (center-to-center prioritized, then top/bottom edges)
    const yChecks = [
      { diff: Math.abs(pCy - oCy), targetY: Math.round(oCy - pH / 2), lineY: oCy, prio: 0 },
      { diff: Math.abs(rawY - other.y), targetY: other.y, lineY: other.y, prio: 1 },
      { diff: Math.abs(rawY + pH - (other.y + oSz.h)), targetY: Math.round(other.y + oSz.h - pH), lineY: other.y + oSz.h, prio: 1 },
    ];
    for (const c of yChecks) {
      if (c.diff <= SNAP && (c.diff < bestDy || (c.diff === bestDy && c.prio === 0))) {
        bestDy = c.diff;
        snapY = c.targetY;
        hGuide = {
          y: Math.round(c.lineY),
          x1: Math.min(rawX, other.x) - 24,
          x2: Math.max(rawX + pW, other.x + oSz.w) + 24,
        };
      }
    }
  }

  if (vGuide) {
    guideV.setAttribute('x1', vGuide.x);
    guideV.setAttribute('x2', vGuide.x);
    guideV.setAttribute('y1', vGuide.y1);
    guideV.setAttribute('y2', vGuide.y2);
    guideV.classList.remove('hidden');
  } else {
    guideV.classList.add('hidden');
  }

  if (hGuide) {
    guideH.setAttribute('y1', hGuide.y);
    guideH.setAttribute('y2', hGuide.y);
    guideH.setAttribute('x1', hGuide.x1);
    guideH.setAttribute('x2', hGuide.x2);
    guideH.classList.remove('hidden');
  } else {
    guideH.classList.add('hidden');
  }

  return { x: snapX, y: snapY };
}

function startNodeDrag(node, el, startEvent) {
  const startWorld = screenToWorld(startEvent.clientX, startEvent.clientY);
  const groupIds = selectedIds.size > 1 && selectedIds.has(node.id) ? [...selectedIds] : [node.id];
  const draggedIdSet = new Set(groupIds);
  const groupItems = groupIds
    .map((id) => ({ n: nodeDataMap.get(id), el: nodeElMap.get(id) }))
    .filter((item) => item.n && item.el)
    .map((item) => ({ ...item, ox: item.n.x, oy: item.n.y }));
  const primaryItem = groupItems.find((it) => it.n.id === node.id) || groupItems[0];

  let moved = false;
  let rafId = null;
  let dxLatest = 0;
  let dyLatest = 0;

  groupItems.forEach((it) => it.el.classList.add('dragging'));
  document.body.classList.add('dragging');

  const flush = () => {
    rafId = null;
    const rawX = Math.round(primaryItem.ox + dxLatest);
    const rawY = Math.round(primaryItem.oy + dyLatest);
    const snapped = computeSnapForDrag(primaryItem.n, rawX, rawY, draggedIdSet);
    const finalDx = snapped.x - primaryItem.ox;
    const finalDy = snapped.y - primaryItem.oy;

    for (const it of groupItems) {
      it.n.x = Math.round(it.ox + finalDx);
      it.n.y = Math.round(it.oy + finalDy);
      it.el.style.transform = `translate(${it.n.x}px, ${it.n.y}px)`;
      updateArrowsForNode(it.n.id);
    }
  };

  const onMove = (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    dxLatest = pt.x - startWorld.x;
    dyLatest = pt.y - startWorld.y;
    if (Math.abs(dxLatest) > 2 || Math.abs(dyLatest) > 2) moved = true;
    if (!rafId) rafId = requestAnimationFrame(flush);
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (rafId) {
      cancelAnimationFrame(rafId);
      flush();
    }
    clearSnapGuides();
    groupItems.forEach((it) => it.el.classList.remove('dragging'));
    document.body.classList.remove('dragging');
    if (moved) pushHistory();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function startNodeResize(node, el, startEvent) {
  const startWorld = screenToWorld(startEvent.clientX, startEvent.clientY);
  const curSize = getCachedNodeSize(node);
  const origW = curSize.w;
  const origH = curSize.h;
  let rafId = null;

  document.body.classList.add('dragging');

  const onMove = (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    node.w = Math.max(80, Math.round(origW + (pt.x - startWorld.x)));
    node.h = Math.max(40, Math.round(origH + (pt.y - startWorld.y)));
    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        el.style.width = `${node.w}px`;
        el.style.minHeight = `${node.h}px`;
        if (node.kind === 'shape' || node.kind === 'image' || node.kind === 'video' || node.kind === 'table' || node.kind === 'pyramid' || node.kind === 'emoji') {
          el.style.height = `${node.h}px`;
        }
        if (node.kind === 'emoji') {
          const glyph = el.querySelector('.emoji-glyph');
          if (glyph) glyph.style.fontSize = `${Math.max(24, Math.round(Math.min(node.w, node.h) * 0.72))}px`;
        }
        nodeSizeCache.set(node.id, { w: node.w, h: node.h });
        updateArrowsForNode(node.id);
      });
    }
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    document.body.classList.remove('dragging');
    measureAndCacheNodeSize(node, el);
    updateArrowsForNode(node.id);
    pushHistory();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// =========================================================
// PERSISTENT SVG ARROWS (ZERO DOM REBUILD DURING DRAG)
// =========================================================
function getPortPoint(node, port) {
  const { w, h } = getCachedNodeSize(node);
  switch (port) {
    case 'tri-top': return { x: node.x + w * 0.5, y: node.y + h * 0.04 };
    case 'tri-bl':  return { x: node.x + w * 0.04, y: node.y + h * 0.95 };
    case 'tri-br':  return { x: node.x + w * 0.96, y: node.y + h * 0.95 };
    case 'top':     return { x: node.x + w / 2, y: node.y };
    case 'bottom':  return { x: node.x + w / 2, y: node.y + h };
    case 'left':    return { x: node.x, y: node.y + h / 2 };
    case 'right':
    default:        return { x: node.x + w, y: node.y + h / 2 };
  }
}

function getBestPorts(fromNode, toNode) {
  const a = getCachedNodeSize(fromNode);
  const b = getCachedNodeSize(toNode);
  const dx = (toNode.x + b.w / 2) - (fromNode.x + a.w / 2);
  const dy = (toNode.y + b.h / 2) - (fromNode.y + a.h / 2);
  const pFrom = fromNode.kind === 'shape' && fromNode.shapeType === 'triangle'
    ? (dy < -40 ? 'tri-top' : dx >= 0 ? 'tri-br' : 'tri-bl')
    : (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top'));
  const pTo = toNode.kind === 'shape' && toNode.shapeType === 'triangle'
    ? (dy > 40 ? 'tri-top' : dx >= 0 ? 'tri-bl' : 'tri-br')
    : (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'left' : 'right') : (dy >= 0 ? 'top' : 'bottom'));
  return [pFrom, pTo];
}

function computeBezier(p1, port1, p2, port2, laneOffset = 0) {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const offset = Math.min(125, Math.max(42, dist * 0.35));
  const dir = (port) => {
    if (port === 'right') return { x: offset, y: 0 };
    if (port === 'left') return { x: -offset, y: 0 };
    if (port === 'bottom') return { x: 0, y: offset };
    if (port === 'tri-top') return { x: 0, y: -offset * 0.65 };
    if (port === 'tri-bl') return { x: -offset * 0.6, y: offset * 0.5 };
    if (port === 'tri-br') return { x: offset * 0.6, y: offset * 0.5 };
    return { x: 0, y: -offset };
  };

  // Perpendicular normal vector for parallel multi-lane / 2-row bidirectional curves
  const nx = dist > 1 ? -(p2.y - p1.y) / dist : 0;
  const ny = dist > 1 ? (p2.x - p1.x) / dist : -1;
  const sp1 = { x: p1.x + nx * laneOffset, y: p1.y + ny * laneOffset };
  const sp2 = { x: p2.x + nx * laneOffset, y: p2.y + ny * laneOffset };

  const d1 = dir(port1);
  const d2 = dir(port2);
  const bow = laneOffset * 1.4;
  const c1 = { x: sp1.x + d1.x + nx * bow, y: sp1.y + d1.y + ny * bow };
  const c2 = { x: sp2.x + d2.x + nx * bow, y: sp2.y + d2.y + ny * bow };
  const mid = {
    x: Math.round(0.125 * sp1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * sp2.x),
    y: Math.round(0.125 * sp1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * sp2.y),
  };
  return {
    d: `M ${sp1.x} ${sp1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${sp2.x} ${sp2.y}`,
    sp1,
    sp2,
    c1,
    c2,
    mid,
  };
}

function getArrowPairKey(a) {
  const end1 = `${a.from}:${a.fromPort || 'right'}`;
  const end2 = `${a.to}:${a.toPort || 'left'}`;
  return end1 < end2 ? `${end1}|${end2}` : `${end2}|${end1}`;
}

function computeArrowLaneOffsets() {
  const groups = new Map();
  for (const a of state.arrows) {
    const k = getArrowPairKey(a);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a.id);
  }
  const offsets = new Map();
  for (const ids of groups.values()) {
    const n = ids.length;
    ids.forEach((id, idx) => {
      offsets.set(id, n === 1 ? 0 : (idx - (n - 1) / 2) * 18);
    });
  }
  return offsets;
}

function renderArrows() {
  arrowsGroup.innerHTML = '';
  arrowLabelsLayer.innerHTML = '';
  arrowDomMap.clear();
  nodeArrowsIdx.clear();

  const laneOffsets = computeArrowLaneOffsets();
  const svgFrag = document.createDocumentFragment();
  const lblFrag = document.createDocumentFragment();

  for (const arrow of state.arrows) {
    const fromNode = nodeDataMap.get(arrow.from);
    const toNode = nodeDataMap.get(arrow.to);
    if (!fromNode || !toNode) continue;

    // Index connected arrows by nodeId for O(degree) drag updates
    if (!nodeArrowsIdx.has(arrow.from)) nodeArrowsIdx.set(arrow.from, new Set());
    if (!nodeArrowsIdx.has(arrow.to)) nodeArrowsIdx.set(arrow.to, new Set());
    nodeArrowsIdx.get(arrow.from).add(arrow.id);
    nodeArrowsIdx.get(arrow.to).add(arrow.id);

    const p1 = getPortPoint(fromNode, arrow.fromPort || 'right');
    const p2 = getPortPoint(toNode, arrow.toPort || 'left');
    const baseLane = laneOffsets.get(arrow.id) || 0;
    const colorKey = arrow.color || 'cyan';
    const hex = arrow.customColor
      ? sanitizeColor(arrow.customColor, ACCENT_HEX[colorKey] || ACCENT_HEX.cyan)
      : (ACCENT_HEX[colorKey] || ACCENT_HEX.cyan);
    const isSel = selected?.type === 'arrow' && selected.id === arrow.id;

    // Bidirectional renders 2 parallel rows in 2 distinct colors!
    const lane1 = arrow.bidirectional ? baseLane - 9 : baseLane;
    const { d, mid } = computeBezier(p1, arrow.fromPort || 'right', p2, arrow.toPort || 'left', lane1);

    const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('class', 'arrow-hit');
    hit.dataset.arrowId = arrow.id;
    hit.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      selectItem('arrow', arrow.id);
    });
    svgFrag.appendChild(hit);

    const base = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    base.setAttribute('d', d);
    base.setAttribute('class', `arrow-path${isSel ? ' arrow-selected' : ''}`);
    base.setAttribute('stroke', hex);
    base.setAttribute('stroke-opacity', arrow.animated ? '0.42' : '0.95');
    base.setAttribute('marker-end', ensureArrowMarker(hex, arrow.customColor ? arrow.id : ''));
    svgFrag.appendChild(base);

    let flow = null;
    if (arrow.animated) {
      flow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      flow.setAttribute('d', d);
      flow.setAttribute('class', `arrow-flow${isSel ? ' arrow-selected' : ''}`);
      flow.setAttribute('stroke', hex);
      svgFrag.appendChild(flow);
    }

    // 2nd parallel return line in a distinct 2nd color when bidirectional
    let hit2 = null;
    let base2 = null;
    let flow2 = null;
    let labelMid = mid;
    if (arrow.bidirectional) {
      const color2 = arrow.color2 || getPairedSecondColor(colorKey);
      const hex2 = ACCENT_HEX[color2] || ACCENT_HEX.amber;
      const lane2 = baseLane + 9;
      const rev = computeBezier(p2, arrow.toPort || 'left', p1, arrow.fromPort || 'right', -lane2);

      hit2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hit2.setAttribute('d', rev.d);
      hit2.setAttribute('class', 'arrow-hit');
      hit2.dataset.arrowId = arrow.id;
      hit2.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        selectItem('arrow', arrow.id);
      });
      svgFrag.appendChild(hit2);

      base2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      base2.setAttribute('d', rev.d);
      base2.setAttribute('class', `arrow-path${isSel ? ' arrow-selected' : ''}`);
      base2.setAttribute('stroke', hex2);
      base2.setAttribute('stroke-opacity', arrow.animated ? '0.42' : '0.95');
      base2.setAttribute('marker-end', ensureArrowMarker(hex2));
      svgFrag.appendChild(base2);

      if (arrow.animated) {
        flow2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        flow2.setAttribute('d', rev.d);
        flow2.setAttribute('class', `arrow-flow${isSel ? ' arrow-selected' : ''}`);
        flow2.setAttribute('stroke', hex2);
        svgFrag.appendChild(flow2);
      }

      labelMid = {
        x: Math.round((mid.x + rev.mid.x) / 2),
        y: Math.round((mid.y + rev.mid.y) / 2),
      };
    }

    // Arrow badge wrapper (Label + Funnelytics CR% input)
    const badgeWrap = document.createElement('div');
    badgeWrap.className = `arrow-badge-wrap${isSel ? ' selected' : ''}`;
    badgeWrap.dataset.arrowId = arrow.id;
    badgeWrap.style.transform = `translate(${labelMid.x}px, ${labelMid.y}px) translate(-50%, -50%)`;

    const lbl = document.createElement('div');
    lbl.className = `arrow-label${arrow.label ? ' has-text' : ''}`;
    lbl.contentEditable = 'true';
    lbl.spellcheck = false;
    lbl.textContent = arrow.label || '';
    lbl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      selectItem('arrow', arrow.id, false);
    });
    lbl.addEventListener('input', () => {
      arrow.label = lbl.textContent.trim();
      lbl.classList.toggle('has-text', Boolean(arrow.label));
      scheduleAutosave();
    });
    lbl.addEventListener('blur', () => pushHistory());
    badgeWrap.appendChild(lbl);

    // Show editable CR% pill whenever arrow connects simulation nodes
    if (fromNode.simRole !== 'note' && toNode.simRole !== 'note') {
      const crPill = document.createElement('div');
      crPill.className = 'arrow-cr-pill';
      crPill.title = 'Tỷ lệ chuyển đổi (%) sang bước kế tiếp';
      const crInp = document.createElement('input');
      crInp.className = 'arrow-cr-input';
      crInp.type = 'text';
      crInp.value = typeof arrow.cr === 'number' ? String(arrow.cr) : '100';
      crInp.addEventListener('pointerdown', (e) => e.stopPropagation());
      crInp.addEventListener('input', () => {
        arrow.cr = parseSmartNumber(crInp.value);
        recomputeMetrics();
        scheduleAutosave();
      });
      crInp.addEventListener('blur', () => pushHistory());
      crPill.appendChild(crInp);
      crPill.appendChild(document.createTextNode('%'));
      badgeWrap.appendChild(crPill);
    }

    lblFrag.appendChild(badgeWrap);
    arrowDomMap.set(arrow.id, { arrow, hit, base, flow, hit2, base2, flow2, badgeWrap, baseLane });
  }

  arrowsGroup.appendChild(svgFrag);
  arrowLabelsLayer.appendChild(lblFrag);
}

// Fast O(degree) update during node drag — zero Map allocation at 60Hz!
function updateArrowsForNode(nodeId) {
  const arrowIds = nodeArrowsIdx.get(nodeId);
  if (!arrowIds || arrowIds.size === 0) return;

  for (const aid of arrowIds) {
    const entry = arrowDomMap.get(aid);
    if (!entry) continue;
    const { arrow, hit, base, flow, hit2, base2, flow2, badgeWrap, baseLane } = entry;
    const fromNode = nodeDataMap.get(arrow.from);
    const toNode = nodeDataMap.get(arrow.to);
    if (!fromNode || !toNode) continue;

    const p1 = getPortPoint(fromNode, arrow.fromPort || 'right');
    const p2 = getPortPoint(toNode, arrow.toPort || 'left');
    const lane1 = arrow.bidirectional ? (baseLane || 0) - 9 : (baseLane || 0);
    const { d, mid } = computeBezier(p1, arrow.fromPort || 'right', p2, arrow.toPort || 'left', lane1);

    hit.setAttribute('d', d);
    base.setAttribute('d', d);
    if (flow) flow.setAttribute('d', d);

    let labelMid = mid;
    if (arrow.bidirectional && base2) {
      const lane2 = (baseLane || 0) + 9;
      const rev = computeBezier(p2, arrow.toPort || 'left', p1, arrow.fromPort || 'right', -lane2);
      if (hit2) hit2.setAttribute('d', rev.d);
      base2.setAttribute('d', rev.d);
      if (flow2) flow2.setAttribute('d', rev.d);
      labelMid = {
        x: Math.round((mid.x + rev.mid.x) / 2),
        y: Math.round((mid.y + rev.mid.y) / 2),
      };
    }
    badgeWrap.style.transform = `translate(${labelMid.x}px, ${labelMid.y}px) translate(-50%, -50%)`;
  }
}

function startArrowDrag(fromId, fromPort) {
  const fromNode = state.nodes.find((n) => n.id === fromId);
  if (!fromNode) return;
  const p1 = getPortPoint(fromNode, fromPort);
  tempArrow.classList.remove('hidden');

  let rafId = null;
  let lastPt = p1;

  const onMove = (e) => {
    lastPt = screenToWorld(e.clientX, e.clientY);
    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const { d } = computeBezier(p1, fromPort, lastPt, 'left');
        tempArrow.setAttribute('d', d);
      });
    }
  };

  const onUp = (e) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (rafId) cancelAnimationFrame(rafId);
    tempArrow.classList.add('hidden');

    const dropEl = document.elementFromPoint(e.clientX, e.clientY);
    const portEl = dropEl?.closest('.port');
    const targetEl = dropEl?.closest('.node');
    if (targetEl) {
      const toNode = state.nodes.find((n) => n.id === targetEl.dataset.id);
      if (toNode) {
        let bestFrom = fromPort;
        let bestTo = portEl?.dataset.port || null;

        // Allow connecting 2 different corners of the SAME triangle!
        if (toNode.id === fromId) {
          if (fromNode.kind !== 'shape' || fromNode.shapeType !== 'triangle') return;
          if (!bestTo || bestTo === fromPort) {
            // Snap to nearest other triangle vertex
            const candidates = ['tri-top', 'tri-bl', 'tri-br'].filter((p) => p !== fromPort);
            let minD = Infinity;
            for (const c of candidates) {
              const cp = getPortPoint(toNode, c);
              const d = Math.hypot(cp.x - lastPt.x, cp.y - lastPt.y);
              if (d < minD) { minD = d; bestTo = c; }
            }
          }
          if (!bestTo || bestTo === fromPort) return;
        } else {
          if (!bestTo) {
            const pair = getBestPorts(fromNode, toNode);
            bestFrom = activeTool === 'arrow' ? pair[0] : fromPort;
            bestTo = pair[1];
          }
        }

        // Auto-assign distinct color when adding 2nd, 3rd, ... parallel arrows between the same pair!
        const candidateKey = getArrowPairKey({ from: fromNode.id, fromPort: bestFrom, to: toNode.id, toPort: bestTo });
        const existingCount = state.arrows.filter((a) => getArrowPairKey(a) === candidateKey).length;
        const autoColor = existingCount === 0
          ? (fromNode.color || 'cyan')
          : ARROW_COLOR_CYCLE[(ARROW_COLOR_CYCLE.indexOf(fromNode.color || 'cyan') + existingCount) % ARROW_COLOR_CYCLE.length];

        const defaultCr = toNode.simRole === 'offer' ? 10 : toNode.simRole === 'page' ? 30 : 100;
        const newArrow = {
          id: uid('arr'),
          from: fromNode.id,
          fromPort: bestFrom,
          to: toNode.id,
          toPort: bestTo,
          color: autoColor,
          color2: getPairedSecondColor(autoColor),
          cr: defaultCr,
          label: '',
          animated: true,
          bidirectional: false,
        };
        state.arrows.push(newArrow);
        selectItem('arrow', newArrow.id, false);
        renderArrows();
        recomputeMetrics();
        updateContextBar();
        pushHistory();
        showToast('Đã nối mũi tên (bấm ↔ 2 chiều nếu cần mũi tên 2 đầu)');
      }
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// =========================================================
// VIEWPORT-SIZED DPR PEN CANVAS (INCREMENTAL O(1) DRAWING)
// =========================================================
function resizeOverlayCanvases() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;

  drawCanvas.width = w * dpr;
  drawCanvas.height = h * dpr;
  drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  laserCanvas.width = w * dpr;
  laserCanvas.height = h * dpr;
  laserCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  renderAllStrokes();
}

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function findStrokeAtPoint(worldPt) {
  for (let i = state.strokes.length - 1; i >= 0; i--) {
    const s = state.strokes[i];
    if (!s.points || s.points.length < 2) continue;
    const width = s.isHighlighter ? s.size * 3.4 : s.size;
    const threshold = Math.max(10, width / 2 + 6) / state.zoom;
    for (let j = 1; j < s.points.length; j++) {
      const d = pointToSegmentDist(
        worldPt.x,
        worldPt.y,
        s.points[j - 1].x,
        s.points[j - 1].y,
        s.points[j].x,
        s.points[j].y
      );
      if (d <= threshold) return s;
    }
  }
  return null;
}

let drawCanvasHasPixels = false;
function renderAllStrokes() {
  if (!state.strokes.length) {
    if (drawCanvasHasPixels) {
      drawCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      drawCanvasHasPixels = false;
    }
    return;
  }
  drawCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  drawCanvasHasPixels = true;

  drawCtx.save();
  drawCtx.translate(state.pan.x, state.pan.y);
  drawCtx.scale(state.zoom, state.zoom);
  for (const s of state.strokes) {
    if (selected?.type === 'stroke' && selected.id === s.id) {
      drawStrokeSelectionHalo(drawCtx, s);
    }
    drawStrokePath(drawCtx, s);
  }
  drawCtx.restore();
}

function drawStrokeSelectionHalo(ctx, s) {
  if (!s.points || s.points.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = (s.isHighlighter ? s.size * 3.4 : s.size) + 10 / state.zoom;
  ctx.beginPath();
  ctx.moveTo(s.points[0].x, s.points[0].y);
  for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i].x, s.points[i].y);
  ctx.stroke();
  ctx.restore();
}

function drawStrokePath(ctx, s) {
  if (!s.points || s.points.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.isHighlighter ? s.size * 3.4 : s.size;
  ctx.globalAlpha = s.isHighlighter ? 0.34 : 1;

  ctx.beginPath();
  ctx.moveTo(s.points[0].x, s.points[0].y);
  for (let i = 1; i < s.points.length - 1; i++) {
    const mx = (s.points[i].x + s.points[i + 1].x) / 2;
    const my = (s.points[i].y + s.points[i + 1].y) / 2;
    ctx.quadraticCurveTo(s.points[i].x, s.points[i].y, mx, my);
  }
  const last = s.points[s.points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

// Incremental segment drawing + Eraser swipe on drawCanvas
let activeStroke = null;
drawCanvas.addEventListener('pointerdown', (e) => {
  if (spacePressed || e.button === 1) return;

  if (activeTool === 'eraser') {
    e.stopPropagation();
    let erasedAny = false;
    const tryErase = (ev) => {
      const hit = findStrokeAtPoint(screenToWorld(ev.clientX, ev.clientY));
      if (hit) {
        state.strokes = state.strokes.filter((s) => s.id !== hit.id);
        if (selected?.type === 'stroke' && selected.id === hit.id) selectItem(null);
        renderAllStrokes();
        erasedAny = true;
      }
    };
    tryErase(e);
    const onMove = (ev) => tryErase(ev);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (erasedAny) pushHistory();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return;
  }

  if (activeTool !== 'pen' && activeTool !== 'highlighter') return;
  e.stopPropagation();

  const pt = screenToWorld(e.clientX, e.clientY);
  activeStroke = {
    id: uid('str'),
    color: penColor,
    size: penSize,
    isHighlighter: activeTool === 'highlighter',
    points: [pt],
  };
  state.strokes.push(activeStroke);

  let hlRaf = null;
  const onMove = (ev) => {
    if (!activeStroke) return;
    const p = screenToWorld(ev.clientX, ev.clientY);
    const prev = activeStroke.points[activeStroke.points.length - 1];
    if (Math.hypot(p.x - prev.x, p.y - prev.y) < 2) return;
    activeStroke.points.push(p);

    if (activeStroke.isHighlighter) {
      if (!hlRaf) {
        hlRaf = requestAnimationFrame(() => {
          hlRaf = null;
          renderAllStrokes();
        });
      }
    } else {
      drawCanvasHasPixels = true;
      drawCtx.save();
      drawCtx.translate(state.pan.x, state.pan.y);
      drawCtx.scale(state.zoom, state.zoom);
      drawCtx.lineCap = 'round';
      drawCtx.lineJoin = 'round';
      drawCtx.strokeStyle = activeStroke.color;
      drawCtx.lineWidth = activeStroke.size;
      drawCtx.beginPath();
      drawCtx.moveTo(prev.x, prev.y);
      drawCtx.lineTo(p.x, p.y);
      drawCtx.stroke();
      drawCtx.restore();
    }
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (hlRaf) {
      cancelAnimationFrame(hlRaf);
      hlRaf = null;
      renderAllStrokes();
    }
    if (activeStroke && activeStroke.points.length === 1) {
      activeStroke.points.push({ x: pt.x + 0.5, y: pt.y + 0.5 });
      renderAllStrokes();
    }
    activeStroke = null;
    pushHistory();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
});

// =========================================================
// FADING LASER POINTER (LIGHTWEIGHT 60FPS)
// =========================================================
let laserPoints = [];
let laserCursor = null;
let laserDrawing = false;
let laserRaf = null;

function tickLaser() {
  const now = performance.now();
  laserPoints = laserPoints.filter((p) => now - p.t < 520);
  laserCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);

  if (laserPoints.length > 1) {
    laserCtx.lineCap = 'round';
    for (let i = 1; i < laserPoints.length; i++) {
      const p0 = laserPoints[i - 1];
      const p1 = laserPoints[i];
      if (p1.break) continue;
      const alpha = Math.max(0, 1 - (now - p1.t) / 520);
      laserCtx.strokeStyle = `rgba(244, 63, 94, ${alpha * 0.85})`;
      laserCtx.lineWidth = Math.max(2, 8 * alpha);
      laserCtx.beginPath();
      laserCtx.moveTo(p0.x, p0.y);
      laserCtx.lineTo(p1.x, p1.y);
      laserCtx.stroke();

      laserCtx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
      laserCtx.lineWidth = Math.max(1, 2.5 * alpha);
      laserCtx.stroke();
    }
  }

  if (activeTool === 'laser' && laserCursor) {
    laserCtx.beginPath();
    laserCtx.arc(laserCursor.x, laserCursor.y, 7, 0, Math.PI * 2);
    laserCtx.fillStyle = '#ffffff';
    laserCtx.fill();
    laserCtx.lineWidth = 3;
    laserCtx.strokeStyle = '#f43f5e';
    laserCtx.stroke();
  }

  if (laserPoints.length > 0) {
    laserRaf = requestAnimationFrame(tickLaser);
  } else {
    laserRaf = null;
  }
}

function ensureLaserLoop() {
  if (!laserRaf) laserRaf = requestAnimationFrame(tickLaser);
}

viewport.addEventListener('pointermove', (e) => {
  if (activeTool !== 'laser') return;
  laserCursor = { x: e.clientX, y: e.clientY };
  if (laserDrawing) laserPoints.push({ x: e.clientX, y: e.clientY, t: performance.now(), break: false });
  ensureLaserLoop();
});

const activeTouches = new Map();
let pinchLastDist = 0;
let pinchLastMid = null;

viewport.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activeTouches.size >= 2) {
      const pts = [...activeTouches.values()];
      pinchLastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchLastMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      return; // Bail out so 2nd finger never triggers pan/node creation
    }
  }

  if (activeTool === 'laser') {
    laserDrawing = true;
    laserPoints.push({ x: e.clientX, y: e.clientY, t: performance.now(), break: true });
    ensureLaserLoop();
    return;
  }

  if (activeTool === 'pan' || spacePressed || e.button === 1) {
    viewport.classList.add('panning');
    const startX = e.clientX - state.pan.x;
    const startY = e.clientY - state.pan.y;
    const onMove = (ev) => {
      state.pan.x = Math.round(ev.clientX - startX);
      state.pan.y = Math.round(ev.clientY - startY);
      scheduleStageTransform();
    };
    const onUp = () => {
      viewport.classList.remove('panning');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return;
  }

  if (activeTool === 'whitebox') {
    const pt = screenToWorld(e.clientX, e.clientY);
    const node = {
      id: uid('w'),
      kind: 'white',
      simRole: 'note',
      color: 'cyan',
      x: Math.round(pt.x - 140),
      y: Math.round(pt.y - 70),
      w: 290,
      h: 135,
      title: '',
      body: '',
    };
    state.nodes.push(node);
    selectItem('node', node.id, false);
    setTool('select');
    renderAll();
    pushHistory();
    const titleEl = nodeElMap.get(node.id)?.querySelector('.node-title');
    if (titleEl) {
      enterFieldEdit(node, nodeElMap.get(node.id), titleEl);
    }
    return;
  }

  if (activeTool === 'text') {
    const pt = screenToWorld(e.clientX, e.clientY);
    const node = {
      id: uid('t'),
      kind: 'text',
      simRole: 'note',
      color: 'cyan',
      x: Math.round(pt.x - 100),
      y: Math.round(pt.y - 20),
      w: 220,
      h: 44,
      fontSize: 24,
      body: '',
    };
    state.nodes.push(node);
    selectItem('node', node.id, false);
    setTool('select');
    renderAll();
    pushHistory();
    const bodyEl = nodeElMap.get(node.id)?.querySelector('.node-body');
    if (bodyEl) {
      enterFieldEdit(node, nodeElMap.get(node.id), bodyEl);
    }
    return;
  }

  // Hit-test Pen / Highlighter strokes before marquee in select mode
  if (activeTool === 'select' && e.button === 0) {
    const hitStroke = findStrokeAtPoint(screenToWorld(e.clientX, e.clientY));
    if (hitStroke) {
      selectItem('stroke', hitStroke.id);
      return;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const marquee = $('marqueeBox');
    let draggingMarquee = false;

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!draggingMarquee && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
        draggingMarquee = true;
        marquee.classList.remove('hidden');
      }
      if (!draggingMarquee) return;
      const left = Math.min(startX, ev.clientX);
      const top = Math.min(startY, ev.clientY);
      const width = Math.abs(dx);
      const height = Math.abs(dy);
      marquee.style.left = `${left}px`;
      marquee.style.top = `${top}px`;
      marquee.style.width = `${width}px`;
      marquee.style.height = `${height}px`;
    };

    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      marquee.classList.add('hidden');
      if (!draggingMarquee) {
        selectItem(null);
        return;
      }
      const p1 = screenToWorld(Math.min(startX, ev.clientX), Math.min(startY, ev.clientY));
      const p2 = screenToWorld(Math.max(startX, ev.clientX), Math.max(startY, ev.clientY));
      selectedIds.clear();
      for (const n of state.nodes) {
        const sz = getCachedNodeSize(n);
        const overlaps = n.x < p2.x && n.x + sz.w > p1.x && n.y < p2.y && n.y + sz.h > p1.y;
        if (overlaps) selectedIds.add(n.id);
      }
      selected = selectedIds.size ? { type: 'node', id: [...selectedIds][0] } : null;
      syncSelectionClasses();
      updateContextBar();
      if (selectedIds.size > 1) showToast(`Đã chọn ${selectedIds.size} thẻ`);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return;
  }

  selectItem(null);
});

window.addEventListener('pointerup', () => {
  laserDrawing = false;
});

viewport.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      zoomAt(e.deltaY < 0 ? 1.09 : 0.92, e.clientX, e.clientY);
    } else {
      state.pan.x = Math.round(state.pan.x - e.deltaX);
      state.pan.y = Math.round(state.pan.y - e.deltaY);
      scheduleStageTransform();
    }
  },
  { passive: false }
);

function zoomAt(factor, cx = window.innerWidth / 2, cy = window.innerHeight / 2) {
  const newZoom = Math.min(2.5, Math.max(0.35, state.zoom * factor));
  state.pan.x = Math.round(cx - ((cx - state.pan.x) / state.zoom) * newZoom);
  state.pan.y = Math.round(cy - ((cy - state.pan.y) / state.zoom) * newZoom);
  state.zoom = newZoom;
  scheduleStageTransform();
}

// Multi-touch pinch-to-zoom & 2-finger pan for Tablet / Mobile
viewport.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'touch' || !activeTouches.has(e.pointerId)) return;
  activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (activeTouches.size === 2) {
    const pts = [...activeTouches.values()];
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    if (pinchLastDist > 10 && pinchLastMid) {
      const factor = dist / pinchLastDist;
      state.pan.x += Math.round(mid.x - pinchLastMid.x);
      state.pan.y += Math.round(mid.y - pinchLastMid.y);
      zoomAt(factor, mid.x, mid.y);
    }
    pinchLastDist = dist;
    pinchLastMid = mid;
  }
});

const clearTouchPointer = (e) => {
  if (activeTouches.has(e.pointerId)) {
    activeTouches.delete(e.pointerId);
    if (activeTouches.size < 2) {
      pinchLastDist = 0;
      pinchLastMid = null;
    }
  }
};
window.addEventListener('pointerup', clearTouchPointer);
window.addEventListener('pointercancel', clearTouchPointer);

// =========================================================
// PALETTE & SAVED PROJECTS
// =========================================================
let activePaletteTab = 'white';

function renderPalette() {
  paletteList.innerHTML = '';
  const items = PALETTE_ITEMS[activePaletteTab] || [];
  const frag = document.createDocumentFragment();

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'palette-item';
    card.draggable = true;
    const isWireframe = Boolean(item.node?.pageVisual && PAGE_WIREFRAMES[item.node.pageVisual]);
    const iconHtml = isWireframe
      ? PAGE_WIREFRAMES[item.node.pageVisual]
      : (item.iconSvg && SOCIAL_ICONS[item.iconSvg] ? SOCIAL_ICONS[item.iconSvg] : item.icon);
    card.innerHTML = `
      <div class="pi-icon${isWireframe ? ' pi-wireframe' : ''}" style="background:${item.bg};color:${item.fg}">${iconHtml}</div>
      <div class="pi-meta">
        <span class="pi-title">${item.label}</span>
        <span class="pi-desc">${item.desc}</span>
      </div>
    `;

    card.addEventListener('click', () => {
      const spot = findFreeSpot(item.node.w || 240, item.node.h || 120);
      addNodeFromBlueprint(item.node, spot.x, spot.y);
    });

    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/json', JSON.stringify(item.node));
    });
    frag.appendChild(card);
  }
  paletteList.appendChild(frag);
}

viewport.addEventListener('dragover', (e) => e.preventDefault());
viewport.addEventListener('drop', (e) => {
  e.preventDefault();
  // 1. Dropped external image file from computer
  const droppedFile = e.dataTransfer?.files?.[0];
  if (droppedFile && droppedFile.type.startsWith('image/')) {
    const pt = screenToWorld(e.clientX, e.clientY);
    compressImageFile(droppedFile, (dataUrl, w, h) => {
      const displayW = Math.min(440, Math.max(240, w));
      const displayH = Math.max(180, Math.round((displayW / w) * h) + 42);
      const node = {
        id: uid('img'),
        kind: 'image',
        simRole: 'note',
        color: 'cyan',
        title: droppedFile.name.replace(/\.[^.]+$/, ''),
        x: Math.round(pt.x - displayW / 2),
        y: Math.round(pt.y - displayH / 2),
        w: displayW,
        h: displayH,
        imageSrc: dataUrl,
      };
      state.nodes.push(node);
      selectItem('node', node.id, false);
      renderAll();
      pushHistory();
      showToast('Đã thêm khung hình ảnh');
    });
    return;
  }

  // 2. Dropped palette component
  const raw = e.dataTransfer.getData('application/json');
  if (!raw) return;
  try {
    const bp = safeJsonParse(raw);
    if (!bp || !VALID_NODE_KINDS.has(bp.kind)) return;
    const pt = screenToWorld(e.clientX, e.clientY);
    addNodeFromBlueprint(bp, pt.x - (bp.w || 240) / 2, pt.y - (bp.h || 120) / 2);
  } catch {
    // ignore
  }
});

function findFreeSpot(w, h, prefX = null, prefY = null) {
  const gap = 28;
  let baseX = prefX;
  let baseY = prefY;

  if (baseX === null || baseY === null) {
    const activeNode = selected?.type === 'node' ? nodeDataMap.get(selected.id) : null;
    if (activeNode) {
      const aSz = getCachedNodeSize(activeNode);
      baseX = activeNode.x + aSz.w + 48;
      baseY = activeNode.y;
    } else {
      const center = screenToWorld(window.innerWidth / 2 + 80, window.innerHeight / 2);
      baseX = center.x - w / 2;
      baseY = center.y - h / 2;
    }
  }

  const overlapsAny = (x, y) => {
    for (const n of state.nodes) {
      const sz = getCachedNodeSize(n);
      const padX = n.kind === 'shape' && n.shapeType === 'triangle' ? 40 : 0;
      const padY = n.kind === 'shape' && n.shapeType === 'triangle' ? 32 : 0;
      if (
        x < n.x + sz.w + padX + gap &&
        x + w + gap > n.x - padX &&
        y < n.y + sz.h + padY + gap &&
        y + h + gap > n.y - padY
      ) {
        return true;
      }
    }
    return false;
  };

  if (!overlapsAny(baseX, baseY)) {
    return { x: Math.round(baseX), y: Math.round(baseY) };
  }

  const stepX = Math.max(160, w + 36);
  const stepY = Math.max(120, h + 36);
  for (let ring = 1; ring <= 14; ring++) {
    const candidates = [
      [ring, 0],
      [0, ring],
      [ring, ring],
      [-ring, 0],
      [0, -ring],
      [ring, -ring],
      [-ring, ring],
      [-ring, -ring],
    ];
    for (const [gx, gy] of candidates) {
      const cx = baseX + gx * stepX;
      const cy = baseY + gy * stepY;
      if (!overlapsAny(cx, cy)) return { x: Math.round(cx), y: Math.round(cy) };
    }
  }
  return { x: Math.round(baseX + stepX), y: Math.round(baseY + stepY) };
}

function ensureNodeInView(node) {
  const sz = getCachedNodeSize(node);
  const sx1 = node.x * state.zoom + state.pan.x;
  const sy1 = node.y * state.zoom + state.pan.y;
  const sx2 = (node.x + sz.w) * state.zoom + state.pan.x;
  const sy2 = (node.y + sz.h) * state.zoom + state.pan.y;
  const leftPad = palette.classList.contains('collapsed') ? 28 : 272;
  const rightPad = 28;
  const topPad = state.simEnabled ? 128 : 76;
  const botPad = 96;

  let dx = 0;
  let dy = 0;
  if (sx2 > window.innerWidth - rightPad) dx = window.innerWidth - rightPad - sx2;
  else if (sx1 < leftPad) dx = leftPad - sx1;
  if (sy2 > window.innerHeight - botPad) dy = window.innerHeight - botPad - sy2;
  else if (sy1 < topPad) dy = topPad - sy1;

  if (dx !== 0 || dy !== 0) {
    state.pan.x = Math.round(state.pan.x + dx);
    state.pan.y = Math.round(state.pan.y + dy);
    applyStageTransformImmediate();
  }
}

function addNodeFromBlueprint(bp, x, y) {
  const node = {
    ...clone(bp),
    id: uid('n'),
    x: Math.round(x),
    y: Math.round(y),
  };
  state.nodes.push(node);
  selectItem('node', node.id, false);
  setTool('select');
  renderAll();
  ensureNodeInView(node);
  pushHistory();
  if (node.kind === 'emoji') {
    const dom = nodeElMap.get(node.id);
    if (dom) openEmojiPicker(node, dom);
  }
}

function setTool(tool) {
  activeTool = tool;
  viewport.className = `tool-${tool}`;
  document.querySelectorAll('.tool-btn[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
  penBar.classList.toggle('hidden', tool !== 'pen' && tool !== 'highlighter' && tool !== 'eraser');
  $('btnEraserTool').classList.toggle('active', tool === 'eraser');
  $('btnQuickLaser').classList.toggle('active', tool === 'laser');
  $('btnQuickPen').classList.toggle('active', tool === 'pen');
  $('btnQuickSelect').classList.toggle('active', tool === 'select');

  if (tool === 'laser') {
    ensureLaserLoop();
  } else {
    laserCursor = null;
    laserDrawing = false;
    laserPoints = [];
    if (laserRaf) {
      cancelAnimationFrame(laserRaf);
      laserRaf = null;
    }
    laserCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function setTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  $('themeLabel').textContent = theme === 'neon' ? 'Bảng trắng' : 'Nền Neon';
  scheduleAutosave();
}

function setSimEnabled(enabled) {
  state.simEnabled = enabled;
  document.body.classList.toggle('sim-on', enabled);
  const btn = $('btnSim');
  btn.classList.toggle('sim-active', enabled);
  btn.querySelector('span').textContent = enabled ? 'Chỉ số: Bật' : 'Chỉ số: Tắt';
  if (enabled) recomputeMetrics();
  scheduleAutosave();
}

function togglePresentation(force) {
  const on = typeof force === 'boolean' ? force : !document.body.classList.contains('presenting');
  document.body.classList.toggle('presenting', on);
  $('presentRestore').classList.toggle('hidden', !on);
  if (on) {
    selectItem(null);
    showToast('Chế độ giảng bài Zoom — Nhấn T để hiện lại thanh công cụ');
  }
}

// =========================================================
// ZOOM CLASS TIMER + WEB AUDIO CHIME
// =========================================================
let timerTotalSec = 300;
let timerRemainSec = 300;
let timerInterval = null;

let sharedAudioCtx = null;
function playTimerChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();
    const ctx = sharedAudioCtx;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.14, ctx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16);
      osc.stop(ctx.currentTime + i * 0.16 + 0.5);
    });
  } catch {
    // ignore audio block
  }
}

function updateTimerDisplay() {
  const m = String(Math.floor(timerRemainSec / 60)).padStart(2, '0');
  const s = String(timerRemainSec % 60).padStart(2, '0');
  const disp = $('timerDisplay');
  disp.textContent = `${m}:${s}`;
  disp.classList.toggle('done', timerRemainSec === 0);
}

function setTimerSeconds(sec) {
  stopTimer();
  timerTotalSec = Math.max(10, sec);
  timerRemainSec = timerTotalSec;
  updateTimerDisplay();
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  $('btnTimerStart').textContent = 'Bắt đầu';
}

function toggleTimerRun() {
  if (timerInterval) {
    stopTimer();
    return;
  }
  if (timerRemainSec <= 0) timerRemainSec = timerTotalSec;
  $('btnTimerStart').textContent = 'Tạm dừng';
  timerInterval = setInterval(() => {
    timerRemainSec = Math.max(0, timerRemainSec - 1);
    updateTimerDisplay();
    if (timerRemainSec === 0) {
      stopTimer();
      playTimerChime();
      showToast('⏰ Hết giờ bài tập!');
    }
  }, 1000);
}

// =========================================================
// CLIPBOARD IMAGE PASTE (CTRL/CMD + V)
// =========================================================
let lastPasteWasImage = false;
function handleImagePaste(e) {
  lastPasteWasImage = false;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      lastPasteWasImage = true;
      e.preventDefault();
      const file = item.getAsFile();
      if (!file) return;
      compressImageFile(file, (dataUrl, w, h) => {
        // If user currently selected an empty Image Frame, fill it directly
        const selNode = selected?.type === 'node' ? nodeDataMap.get(selected.id) : null;
        if (selNode && selNode.kind === 'image' && !selNode.imageSrc) {
          selNode.imageSrc = dataUrl;
          renderAll();
          pushHistory();
          showToast('Đã dán ảnh vào khung');
          return;
        }
        const displayW = Math.min(440, Math.max(240, w));
        const displayH = Math.max(180, Math.round((displayW / w) * h) + 42);
        const spot = findFreeSpot(displayW, displayH);
        const node = {
          id: uid('img'),
          kind: 'image',
          simRole: 'note',
          color: 'cyan',
          title: '',
          x: spot.x,
          y: spot.y,
          w: displayW,
          h: displayH,
          imageSrc: dataUrl,
        };
        state.nodes.push(node);
        selectItem('node', node.id, false);
        renderAll();
        ensureNodeInView(node);
        pushHistory();
        showToast('Đã dán khung hình ảnh');
      });
      return;
    }
  }
}

function resetSimBaseline() {
  simBaseline = null;
  $('btnCompareAB')?.classList.remove('active');
  if ($('btnCompareAB')) $('btnCompareAB').textContent = 'So A/B';
}

function startNewBlankBoard(resetTitle = true) {
  if (resetTitle) {
    state.title = 'Bài giảng mới';
    boardTitleInput.value = state.title;
  }
  state.nodes = [];
  state.arrows = [];
  state.strokes = [];
  resetSimBaseline();
  selected = null;
  selectedIds.clear();
  state.zoom = 1;
  state.pan = { x: 0, y: 0 };
  applyStageTransformImmediate();
  renderAll();
  pushHistory();
  showToast(resetTitle ? 'Đã tạo bảng trắng mới' : 'Đã xóa trắng bảng');
}

function exportProjectJson() {
  const blob = new Blob(
    [JSON.stringify({
      app: 'ZoomBoard Pro',
      version: 2,
      title: state.title,
      theme: state.theme,
      simEnabled: state.simEnabled,
      currency: state.currency,
      nodes: state.nodes,
      arrows: state.arrows,
      strokes: state.strokes,
    }, null, 2)],
    { type: 'application/json' }
  );
  const safeName = (state.title || 'zoomboard').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Đã xuất tệp sao lưu dự án (.JSON)');
}

function getSavedLessons() {
  try {
    const parsed = safeJsonParse(localStorage.getItem(LESSONS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    let mutated = false;
    const normalized = parsed
      .filter((p) => p && typeof p === 'object')
      .map((p) => {
        if (!p.id) {
          mutated = true;
          return { ...p, id: uid('proj') };
        }
        return p;
      });
    if (mutated) saveLessonsList(normalized);
    return normalized;
  } catch {
    return [];
  }
}

function saveLessonsList(lessons) {
  try {
    localStorage.setItem(LESSONS_KEY, JSON.stringify(lessons.slice(0, 40)));
    return true;
  } catch {
    showToast('Bộ nhớ trình duyệt đầy — hãy xuất tệp .JSON để sao lưu');
    return false;
  }
}

function buildProjectMinimapSvg(data) {
  const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
  if (!nodes.length) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 240 132');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    const x = Number(n.x) || 0;
    const y = Number(n.y) || 0;
    const w = Math.max(40, Number(n.w) || 180);
    const h = Math.max(30, Number(n.h) || 90);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
  }

  const bw = Math.max(120, maxX - minX);
  const bh = Math.max(80, maxY - minY);
  const pad = 16;
  const scale = Math.min((240 - pad * 2) / bw, (132 - pad * 2) / bh);
  const ox = (240 - bw * scale) / 2 - minX * scale;
  const oy = (132 - bh * scale) / 2 - minY * scale;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const arrows = Array.isArray(data?.arrows) ? data.arrows : [];
  for (const a of arrows) {
    const fn = nodeMap.get(a.from);
    const tn = nodeMap.get(a.to);
    if (!fn || !tn) continue;
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', String(Math.round((fn.x + (fn.w || 180) / 2) * scale + ox)));
    line.setAttribute('y1', String(Math.round((fn.y + (fn.h || 90) / 2) * scale + oy)));
    line.setAttribute('x2', String(Math.round((tn.x + (tn.w || 180) / 2) * scale + ox)));
    line.setAttribute('y2', String(Math.round((tn.y + (tn.h || 90) / 2) * scale + oy)));
    line.setAttribute('stroke', sanitizeColor(a.customColor, ACCENT_HEX[a.color] || '#38bdf8'));
    line.setAttribute('stroke-width', '1.4');
    line.setAttribute('stroke-opacity', '0.7');
    svg.appendChild(line);
  }

  const isNeon = data?.theme === 'neon';
  for (const n of nodes) {
    const rx = Math.round((Number(n.x) || 0) * scale + ox);
    const ry = Math.round((Number(n.y) || 0) * scale + oy);
    const rw = Math.max(8, Math.round((Number(n.w) || 180) * scale));
    const rh = Math.max(6, Math.round((Number(n.h) || 90) * scale));
    const stroke = sanitizeColor(n.customBorder, ACCENT_HEX[n.color] || '#38bdf8');
    const fill = n.customBg && n.customBg !== 'transparent'
      ? sanitizeColor(n.customBg, '#ffffff')
      : (isNeon ? '#1e1b38' : '#ffffff');
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(rx));
    rect.setAttribute('y', String(ry));
    rect.setAttribute('width', String(rw));
    rect.setAttribute('height', String(rh));
    rect.setAttribute('rx', '3');
    rect.setAttribute('fill', fill);
    rect.setAttribute('stroke', stroke === 'transparent' ? '#94a3b8' : stroke);
    rect.setAttribute('stroke-width', '1.2');
    svg.appendChild(rect);
  }
  return svg;
}

function openProjectById(projId) {
  const projects = getSavedLessons();
  const item = projects.find((p) => p.id === projId);
  if (!item) return;
  const valid = validateProjectPayload(item.data) || {
    theme: 'white',
    simEnabled: false,
    currency: 'VND',
    title: item.name || 'Bài giảng mới',
    nodes: [],
    arrows: [],
    strokes: [],
  };

  activeProjectId = item.id;
  document.body.classList.remove('on-home');
  resizeOverlayCanvases();

  state.currency = valid.currency;
  $('btnCurrency').textContent = state.currency === 'VND' ? 'VNĐ' : 'USD';
  resetSimBaseline();
  setTheme(valid.theme);
  setSimEnabled(valid.simEnabled);
  state.title = item.name || valid.title || 'Bài giảng mới';
  state.nodes = valid.nodes;
  state.arrows = valid.arrows;
  state.strokes = valid.strokes;
  boardTitleInput.value = state.title;
  selected = null;
  selectedIds.clear();
  historyStack = [];
  redoStack = [];
  renderAll();
  if (state.nodes.length) {
    fitBoardToView();
  } else {
    state.zoom = 1;
    state.pan = { x: 0, y: 0 };
    applyStageTransformImmediate();
  }
  pushHistory();
}

function createAndOpenNewProject(initialPayload = null, customName = '') {
  const projects = getSavedLessons();
  const baseName = customName || initialPayload?.title || `Dự án ${projects.length + 1}`;
  const data = initialPayload || {
    theme: 'white',
    simEnabled: false,
    currency: 'VND',
    title: baseName,
    nodes: [],
    arrows: [],
    strokes: [],
  };
  data.title = baseName;
  const newProj = {
    id: uid('proj'),
    name: baseName,
    savedAt: new Date().toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }),
    data,
  };
  projects.unshift(newProj);
  if (!saveLessonsList(projects)) return;
  openProjectById(newProj.id);
}

function goHome() {
  clearTimeout(autosaveTimer);
  saveActiveProjectNow();
  if (document.body.classList.contains('presenting')) togglePresentation(false);
  closeCtxMenu();
  closeEmojiPicker();
  $('exportMenu')?.classList.add('hidden');
  activeProjectId = null;
  document.body.classList.add('on-home');
  renderHomeGallery($('homeSearch')?.value || '');
}

function renderHomeGallery(filterText = '') {
  const grid = $('homeGallery');
  const statsEl = $('homeStats');
  if (!grid) return;
  const allProjects = getSavedLessons();
  const q = filterText.trim().toLowerCase();
  const filtered = q
    ? allProjects.filter((p) => String(p.name || '').toLowerCase().includes(q))
    : allProjects;

  if (statsEl) {
    statsEl.textContent = allProjects.length
      ? `${allProjects.length} dự án đang lưu cục bộ trên trình duyệt này (100% riêng tư, không gửi server).`
      : 'Chưa có dự án nào — bấm "Dự án mới" để bắt đầu bảng giảng dạy đầu tiên.';
  }

  grid.innerHTML = '';
  const frag = document.createDocumentFragment();

  // First card: Quick create new project
  if (!q) {
    const newCard = document.createElement('div');
    newCard.className = 'proj-card proj-card-new';
    const plus = document.createElement('div');
    plus.className = 'proj-new-icon';
    plus.textContent = '+';
    const lbl = document.createElement('strong');
    lbl.textContent = 'Tạo dự án mới';
    const sub = document.createElement('span');
    sub.style.fontSize = '12px';
    sub.style.color = '#64748b';
    sub.textContent = 'Bảng trắng vô hạn cho Zoom';
    newCard.append(plus, lbl, sub);
    newCard.addEventListener('click', () => createAndOpenNewProject());
    frag.appendChild(newCard);
  }

  filtered.forEach((proj) => {
    const card = document.createElement('div');
    card.className = 'proj-card';

    const thumb = document.createElement('div');
    thumb.className = `proj-thumb${proj.data?.theme === 'neon' ? ' is-neon' : ''}`;
    const miniSvg = buildProjectMinimapSvg(proj.data);
    if (miniSvg) {
      thumb.appendChild(miniSvg);
    } else {
      const empty = document.createElement('span');
      empty.className = 'proj-thumb-empty';
      empty.textContent = 'Bảng trắng trống';
      thumb.appendChild(empty);
    }

    const body = document.createElement('div');
    body.className = 'proj-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'proj-title-row';
    const titleEl = document.createElement('div');
    titleEl.className = 'proj-title';
    titleEl.textContent = String(proj.name || 'Không tên');
    titleRow.appendChild(titleEl);

    const meta = document.createElement('div');
    meta.className = 'proj-meta';
    const nodeCount = Array.isArray(proj.data?.nodes) ? proj.data.nodes.length : 0;
    const countSpan = document.createElement('span');
    countSpan.textContent = `${nodeCount} phần tử`;
    const dateSpan = document.createElement('span');
    dateSpan.textContent = proj.savedAt || '';
    meta.append(countSpan, dateSpan);

    const acts = document.createElement('div');
    acts.className = 'proj-actions';

    const renameBtn = document.createElement('button');
    renameBtn.className = 'proj-act-btn';
    renameBtn.textContent = 'Sửa tên';
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'proj-title-input';
      inp.value = proj.name || '';
      titleRow.innerHTML = '';
      titleRow.appendChild(inp);
      inp.focus();
      inp.select();

      const commitRename = () => {
        const nextName = inp.value.trim() || proj.name || 'Bài giảng mới';
        const list = getSavedLessons();
        const target = list.find((p) => p.id === proj.id);
        if (target) {
          target.name = nextName;
          if (target.data) target.data.title = nextName;
          saveLessonsList(list);
        }
        renderHomeGallery($('homeSearch')?.value || '');
      };
      inp.addEventListener('click', (ev) => ev.stopPropagation());
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); }
        else if (ev.key === 'Escape') {
          ev.stopPropagation();
          renderHomeGallery($('homeSearch')?.value || '');
        }
      });
      inp.addEventListener('blur', commitRename);
    });

    const dupBtn = document.createElement('button');
    dupBtn.className = 'proj-act-btn';
    dupBtn.textContent = 'Nhân bản';
    dupBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const list = getSavedLessons();
      const copyName = `${proj.name || 'Dự án'} (Bản sao)`;
      const copyData = clone(proj.data || {});
      copyData.title = copyName;
      list.unshift({
        id: uid('proj'),
        name: copyName,
        savedAt: new Date().toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }),
        data: copyData,
      });
      if (saveLessonsList(list)) {
        renderHomeGallery($('homeSearch')?.value || '');
        showToast(`Đã nhân bản: ${copyName}`);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'proj-act-btn danger';
    delBtn.textContent = 'Xóa';
    let armed = false;
    let armTimer = null;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!armed) {
        armed = true;
        delBtn.textContent = 'Xóa thật?';
        delBtn.classList.add('confirm-del');
        armTimer = setTimeout(() => {
          armed = false;
          delBtn.textContent = 'Xóa';
          delBtn.classList.remove('confirm-del');
        }, 2800);
        return;
      }
      clearTimeout(armTimer);
      const list = getSavedLessons().filter((p) => p.id !== proj.id);
      saveLessonsList(list);
      renderHomeGallery($('homeSearch')?.value || '');
      showToast('Đã xóa dự án');
    });

    acts.append(renameBtn, dupBtn, delBtn);
    body.append(titleRow, meta, acts);
    card.append(thumb, body);

    card.addEventListener('click', () => openProjectById(proj.id));
    frag.appendChild(card);
  });

  grid.appendChild(frag);
}

// =========================================================
// HIGH-DPI 2X PNG EXPORTER & ZALO CLIPBOARD COPY
// =========================================================
function renderBoardToCanvas() {
  if (!state.nodes.length && !state.strokes.length) {
    showToast('Bảng đang trống');
    return null;
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of state.nodes) {
    const sz = getCachedNodeSize(n);
    const extraX = n.kind === 'shape' && n.shapeType === 'triangle' ? 70 : 0;
    const extraY = n.kind === 'shape' && n.shapeType === 'triangle' ? 56 : 0;
    minX = Math.min(minX, n.x - extraX);
    minY = Math.min(minY, n.y - extraY);
    maxX = Math.max(maxX, n.x + sz.w + extraX);
    maxY = Math.max(maxY, n.y + sz.h + extraY);
  }
  for (const s of state.strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  const pad = 64;
  const headerH = state.simEnabled ? 92 : 56;
  const w = Math.max(880, Math.round(maxX - minX + pad * 2));
  const h = Math.max(520, Math.round(maxY - minY + pad * 2 + headerH));
  const scale = 2;

  const out = document.createElement('canvas');
  out.width = w * scale;
  out.height = h * scale;
  const ctx = out.getContext('2d');
  ctx.scale(scale, scale);

  const isNeon = state.theme === 'neon';
  ctx.fillStyle = isNeon ? '#070510' : '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  // Title
  ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
  ctx.font = '800 20px "Be Vietnam Pro", sans-serif';
  ctx.fillText(state.title || 'Marketing Board', pad, 42);

  // KPI strip in export if enabled
  const { perNode, summary } = runFunnelSimulation(state.nodes, state.arrows);
  if (state.simEnabled && summary.totalTraffic > 0) {
    const cur = state.currency;
    const kpiLine = `Traffic: ${formatNumber(summary.totalTraffic)}  •  Đơn: ${formatNumber(summary.totalOrders)}  •  Ads: ${formatMoney(summary.totalSpend, cur)}  •  Doanh thu: ${formatMoney(summary.totalRevenue, cur)}  •  Lợi nhuận: ${formatMoney(summary.totalProfit, cur)}  •  ROAS: ${summary.totalSpend > 0 ? summary.roas.toFixed(2) + 'x' : '∞'}`;
    ctx.fillStyle = isNeon ? '#38bdf8' : '#0369a1';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText(kpiLine, pad, 72);
  }

  const ox = pad - minX;
  const oy = pad + headerH - minY;
  ctx.save();
  ctx.translate(ox, oy);

  const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
  const laneOffsets = computeArrowLaneOffsets();
  const drawExportCurve = (p1, port1, p2, port2, lane, hex) => {
    const { sp1, sp2, c1, c2, mid } = computeBezier(p1, port1, p2, port2, lane);
    ctx.strokeStyle = hex;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(sp1.x, sp1.y);
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, sp2.x, sp2.y);
    ctx.stroke();

    const angle = Math.atan2(sp2.y - c2.y, sp2.x - c2.x);
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.moveTo(sp2.x, sp2.y);
    ctx.lineTo(sp2.x - 11 * Math.cos(angle - 0.45), sp2.y - 11 * Math.sin(angle - 0.45));
    ctx.lineTo(sp2.x - 11 * Math.cos(angle + 0.45), sp2.y - 11 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();
    return mid;
  };

  for (const arrow of state.arrows) {
    const fn = nodeMap.get(arrow.from);
    const tn = nodeMap.get(arrow.to);
    if (!fn || !tn) continue;
    const p1 = getPortPoint(fn, arrow.fromPort || 'right');
    const p2 = getPortPoint(tn, arrow.toPort || 'left');
    const baseLane = laneOffsets.get(arrow.id) || 0;
    const colorKey = arrow.color || 'cyan';
    const hex = arrow.customColor
      ? sanitizeColor(arrow.customColor, ACCENT_HEX[colorKey] || ACCENT_HEX.cyan)
      : (ACCENT_HEX[colorKey] || ACCENT_HEX.cyan);

    const lane1 = arrow.bidirectional ? baseLane - 9 : baseLane;
    let mid = drawExportCurve(p1, arrow.fromPort || 'right', p2, arrow.toPort || 'left', lane1, hex);

    if (arrow.bidirectional) {
      const color2 = arrow.color2 || getPairedSecondColor(colorKey);
      const hex2 = ACCENT_HEX[color2] || ACCENT_HEX.amber;
      const mid2 = drawExportCurve(p2, arrow.toPort || 'left', p1, arrow.fromPort || 'right', -(baseLane + 9), hex2);
      mid = { x: Math.round((mid.x + mid2.x) / 2), y: Math.round((mid.y + mid2.y) / 2) };
    }

    const showCr = state.simEnabled && fn.simRole !== 'note' && tn.simRole !== 'note' && typeof arrow.cr === 'number';
    const badgeText = [arrow.label, showCr ? `${arrow.cr}%` : ''].filter(Boolean).join(' • ');
    if (badgeText) {
      ctx.font = '700 11.5px "Be Vietnam Pro", sans-serif';
      const tw = ctx.measureText(badgeText).width;
      drawRoundRect(ctx, mid.x - tw / 2 - 9, mid.y - 12, tw + 18, 24, 12);
      ctx.fillStyle = isNeon ? '#100d20' : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = hex;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, mid.x, mid.y);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
  }

  for (const n of state.nodes) {
    const { w: nw, h: nh } = getCachedNodeSize(n);
    const hex = ACCENT_HEX[n.color || 'cyan'] || ACCENT_HEX.cyan;
    const res = perNode.get(n.id);

    const fontFam = n.fontFamily || '"Be Vietnam Pro", sans-serif';
    drawRoundRect(ctx, n.x, n.y, nw, nh, 14);
    if (n.kind === 'white') {
      const sp = STICKY_PALETTE[n.color || 'amber'] || STICKY_PALETTE.amber;
      ctx.fillStyle = n.customBg || (n.sticky ? sp.bg : '#ffffff');
      ctx.fill();
      ctx.strokeStyle = n.customBorder || (n.sticky ? sp.border : hex);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      const hasTitle = Boolean(n.sticky || (n.title || '').trim());
      let ty = n.y + 18;
      if (hasTitle) {
        ctx.fillStyle = '#0f172a';
        ctx.font = `800 15px ${fontFam}`;
        ty = drawWrappedText(ctx, n.title || '', n.x + 16, n.y + 28, nw - 32, 20);
      }
      const revMode = n.revealMode || (n.hiddenBody ? 'all' : 'none');
      if (revMode === 'all') {
        drawRoundRect(ctx, n.x + 14, ty + 4, nw - 28, Math.max(36, nh - (ty - n.y) - 18), 8);
        ctx.fillStyle = '#e2e8f0';
        ctx.fill();
        ctx.fillStyle = '#475569';
        ctx.font = `700 13px ${fontFam}`;
        ctx.textAlign = 'center';
        ctx.fillText('👁 Đáp án đang ẩn', n.x + nw / 2, ty + 26);
        ctx.textAlign = 'left';
      } else if (revMode === 'lines') {
        const lines = String(n.body || '').split('\n').map((l) => l.trim()).filter(Boolean);
        const shown = new Set(Array.isArray(n.revealedLines) ? n.revealedLines : []);
        const displayText = lines.map((l, idx) => (shown.has(idx) ? l : `👁 Dòng ${idx + 1} (đang ẩn)`)).join('\n');
        ctx.fillStyle = '#1e293b';
        ctx.font = `500 ${n.fontSize || 15}px ${fontFam}`;
        drawWrappedText(ctx, displayText, n.x + 16, ty + 8, nw - 32, (n.fontSize || 15) + 6);
      } else if (!hasTitle) {
        const fs = n.fontSize || 15;
        const lh = fs + 6;
        const rawLines = String(n.body || '').split('\n');
        const startY = n.y + Math.max(lh, (nh - (rawLines.length - 1) * lh) / 2);
        ctx.fillStyle = '#1e293b';
        ctx.font = `400 ${fs}px ${fontFam}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        rawLines.forEach((ln, i) => ctx.fillText(ln, n.x + nw / 2, startY + i * lh));
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
      } else {
        ctx.fillStyle = '#1e293b';
        ctx.font = `400 ${n.fontSize || 15}px ${fontFam}`;
        drawWrappedText(ctx, n.body || '', n.x + 16, ty + 8, nw - 32, (n.fontSize || 15) + 6);
      }
    } else if (n.kind === 'image') {
      ctx.fillStyle = n.customBg || (isNeon ? '#131126' : '#ffffff');
      ctx.fill();
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2;
      ctx.stroke();
      const titleOffset = n.title ? 32 : 8;
      if (n.title) {
        ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
        ctx.font = `700 14px ${fontFam}`;
        ctx.fillText(n.title, n.x + 12, n.y + 22);
      }
      const domImg = nodeElMap.get(n.id)?.querySelector('img');
      if (domImg && domImg.complete) {
        ctx.save();
        drawRoundRect(ctx, n.x + 8, n.y + titleOffset, nw - 16, nh - titleOffset - 8, 8);
        ctx.clip();
        ctx.drawImage(domImg, n.x + 8, n.y + titleOffset, nw - 16, nh - titleOffset - 8);
        ctx.restore();
      }
    } else if (n.kind === 'video') {
      ctx.fillStyle = n.customBg || (isNeon ? '#131126' : '#ffffff');
      ctx.fill();
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
      ctx.font = `700 14px ${fontFam}`;
      ctx.fillText(n.title || 'Video', n.x + 12, n.y + 24);
      drawRoundRect(ctx, n.x + 10, n.y + 34, nw - 20, nh - 44, 8);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 15px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('▶ Video nhúng (YouTube / Drive)', n.x + nw / 2, n.y + nh / 2 + 12);
      ctx.textAlign = 'left';
    } else if (n.kind === 'table' && n.table) {
      const tbl = n.table;
      ctx.fillStyle = n.customBg || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 15px ${fontFam}`;
      ctx.fillText(n.title || 'Bảng dữ liệu', n.x + 12, n.y + 24);
      const tx = n.x + 12;
      const ty = n.y + 36;
      const tw = nw - 24;
      const th = nh - 48;
      const cw = tw / Math.max(1, tbl.cols || 1);
      const rh = th / Math.max(1, tbl.rows || 1);
      for (let r = 0; r < (tbl.rows || 0); r++) {
        for (let c = 0; c < (tbl.cols || 0); c++) {
          const custom = tbl.cellColors?.[`${r},${c}`];
          const bg = custom || (r === 0 ? tbl.headerBg : c === 0 ? tbl.rowHeaderBg : (r % 2 === 0 ? tbl.zebraBg : '#ffffff'));
          ctx.fillStyle = bg;
          ctx.fillRect(tx + c * cw, ty + r * rh, cw, rh);
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.strokeRect(tx + c * cw, ty + r * rh, cw, rh);
          ctx.save();
          ctx.beginPath();
          ctx.rect(tx + c * cw + 2, ty + r * rh + 2, cw - 4, rh - 4);
          ctx.clip();
          ctx.fillStyle = getContrastText(bg);
          ctx.font = `${r === 0 ? '800' : c === 0 ? '700' : '500'} 12.5px ${fontFam}`;
          ctx.fillText(String(tbl.cells?.[r]?.[c] || ''), tx + c * cw + 7, ty + r * rh + rh / 2 + 4);
          ctx.restore();
        }
      }
    } else if (n.kind === 'text') {
      const fs = n.fontSize || 24;
      if (n.highlightText) {
        ctx.fillStyle = hexToRgba(n.customBg || '#facc15', 0.48);
        drawRoundRect(ctx, n.x + 2, n.y + 4, nw - 4, nh - 6, 8);
        ctx.fill();
      }
      ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
      ctx.font = `800 ${fs}px ${fontFam}`;
      drawWrappedText(ctx, n.body || '', n.x + 12, n.y + fs + 4, nw - 24, fs + 8);
    } else if (n.kind === 'shape') {
      const isTrans = n.customBg === 'transparent';
      ctx.fillStyle = isTrans ? 'transparent' : (n.customBg || '#ffffff');
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      if (n.shapeType === 'circle') {
        ctx.ellipse(n.x + nw / 2, n.y + nh / 2, nw / 2 - 2, nh / 2 - 2, 0, 0, Math.PI * 2);
      } else if (n.shapeType === 'triangle') {
        ctx.moveTo(n.x + nw / 2, n.y + 3);
        ctx.lineTo(n.x + nw - 3, n.y + nh - 3);
        ctx.lineTo(n.x + 3, n.y + nh - 3);
        ctx.closePath();
      } else if (n.shapeType === 'diamond') {
        ctx.moveTo(n.x + nw / 2, n.y + 3);
        ctx.lineTo(n.x + nw - 3, n.y + nh / 2);
        ctx.lineTo(n.x + nw / 2, n.y + nh - 3);
        ctx.lineTo(n.x + 3, n.y + nh / 2);
        ctx.closePath();
      } else if (n.shapeType === 'star') {
        const starPts = [[50,4],[63,36],[97,38],[70,59],[79,93],[50,73],[21,93],[30,59],[3,38],[37,36]];
        starPts.forEach(([px, py], i) => {
          const sx = n.x + (px / 100) * nw;
          const sy = n.y + (py / 100) * nh;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
      } else {
        drawRoundRect(ctx, n.x, n.y, nw, nh, 12);
      }
      if (!isTrans) ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isTrans ? (isNeon ? '#f8fafc' : '#0f172a') : '#0f172a';
      ctx.font = `700 ${n.fontSize || 15}px ${fontFam}`;
      ctx.textAlign = 'center';
      ctx.fillText(n.body || '', n.x + nw / 2, n.y + (n.shapeType === 'triangle' ? nh * 0.65 : nh / 2 + 5));

      if (n.shapeType === 'triangle' && n.corners) {
        const anchors = {
          top: { x: n.x + nw / 2, y: n.y - 42 },
          left: { x: n.x - 28, y: n.y + nh + 36 },
          right: { x: n.x + nw + 28, y: n.y + nh + 36 },
        };
        ctx.font = `700 13px ${fontFam}`;
        ['top', 'left', 'right'].forEach((ck) => {
          const lines = n.corners[ck] || [];
          const a = anchors[ck];
          lines.forEach((line, idx) => {
            ctx.fillStyle = TRI_LINE_COLORS[idx % TRI_LINE_COLORS.length];
            ctx.fillText(line, a.x, a.y + idx * 17);
          });
        });
      }
      ctx.textAlign = 'left';
    } else if (n.kind === 'pyramid') {
      ctx.fillStyle = n.customBg || (isNeon ? '#131126' : '#ffffff');
      ctx.fill();
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
      ctx.font = `800 14px ${fontFam}`;
      ctx.textAlign = 'center';
      ctx.fillText(n.title || '', n.x + nw / 2, n.y + 26);

      const tiers = n.tiers || [];
      const mode = n.pyramidMode || 'normal';
      const innerX = n.x + 12;
      const innerW = nw - 24;
      const innerTop = n.y + 42;
      const innerH = Math.max(80, nh - 54);
      const gap = 3;
      const tierH = (innerH - gap * Math.max(0, tiers.length - 1)) / Math.max(1, tiers.length);

      tiers.forEach((t, i) => {
        const { tl, tr, bl, br } = getFunnelTrapezoid(mode, i, tiers.length);
        const y0 = innerTop + i * (tierH + gap);
        const y1 = y0 + tierH;
        const fill = sanitizeColor(t.bg, FUNNEL_TIER_COLORS[i % FUNNEL_TIER_COLORS.length]);

        ctx.beginPath();
        ctx.moveTo(innerX + (tl / 100) * innerW, y0);
        ctx.lineTo(innerX + (tr / 100) * innerW, y0);
        ctx.lineTo(innerX + (br / 100) * innerW, y1);
        ctx.lineTo(innerX + (bl / 100) * innerW, y1);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();

        const subTxt = t.sub ?? t.stat ?? '';
        const cx = innerX + innerW / 2;
        const cy = y0 + tierH / 2;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.font = `800 13px ${fontFam}`;
        ctx.fillText(t.label || '', cx, subTxt ? cy - 3 : cy + 4);
        if (subTxt) {
          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.font = `400 11.5px ${fontFam}`;
          ctx.fillText(subTxt, cx, cy + 13);
        }
      });
      ctx.textAlign = 'left';
    } else if (n.kind === 'waterfall') {
      ctx.fillStyle = n.customBg || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = n.customBorder || '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const cx = n.x + nw / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#000000';
      ctx.font = `800 22px ${fontFam}`;
      ctx.fillText(n.title || 'CONTENT', cx, n.y + 34);
      ctx.fillStyle = '#1e293b';
      ctx.font = `400 15px ${fontFam}`;
      ctx.fillText(n.subtitle || 'WATERFALL', cx, n.y + 54);

      const rootW = Math.min(nw - 40, Math.max(170, (n.rootLabel || '').length * 11 + 48));
      const rootY = n.y + 68;
      const rootH = 38;
      drawRoundRect(ctx, cx - rootW / 2, rootY, rootW, rootH, 19);
      ctx.fillStyle = '#000000';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 15px ${fontFam}`;
      ctx.fillText(n.rootLabel || 'BÀI VIẾT DÀI', cx, rootY + 24);

      const branches = n.branches || [];
      const count = Math.max(1, branches.length);
      const padX = 20;
      const gapX = 10;
      const colW = (nw - padX * 2 - gapX * (count - 1)) / count;
      const railY = rootY + rootH + 18;
      const colTopY = railY + 18;

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, rootY + rootH);
      ctx.lineTo(cx, railY);
      if (count > 1) {
        ctx.moveTo(n.x + padX + colW / 2, railY);
        ctx.lineTo(n.x + padX + (count - 1) * (colW + gapX) + colW / 2, railY);
      }
      branches.forEach((_, i) => {
        const bx = n.x + padX + i * (colW + gapX) + colW / 2;
        ctx.moveTo(bx, railY);
        ctx.lineTo(bx, colTopY);
      });
      ctx.stroke();

      branches.forEach((br, i) => {
        const bx = n.x + padX + i * (colW + gapX);
        const bcx = bx + colW / 2;
        drawRoundRect(ctx, bx, colTopY, colW, 28, 14);
        ctx.fillStyle = '#000000';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 11.5px ${fontFam}`;
        ctx.fillText((br.title || '').slice(0, 22), bcx, colTopY + 18);

        let iy = colTopY + 36;
        (br.items || []).forEach((it) => {
          drawRoundRect(ctx, bx, iy, colW, 26, 13);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.fillStyle = '#1e293b';
          ctx.font = `500 11px ${fontFam}`;
          ctx.fillText(String(it || '').slice(0, 24), bcx, iy + 17);
          iy += 32;
        });
      });
      ctx.textAlign = 'left';
    } else if (n.kind === 'emoji') {
      if (n.customBg && n.customBg !== 'transparent') {
        drawRoundRect(ctx, n.x, n.y, nw, nh, 14);
        ctx.fillStyle = n.customBg;
        ctx.fill();
      }
      if (n.customBorder) {
        drawRoundRect(ctx, n.x, n.y, nw, nh, 14);
        ctx.strokeStyle = n.customBorder;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      const fs = Math.max(24, Math.round(Math.min(nw, nh) * 0.72));
      ctx.font = `${fs}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.emoji || '🔥', n.x + nw / 2, n.y + nh / 2 + 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    } else if (n.kind === 'compare') {
      ctx.fillStyle = n.customBg || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = `800 15px ${fontFam}`;
      ctx.textAlign = 'center';
      ctx.fillText(n.title || 'SO SÁNH TƯ DUY', n.x + nw / 2, n.y + 26);
      ctx.textAlign = 'left';

      const pad = 12;
      const gap = 10;
      const colW = (nw - pad * 2 - gap) / 2;
      const colY = n.y + 38;
      const colH = Math.max(80, nh - 50);

      const drawCompareCol = (cx, bg, bd, titleColor, tText, bText) => {
        drawRoundRect(ctx, cx, colY, colW, colH, 10);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.strokeStyle = bd;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx + 8, colY + 6, colW - 16, colH - 12);
        ctx.clip();
        ctx.fillStyle = titleColor;
        ctx.font = `800 13.5px ${fontFam}`;
        const nextY = drawWrappedText(ctx, tText || '', cx + 10, colY + 24, colW - 20, 18);
        ctx.fillStyle = '#1e293b';
        ctx.font = `400 13.5px ${fontFam}`;
        drawWrappedText(ctx, bText || '', cx + 10, nextY + 6, colW - 20, 19);
        ctx.restore();
      };

      drawCompareCol(n.x + pad, '#fff1f2', '#fda4af', '#be123c', n.leftTitle, n.leftBody);
      drawCompareCol(n.x + pad + colW + gap, '#f0fdf4', '#86efac', '#15803d', n.rightTitle, n.rightBody);
    } else if (n.kind === 'mindmap' && n.mindmap) {
      ctx.fillStyle = n.customBg || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = n.customBorder || '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const domNode = nodeElMap.get(n.id);
      const canvasDom = domNode?.querySelector('.mm-canvas');
      if (domNode && canvasDom) {
        const nodeRect = domNode.getBoundingClientRect();
        const z = state.zoom || 1;
        // Draw directly from live SVG links + pills for pixel-accurate export
        const pillEls = [...domNode.querySelectorAll('.mm-pill')];
        const linkPaths = [...domNode.querySelectorAll('.mm-links-svg path')];
        const cRect = canvasDom.getBoundingClientRect();
        const offX = (cRect.left - nodeRect.left) / z;
        const offY = (cRect.top - nodeRect.top) / z;

        ctx.save();
        ctx.translate(n.x + offX, n.y + offY);
        for (const lp of linkPaths) {
          const dStr = lp.getAttribute('d') || '';
          const nums = dStr.match(/-?\d+(\.\d+)?/g)?.map(Number);
          if (nums && nums.length >= 8) {
            ctx.beginPath();
            ctx.moveTo(nums[0], nums[1]);
            ctx.bezierCurveTo(nums[2], nums[3], nums[4], nums[5], nums[6], nums[7]);
            ctx.strokeStyle = lp.getAttribute('stroke') || '#0284c7';
            ctx.lineWidth = 2.4;
            ctx.stroke();
          }
        }
        ctx.restore();

        for (const pEl of pillEls) {
          const pr = pEl.getBoundingClientRect();
          const px = n.x + (pr.left - nodeRect.left) / z;
          const py = n.y + (pr.top - nodeRect.top) / z;
          const pw = pr.width / z;
          const ph = pr.height / z;
          const cs = getComputedStyle(pEl);
          drawRoundRect(ctx, px, py, pw, ph, pEl.classList.contains('mm-lvl-0') ? 14 : 11);
          ctx.fillStyle = pEl.classList.contains('mm-lvl-0') ? '#0f172a' : (cs.backgroundColor || '#ffffff');
          ctx.fill();
          if (pEl.classList.contains('mm-lvl-sub')) {
            ctx.strokeStyle = cs.borderLeftColor || '#0284c7';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          ctx.fillStyle = cs.color || '#0f172a';
          ctx.font = `${pEl.classList.contains('mm-lvl-0') ? '800 15px' : pEl.classList.contains('mm-lvl-1') ? '700 13.5px' : '500 13px'} ${fontFam}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(pEl.innerText || '', px + pw / 2, py + ph / 2);
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
      }
    } else if (n.kind === 'orgchart' && Array.isArray(n.orgRoots)) {
      ctx.fillStyle = n.customBg || '#ffffff';
      ctx.fill();
      ctx.strokeStyle = n.customBorder || '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const domNode = nodeElMap.get(n.id);
      const canvasDom = domNode?.querySelector('.org-canvas');
      if (domNode && canvasDom) {
        const nodeRect = domNode.getBoundingClientRect();
        const cRect = canvasDom.getBoundingClientRect();
        const z = state.zoom || 1;
        const offX = (cRect.left - nodeRect.left) / z;
        const offY = (cRect.top - nodeRect.top) / z;

        ctx.save();
        ctx.translate(n.x + offX, n.y + offY);
        for (const lp of domNode.querySelectorAll('.org-links-svg path')) {
          const nums = (lp.getAttribute('d') || '').match(/-?\d+(\.\d+)?/g)?.map(Number);
          if (nums && nums.length >= 8) {
            ctx.beginPath();
            ctx.moveTo(nums[0], nums[1]);
            ctx.lineTo(nums[2], nums[3]);
            ctx.lineTo(nums[4], nums[5]);
            ctx.lineTo(nums[6], nums[7]);
            ctx.strokeStyle = lp.getAttribute('stroke') || '#0284c7';
            ctx.lineWidth = 2.2;
            ctx.stroke();
          }
        }
        ctx.restore();

        for (const cEl of domNode.querySelectorAll('.org-card')) {
          const cr = cEl.getBoundingClientRect();
          const cx = n.x + (cr.left - nodeRect.left) / z;
          const cy = n.y + (cr.top - nodeRect.top) / z;
          const cw = cr.width / z;
          const ch = cr.height / z;
          const cs = getComputedStyle(cEl);
          drawRoundRect(ctx, cx, cy, cw, ch, 12);
          ctx.fillStyle = cEl.classList.contains('org-lvl-0') ? '#0f172a' : (cs.backgroundColor || '#ffffff');
          ctx.fill();
          ctx.strokeStyle = cEl.classList.contains('org-lvl-sub') ? cs.borderLeftColor : cs.borderTopColor;
          ctx.lineWidth = 2;
          ctx.stroke();

          const tTxt = cEl.querySelector('.org-card-title')?.innerText || '';
          const rTxt = cEl.querySelector('.org-card-role')?.innerText || '';
          ctx.fillStyle = cs.color || '#0f172a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `800 13px ${fontFam}`;
          ctx.fillText(tTxt, cx + cw / 2, rTxt ? cy + ch / 2 - 7 : cy + ch / 2);
          if (rTxt) {
            ctx.font = `400 11px ${fontFam}`;
            ctx.globalAlpha = 0.78;
            ctx.fillText(rTxt, cx + cw / 2, cy + ch / 2 + 10);
            ctx.globalAlpha = 1;
          }
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
      }
    } else {
      ctx.fillStyle = n.customBg || (isNeon ? '#131126' : '#ffffff');
      ctx.fill();
      ctx.strokeStyle = n.customBorder || hex;
      ctx.lineWidth = 2;
      ctx.stroke();
      let cy = n.y + 24;
      if (n.kind === 'funnel') {
        ctx.fillStyle = n.customBorder || hex;
        ctx.font = '700 10.5px "JetBrains Mono", monospace';
        ctx.fillText(n.badge || '', n.x + 14, cy);
        if (state.simEnabled && res) {
          ctx.textAlign = 'right';
          const stat = n.simRole === 'offer'
            ? `${formatNumber(res.orders)} đơn • ${formatMoney(res.revenue, state.currency)}`
            : `${formatNumber(res.inTraffic)} người`;
          ctx.fillText(stat, n.x + nw - 14, cy);
          ctx.textAlign = 'left';
        }
        cy += 18;
        if (n.pageVisual) {
          const vx = n.x + 14;
          const vw = nw - 28;
          const vh = Math.round(vw * 0.52);
          drawRoundRect(ctx, vx, cy, vw, vh, 8);
          ctx.fillStyle = n.pageVisual === 'webinar' ? '#0f172a' : '#f1f5f9';
          ctx.fill();
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.fillStyle = n.customBorder || hex;
          drawRoundRect(ctx, vx + vw * 0.22, cy + vh * 0.68, vw * 0.56, Math.max(10, vh * 0.18), 5);
          ctx.fill();
          cy += vh + 22;
        } else {
          cy += 4;
        }
      }
      ctx.fillStyle = isNeon ? '#f8fafc' : '#0f172a';
      ctx.font = `800 15px ${fontFam}`;
      cy = drawWrappedText(ctx, n.title || '', n.x + 14, cy, nw - 28, 19);
      ctx.fillStyle = isNeon ? '#cbd5e1' : '#475569';
      ctx.font = `500 13px ${fontFam}`;
      drawWrappedText(ctx, n.body || '', n.x + 14, cy + 5, nw - 28, 18);
    }
  }

  for (const s of state.strokes) drawStrokePath(ctx, s);
  ctx.restore();
  return out;
}

function exportBoardToPng() {
  const out = renderBoardToCanvas();
  if (!out) return;
  const a = document.createElement('a');
  a.download = `marketing-board-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
  a.href = out.toDataURL('image/png');
  a.click();
  showToast('Đã xuất ảnh PNG 2x kèm chỉ số');
}

function copyBoardPngToClipboard() {
  const out = renderBoardToCanvas();
  if (!out) return;
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    exportBoardToPng();
    showToast('Trình duyệt không hỗ trợ copy ảnh — đã tải file PNG');
    return;
  }
  out.toBlob(async (blob) => {
    if (!blob) return showToast('Không thể tạo ảnh bảng');
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showToast('Đã copy ảnh 2x — bấm Ctrl+V / Cmd+V dán thẳng vào Zalo!');
    } catch {
      exportBoardToPng();
      showToast('Không thể ghi Clipboard — đã tải file PNG thay thế');
    }
  }, 'image/png');
}

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawWrappedText(ctx, text, x, y, maxW, lineH) {
  let curY = y;
  for (const para of String(text).split('\n')) {
    const words = para.split(' ');
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, curY);
        line = word;
        curY += lineH;
      } else {
        line = test;
      }
    }
    ctx.fillText(line, x, curY);
    curY += lineH;
  }
  return curY;
}

// =========================================================
// RENDER ALL & EVENTS
// =========================================================
function renderAll() {
  renderNodes();
  renderArrows();
  renderAllStrokes();
  recomputeMetrics();
}

function deleteSelected() {
  if (!selected && selectedIds.size === 0) return;
  if (selectedIds.size > 0) {
    const delSet = new Set(selectedIds);
    state.nodes = state.nodes.filter((n) => !delSet.has(n.id));
    state.arrows = state.arrows.filter((a) => !delSet.has(a.from) && !delSet.has(a.to));
    selectedIds.clear();
  } else if (selected?.type === 'arrow') {
    state.arrows = state.arrows.filter((a) => a.id !== selected.id);
  } else if (selected?.type === 'stroke') {
    state.strokes = state.strokes.filter((s) => s.id !== selected.id);
  }
  selected = null;
  renderAll();
  pushHistory();
}

function duplicateSelected() {
  const ids = selectedIds.size > 0 ? [...selectedIds] : (selected?.type === 'node' ? [selected.id] : []);
  if (!ids.length) return;
  const newIds = [];
  for (const id of ids) {
    const orig = nodeDataMap.get(id);
    if (!orig) continue;
    const copy = { ...clone(orig), id: uid('n'), x: orig.x + 34, y: orig.y + 34 };
    state.nodes.push(copy);
    newIds.push(copy.id);
  }
  selectedIds.clear();
  newIds.forEach((id) => selectedIds.add(id));
  selected = newIds.length ? { type: 'node', id: newIds[0] } : null;
  renderAll();
  pushHistory();
}

function bindEvents() {
  boardTitleInput.addEventListener('input', () => {
    state.title = boardTitleInput.value;
    scheduleAutosave();
  });
  boardTitleInput.addEventListener('blur', () => pushHistory());

  $('btnTimerToggle').addEventListener('click', () => $('timerWidget').classList.toggle('hidden'));
  $('btnTimerClose').addEventListener('click', () => $('timerWidget').classList.add('hidden'));
  $('btnTimerStart').addEventListener('click', toggleTimerRun);
  $('btnTimerReset').addEventListener('click', () => setTimerSeconds(timerTotalSec));
  document.querySelectorAll('.timer-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.timer-preset').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      const sec = Number(btn.dataset.sec);
      $('timerCustomMin').value = String(Math.round(sec / 60));
      setTimerSeconds(sec);
    });
  });
  $('timerCustomMin').addEventListener('change', (e) => {
    const mins = Math.min(90, Math.max(1, Number(e.target.value) || 5));
    e.target.value = String(mins);
    document.querySelectorAll('.timer-preset').forEach((x) => x.classList.remove('active'));
    setTimerSeconds(mins * 60);
  });

  $('btnCompareAB').addEventListener('click', () => {
    if (simBaseline) {
      simBaseline = null;
      $('btnCompareAB').classList.remove('active');
      $('btnCompareAB').textContent = 'So A/B';
      recomputeMetrics();
      showToast('Đã tắt so sánh Kịch bản A/B');
    } else {
      const { summary } = runFunnelSimulation(state.nodes, state.arrows);
      simBaseline = { ...summary };
      $('btnCompareAB').classList.add('active');
      $('btnCompareAB').textContent = 'Đang so A/B ×';
      recomputeMetrics();
      showToast('Đã khóa Kịch bản A — sửa Traffic hoặc % để xem chênh lệch!');
    }
  });

  $('btnAlignLeft').addEventListener('click', () => alignSelectedNodes('left'));
  $('btnAlignCenterH').addEventListener('click', () => alignSelectedNodes('centerH'));
  $('btnAlignTop').addEventListener('click', () => alignSelectedNodes('top'));
  $('btnAlignCenterV').addEventListener('click', () => alignSelectedNodes('centerV'));
  $('btnDistH').addEventListener('click', () => alignSelectedNodes('distH'));
  $('btnDistV').addEventListener('click', () => alignSelectedNodes('distV'));

  $('ctxRevealLines').addEventListener('click', () => {
    if (selected?.type !== 'node') return;
    const n = nodeDataMap.get(selected.id);
    if (!n || n.kind !== 'white') return;
    const isLines = n.revealMode === 'lines';
    n.revealMode = isLines ? 'none' : 'lines';
    n.hiddenBody = false;
    n.revealedLines = [];
    renderAll();
    pushHistory();
  });

  $('ctxRevealToggle').addEventListener('click', () => {
    if (selected?.type !== 'node') return;
    const n = nodeDataMap.get(selected.id);
    if (!n || n.kind !== 'white') return;
    const isAll = n.revealMode === 'all' || n.hiddenBody;
    n.revealMode = isAll ? 'none' : 'all';
    n.hiddenBody = !isAll;
    n.revealedLines = [];
    renderAll();
    pushHistory();
  });

  $('ctxHighlightToggle').addEventListener('click', () => {
    if (selected?.type !== 'node') return;
    const n = nodeDataMap.get(selected.id);
    if (!n || n.kind !== 'text') return;
    n.highlightText = !n.highlightText;
    if (n.highlightText && !n.customBg) n.customBg = '#facc15';
    applyNodeVisualStyles(n, nodeElMap.get(n.id));
    updateContextBar();
    pushHistory();
  });

  window.addEventListener('paste', handleImagePaste);

  $('btnSim').addEventListener('click', () => setSimEnabled(!state.simEnabled));
  $('btnCurrency').addEventListener('click', () => {
    state.currency = state.currency === 'VND' ? 'USD' : 'VND';
    $('btnCurrency').textContent = state.currency === 'VND' ? 'VNĐ' : 'USD';
    recomputeMetrics();
    scheduleAutosave();
  });

  $('btnNewBoard').addEventListener('click', () => {
    if (!state.nodes.length && !state.strokes.length) return showToast('Bảng đang trống');
    if (confirm('Tạo bảng trắng mới? (Bạn nên bấm Xuất hoặc Dự án để sao lưu bảng hiện tại nếu cần)')) {
      startNewBlankBoard();
    }
  });
  $('btnImportDirect').addEventListener('click', () => $('fileImportJson').click());
  const exportMenu = $('exportMenu');
  const closeExportMenu = () => exportMenu.classList.add('hidden');
  $('btnExportDirect').addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = exportMenu.classList.contains('hidden');
    closeCtxMenu();
    closeEmojiPicker();
    if (!willOpen) return closeExportMenu();
    const r = e.currentTarget.getBoundingClientRect();
    exportMenu.classList.remove('hidden');
    const mw = exportMenu.offsetWidth || 224;
    exportMenu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - mw - 8))}px`;
    exportMenu.style.top = `${Math.round(r.bottom + 6)}px`;
  });
  $('btnExportJsonMenu').addEventListener('click', () => {
    closeExportMenu();
    exportProjectJson();
  });
  $('btnExportPngMenu').addEventListener('click', () => {
    closeExportMenu();
    exportBoardToPng();
  });
  $('btnTheme').addEventListener('click', () => setTheme(state.theme === 'neon' ? 'white' : 'neon'));
  $('btnHome').addEventListener('click', goHome);
  $('btnHomeNew').addEventListener('click', () => createAndOpenNewProject());
  $('btnHomeImport').addEventListener('click', () => $('fileImportJson').click());
  $('homeSearch').addEventListener('input', (e) => renderHomeGallery(e.target.value));
  $('btnPresent').addEventListener('click', () => togglePresentation(true));

  $('btnExitPresent').addEventListener('click', () => togglePresentation(false));
  $('btnQuickLaser').addEventListener('click', () => setTool('laser'));
  $('btnQuickPen').addEventListener('click', () => setTool('pen'));
  $('btnQuickSelect').addEventListener('click', () => setTool('select'));

  document.querySelectorAll('.ptab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.ptab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      activePaletteTab = tab.dataset.tab;
      renderPalette();
    });
  });

  $('btnTogglePalette').addEventListener('click', () => {
    palette.classList.add('collapsed');
    $('btnExpandPalette').classList.remove('hidden');
  });
  $('btnExpandPalette').addEventListener('click', () => {
    palette.classList.remove('collapsed');
    $('btnExpandPalette').classList.add('hidden');
  });

  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);
  $('btnZoomIn').addEventListener('click', () => zoomAt(1.15));
  $('btnZoomOut').addEventListener('click', () => zoomAt(0.87));
  zoomLabel.addEventListener('click', fitBoardToView);
  $('btnHelp').addEventListener('click', () => $('modalHelp').classList.remove('hidden'));

  // Context bar: Background quick swatches + full color picker (supports Multi-Select!)
  const getTargetNodes = () => (selectedIds.size ? [...selectedIds] : (selected?.type === 'node' ? [selected.id] : [])).map((id) => nodeDataMap.get(id)).filter(Boolean);

  document.querySelectorAll('#ctxBgGroup .bg-swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      const targets = getTargetNodes();
      if (!targets.length) return;
      targets.forEach((n) => {
        n.customBg = sw.dataset.bg;
        applyNodeVisualStyles(n, nodeElMap.get(n.id));
      });
      if (sw.dataset.bg !== 'transparent') $('ctxBgPicker').value = sw.dataset.bg;
      pushHistory();
    });
  });

  $('ctxBgPicker').addEventListener('input', (e) => {
    const targets = getTargetNodes();
    if (!targets.length) return;
    targets.forEach((n) => {
      n.customBg = e.target.value;
      applyNodeVisualStyles(n, nodeElMap.get(n.id));
    });
    scheduleAutosave();
  });
  $('ctxBgPicker').addEventListener('change', () => pushHistory());

  // Context bar: Border / Arrow quick swatches + full color picker
  document.querySelectorAll('#ctxColors .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      const color = sw.dataset.color;
      if (selected?.type === 'arrow') {
        const a = state.arrows.find((x) => x.id === selected.id);
        if (a) {
          a.color = color;
          a.customColor = '';
          a.color2 = getPairedSecondColor(color);
          $('ctxBorderPicker').value = ACCENT_HEX[color] || '#38bdf8';
          renderArrows();
          pushHistory();
        }
        return;
      }
      const targets = getTargetNodes();
      if (!targets.length) return;
      targets.forEach((n) => {
        n.color = color;
        n.customBorder = ACCENT_HEX[color] || '';
        applyNodeVisualStyles(n, nodeElMap.get(n.id));
      });
      $('ctxBorderPicker').value = ACCENT_HEX[color] || '#38bdf8';
      pushHistory();
    });
  });

  $('ctxBorderPicker').addEventListener('input', (e) => {
    if (selected?.type === 'arrow') {
      const a = state.arrows.find((x) => x.id === selected.id);
      if (a) {
        a.customColor = e.target.value;
        updateArrowColorInPlace(a);
        scheduleAutosave();
      }
      return;
    }
    const targets = getTargetNodes();
    if (!targets.length) return;
    targets.forEach((n) => {
      n.customBorder = e.target.value;
      applyNodeVisualStyles(n, nodeElMap.get(n.id));
    });
    scheduleAutosave();
  });
  $('ctxBorderPicker').addEventListener('change', () => pushHistory());

  $('ctxBiDirToggle').addEventListener('click', () => {
    if (selected?.type !== 'arrow') return;
    const a = state.arrows.find((x) => x.id === selected.id);
    if (a) {
      a.bidirectional = !a.bidirectional;
      renderArrows();
      updateContextBar();
      pushHistory();
    }
  });

  ctxFlowToggle.addEventListener('click', () => {
    if (selected?.type !== 'arrow') return;
    const a = state.arrows.find((x) => x.id === selected.id);
    if (a) {
      a.animated = !a.animated;
      renderArrows();
      pushHistory();
    }
  });
  $('ctxDuplicate').addEventListener('click', duplicateSelected);
  $('ctxDelete').addEventListener('click', deleteSelected);

  document.querySelectorAll('.pen-swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      document.querySelectorAll('.pen-swatch').forEach((x) => x.classList.remove('active'));
      sw.classList.add('active');
      penColor = sw.dataset.hex;
    });
  });
  document.querySelectorAll('.size-btn').forEach((sb) => {
    sb.addEventListener('click', () => {
      document.querySelectorAll('.size-btn').forEach((x) => x.classList.remove('active'));
      sb.classList.add('active');
      penSize = Number(sb.dataset.size);
    });
  });
  $('btnEraserTool').addEventListener('click', () => {
    setTool(activeTool === 'eraser' ? 'pen' : 'eraser');
  });

  $('btnClearStrokes').addEventListener('click', () => {
    if (!state.strokes.length) return showToast('Không có nét vẽ nào');
    state.strokes = [];
    renderAllStrokes();
    pushHistory();
    showToast('Đã xóa toàn bộ nét vẽ bút');
  });

  $('fileImportJson').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = safeJsonParse(String(reader.result));
        const valid = validateProjectPayload(parsed);
        if (!valid) throw new Error('invalid');
        if (document.body.classList.contains('on-home') || !activeProjectId) {
          createAndOpenNewProject(valid, valid.title || file.name.replace(/\.json$/i, ''));
        } else {
          state.currency = valid.currency;
          $('btnCurrency').textContent = state.currency === 'VND' ? 'VNĐ' : 'USD';
          resetSimBaseline();
          setTheme(valid.theme);
          setSimEnabled(valid.simEnabled);
          applySnapshot(valid);
          if (state.nodes.length) fitBoardToView();
          pushHistory();
          saveActiveProjectNow();
        }
        showToast('Đã nhập dự án thành công');
      } catch {
        showToast('Tệp JSON không hợp lệ');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Rich Text Format Bar controls (preserve selection via mousedown preventDefault)
  textFormatBar.querySelectorAll('.tf-btn[data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      document.execCommand(btn.dataset.cmd, false, null);
      syncActiveNodeRichText();
    });
  });

  textFormatBar.querySelectorAll('.tf-color').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      document.execCommand('foreColor', false, btn.dataset.hex);
      syncActiveNodeRichText();
    });
  });

  $('tfColorPicker').addEventListener('input', (e) => {
    document.execCommand('foreColor', false, e.target.value);
    const id = activeEditNodeId || (selected?.type === 'node' ? selected.id : null);
    const n = id ? nodeDataMap.get(id) : null;
    const dom = id ? nodeElMap.get(id) : null;
    const bodyEl = dom?.querySelector('[data-field="body"]');
    if (n && bodyEl) {
      n.body = bodyEl.innerText;
      n.bodyHtml = sanitizeRichHtml(bodyEl.innerHTML);
    }
    scheduleAutosave();
  });
  $('tfColorPicker').addEventListener('change', () => syncActiveNodeRichText());

  const applyFontSize = (rawVal) => {
    const size = Math.min(96, Math.max(10, Math.round(Number(rawVal) || 15)));
    $('tfSize').value = String(size);
    const id = activeEditNodeId || (selected?.type === 'node' ? selected.id : null);
    const n = state.nodes.find((x) => x.id === id);
    if (!n) return;
    n.fontSize = size;
    const el = nodeElMap.get(n.id);
    const bodyEl = el?.querySelector('[data-field="body"]');
    if (bodyEl) {
      bodyEl.style.fontSize = `${size}px`;
      measureAndCacheNodeSize(n, el);
      updateArrowsForNode(n.id);
    }
    pushHistory();
  };

  $('tfSizeDec').addEventListener('mousedown', (e) => e.preventDefault());
  $('tfSizeDec').addEventListener('click', () => applyFontSize((Number($('tfSize').value) || 15) - 2));
  $('tfSizeInc').addEventListener('mousedown', (e) => e.preventDefault());
  $('tfSizeInc').addEventListener('click', () => applyFontSize((Number($('tfSize').value) || 15) + 2));
  $('tfSize').addEventListener('change', (e) => applyFontSize(e.target.value));

  $('tfFont').addEventListener('pointerdown', ensureExtraFontsLoaded);
  $('tfFont').addEventListener('change', (e) => {
    ensureExtraFontsLoaded();
    const id = activeEditNodeId || (selected?.type === 'node' ? selected.id : null);
    const n = state.nodes.find((x) => x.id === id);
    if (!n) return;
    n.fontFamily = e.target.value;
    const el = nodeElMap.get(n.id);
    if (el) {
      el.style.fontFamily = n.fontFamily;
      measureAndCacheNodeSize(n, el);
      updateArrowsForNode(n.id);
    }
    pushHistory();
  });

  // Right-click context menu on viewport (Node / Arrow / Empty Canvas)
  viewport.addEventListener('contextmenu', (e) => {
    e.preventDefault();

    // 1. Right-click on an Arrow or Arrow Badge
    const arrowTarget = e.target.closest('[data-arrow-id]');
    if (arrowTarget) {
      const arrowId = arrowTarget.dataset.arrowId;
      const arrow = state.arrows.find((a) => a.id === arrowId);
      if (!arrow) return;
      selectItem('arrow', arrowId);
      const curArrHex = sanitizeColor(arrow.customColor, ACCENT_HEX[arrow.color || 'cyan'] || '#38bdf8');
      openCtxMenu(
        e.clientX,
        e.clientY,
        `${buildColorRowHtml()}
         <div class="ctx-menu-colors">
           <span>Tùy chọn màu</span>
           <input type="color" id="ctxMenuArrowColor" value="${curArrHex}" style="width:28px;height:22px;border:none;background:transparent;cursor:pointer;" />
         </div>
         <div class="ctx-menu-sep"></div>
         <button class="ctx-menu-item" data-act="bidir"><span>${arrow.bidirectional ? '→ Đổi thành mũi tên 1 chiều' : '↔ Đổi thành mũi tên 2 chiều'}</span></button>
         <button class="ctx-menu-item" data-act="flow"><span>${arrow.animated ? 'Tắt' : 'Bật'} hiệu ứng dòng chảy</span></button>
         <button class="ctx-menu-item danger" data-act="del"><span>Xóa mũi tên</span><span class="ctx-menu-kbd">Del</span></button>`,
        () => {
          ctxMenu.querySelectorAll('.swatch[data-c]').forEach((sw) => {
            sw.addEventListener('click', () => {
              arrow.color = sw.dataset.c;
              arrow.customColor = '';
              arrow.color2 = getPairedSecondColor(sw.dataset.c);
              renderArrows();
              updateContextBar();
              pushHistory();
              closeCtxMenu();
            });
          });
          ctxMenu.querySelector('#ctxMenuArrowColor')?.addEventListener('input', (ev) => {
            arrow.customColor = ev.target.value;
            updateArrowColorInPlace(arrow);
            $('ctxBorderPicker').value = ev.target.value;
            scheduleAutosave();
          });
          ctxMenu.querySelector('#ctxMenuArrowColor')?.addEventListener('change', () => {
            pushHistory();
          });
          ctxMenu.querySelector('[data-act="bidir"]')?.addEventListener('click', () => {
            arrow.bidirectional = !arrow.bidirectional;
            renderArrows();
            updateContextBar();
            pushHistory();
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="flow"]')?.addEventListener('click', () => {
            arrow.animated = !arrow.animated;
            renderArrows();
            pushHistory();
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="del"]')?.addEventListener('click', () => {
            deleteSelected();
            closeCtxMenu();
          });
        }
      );
      return;
    }

    // 2. Right-click on a Node
    const nodeEl = e.target.closest('.node');
    if (nodeEl) {
      const nodeId = nodeEl.dataset.id;
      const node = state.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      selectItem('node', nodeId);
      const stickyCats = node.kind === 'white' && node.sticky
        ? `<div class="ctx-menu-sep"></div>
           <button class="ctx-menu-item" data-cat="Kiến thức"><span>📘 Loại: Kiến thức</span></button>
           <button class="ctx-menu-item" data-cat="Câu hỏi"><span>❓ Loại: Câu hỏi</span></button>
           <button class="ctx-menu-item" data-cat="Bài tập"><span>✏️ Loại: Bài tập</span></button>`
        : '';
      const stickyToggle = node.kind === 'white'
        ? `<button class="ctx-menu-item" data-act="reveal-lines"><span>${node.revealMode === 'lines' ? '👁 Tắt che từng dòng' : '👁 Che từng dòng (Lật từng ý)'}</span></button>
           <button class="ctx-menu-item" data-act="toggle-reveal"><span>${node.revealMode === 'all' || node.hiddenBody ? '👁 Mở hết nội dung' : '👁 Che hết nội dung'}</span></button>
           <button class="ctx-menu-item" data-act="toggle-sticky"><span>${node.sticky ? 'Đổi thành Ô trắng' : 'Đổi thành Thẻ Sticky'}</span></button>`
        : '';
      const mediaExtra = node.kind === 'image'
        ? `<button class="ctx-menu-item" data-act="change-img"><span>🖼️ Đổi hình ảnh</span></button>`
        : node.kind === 'video'
          ? `<button class="ctx-menu-item" data-act="change-vid"><span>▶️ Đổi link video</span></button>`
          : '';
      openCtxMenu(
        e.clientX,
        e.clientY,
        `${buildColorRowHtml()}
         <div class="ctx-menu-sep"></div>
         <button class="ctx-menu-item" data-act="format"><span>Định dạng chữ (Font / Cỡ / Đậm)</span></button>
         ${mediaExtra}
         ${stickyToggle}
         ${stickyCats}
         <div class="ctx-menu-sep"></div>
         <button class="ctx-menu-item" data-act="dup"><span>Nhân đôi thẻ</span><span class="ctx-menu-kbd">⌘D</span></button>
         <div class="ctx-menu-sep"></div>
         <button class="ctx-menu-item danger" data-act="del"><span>Xóa thẻ</span><span class="ctx-menu-kbd">Del</span></button>`,
        () => {
          ctxMenu.querySelector('[data-act="change-img"]')?.addEventListener('click', () => {
            nodeElMap.get(node.id)?.querySelector('input[data-role="img-picker"]')?.click();
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="change-vid"]')?.addEventListener('click', () => {
            node.embedUrl = '';
            renderAll();
            pushHistory();
            closeCtxMenu();
          });
          ctxMenu.querySelectorAll('.swatch[data-c]').forEach((sw) => {
            sw.addEventListener('click', () => {
              node.color = sw.dataset.c;
              node.customBorder = '';
              if (node.sticky) node.customBg = '';
              applyNodeVisualStyles(node, nodeElMap.get(node.id));
              pushHistory();
              closeCtxMenu();
            });
          });
          ctxMenu.querySelectorAll('[data-cat]').forEach((btn) => {
            btn.addEventListener('click', () => {
              node.stickyCategory = btn.dataset.cat;
              const catMap = { 'Kiến thức': 'cyan', 'Câu hỏi': 'violet', 'Bài tập': 'amber' };
              node.color = catMap[node.stickyCategory] || 'amber';
              node.customBg = '';
              node.customBorder = '';
              renderAll();
              pushHistory();
              closeCtxMenu();
            });
          });
          ctxMenu.querySelector('[data-act="format"]')?.addEventListener('click', () => {
            const targetNodeEl = nodeElMap.get(node.id);
            const target = targetNodeEl?.querySelector('[data-field="body"]') || targetNodeEl?.querySelector('[data-field="title"]');
            if (target) enterFieldEdit(node, targetNodeEl, target);
            else showTextFormatBar(node);
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="reveal-lines"]')?.addEventListener('click', () => {
            node.revealMode = node.revealMode === 'lines' ? 'none' : 'lines';
            node.hiddenBody = false;
            node.revealedLines = [];
            renderAll();
            pushHistory();
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="toggle-reveal"]')?.addEventListener('click', () => {
            const isAll = node.revealMode === 'all' || node.hiddenBody;
            node.revealMode = isAll ? 'none' : 'all';
            node.hiddenBody = !isAll;
            node.revealedLines = [];
            renderAll();
            pushHistory();
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="toggle-sticky"]')?.addEventListener('click', () => {
            toggleStickyStyle(node.id);
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="dup"]')?.addEventListener('click', () => {
            duplicateSelected();
            closeCtxMenu();
          });
          ctxMenu.querySelector('[data-act="del"]')?.addEventListener('click', () => {
            deleteSelected();
            closeCtxMenu();
          });
        }
      );
      return;
    }

    // 2.5. Right-click on a Pen / Highlighter stroke
    const hitStroke = findStrokeAtPoint(screenToWorld(e.clientX, e.clientY));
    if (hitStroke) {
      selectItem('stroke', hitStroke.id);
      openCtxMenu(
        e.clientX,
        e.clientY,
        `<button class="ctx-menu-item danger" data-act="del-stroke"><span>Xóa nét vẽ này</span><span class="ctx-menu-kbd">Del</span></button>`,
        () => {
          ctxMenu.querySelector('[data-act="del-stroke"]')?.addEventListener('click', () => {
            deleteSelected();
            closeCtxMenu();
          });
        }
      );
      return;
    }

    // 3. Empty canvas right-click menu
    const pt = screenToWorld(e.clientX, e.clientY);
    openCtxMenu(
      e.clientX,
      e.clientY,
      `<button class="ctx-menu-item" data-act="add-text"><span>+ Thêm Chữ tự do (Text)</span><span class="ctx-menu-kbd">X</span></button>
       <button class="ctx-menu-item" data-act="add-white"><span>+ Thêm Ô trắng viết chữ</span><span class="ctx-menu-kbd">W</span></button>
       <button class="ctx-menu-item" data-act="add-sticky-k"><span>+ Sticky: Kiến thức</span></button>
       <button class="ctx-menu-item" data-act="add-sticky-q"><span>+ Sticky: Câu hỏi</span></button>
       <button class="ctx-menu-item" data-act="add-sticky-e"><span>+ Sticky: Bài tập</span></button>
       <div class="ctx-menu-sep"></div>
       <button class="ctx-menu-item" data-act="add-traffic"><span>+ Thêm khối Traffic Ads</span></button>
       <button class="ctx-menu-item" data-act="add-page"><span>+ Thêm trang Landing / Opt-in</span></button>
       <button class="ctx-menu-item" data-act="add-offer"><span>+ Thêm khối Offer Chốt đơn</span></button>
       <div class="ctx-menu-sep"></div>
       <button class="ctx-menu-item" data-act="fit"><span>Căn vừa màn hình Zoom</span></button>
       <button class="ctx-menu-item" data-act="sim"><span>${state.simEnabled ? 'Tắt' : 'Bật'} chế độ Tính chỉ số</span><span class="ctx-menu-kbd">S</span></button>
       <button class="ctx-menu-item" data-act="present"><span>Ẩn / Hiện thanh công cụ</span><span class="ctx-menu-kbd">T</span></button>`,
      () => {
        const findWhite = (pred) => PALETTE_ITEMS.white.find(pred)?.node;
        ctxMenu.querySelector('[data-act="add-text"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(findWhite((x) => x.node.kind === 'text' && !x.node.highlightText), pt.x - 100, pt.y - 22);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-white"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(findWhite((x) => x.node.kind === 'white' && !x.node.sticky), pt.x - 140, pt.y - 70);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-sticky-k"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(findWhite((x) => x.node.stickyCategory === 'Kiến thức'), pt.x - 125, pt.y - 60);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-sticky-q"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(findWhite((x) => x.node.stickyCategory === 'Câu hỏi'), pt.x - 125, pt.y - 60);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-sticky-e"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(findWhite((x) => x.node.stickyCategory === 'Bài tập'), pt.x - 125, pt.y - 60);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-traffic"]')?.addEventListener('click', () => {
          const adsItem = PALETTE_ITEMS.traffic.find((x) => x.node.socialKey === 'ads') || PALETTE_ITEMS.traffic[0];
          addNodeFromBlueprint(adsItem.node, pt.x - 125, pt.y - 59);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-page"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(PALETTE_ITEMS.pages[0].node, pt.x - 122, pt.y - 64);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="add-offer"]')?.addEventListener('click', () => {
          addNodeFromBlueprint(PALETTE_ITEMS.offer[0].node, pt.x - 142, pt.y - 72);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="fit"]')?.addEventListener('click', () => {
          fitBoardToView();
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="sim"]')?.addEventListener('click', () => {
          setSimEnabled(!state.simEnabled);
          closeCtxMenu();
        });
        ctxMenu.querySelector('[data-act="present"]')?.addEventListener('click', () => {
          togglePresentation();
          closeCtxMenu();
        });
      }
    );
  });

  window.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    if (!ctxMenu.contains(e.target)) closeCtxMenu();
    if (!exportMenu.contains(e.target) && !e.target.closest('#btnExportDirect')) closeExportMenu();
    const ep = $('emojiPicker');
    if (ep && !ep.classList.contains('hidden') && !ep.contains(e.target) && !e.target.closest('.node-emoji')) {
      closeEmojiPicker();
    }
  });

  document.querySelectorAll('.close-modal').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
  });
  document.querySelectorAll('.modal-backdrop').forEach((mb) => {
    mb.addEventListener('click', (e) => {
      if (e.target === mb) mb.classList.add('hidden');
    });
  });

  window.addEventListener('keydown', (e) => {
    if (document.body.classList.contains('on-home')) return;
    if (e.code === 'Space' && !isEditingText()) {
      spacePressed = true;
      viewport.classList.add('tool-pan');
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      if (isEditingText()) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      if (isEditingText()) return;
      const ids = selectedIds.size ? [...selectedIds] : (selected?.type === 'node' ? [selected.id] : []);
      if (ids.length) {
        e.preventDefault();
        copiedNodes = ids.map((id) => nodeDataMap.get(id)).filter(Boolean).map((n) => clone(n));
        showToast(`Đã sao chép ${copiedNodes.length} thẻ`);
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
      if (isEditingText()) return;
      // If internal nodes were copied and clipboard paste doesn't deliver an image, paste nodes cleanly
      if (copiedNodes.length) {
        setTimeout(() => {
          // If handleImagePaste already handled an image, skip
          if (lastPasteWasImage) { lastPasteWasImage = false; return; }
          const newIds = [];
          for (const orig of copiedNodes) {
            orig.x += 32;
            orig.y += 32;
            const copy = { ...clone(orig), id: uid('n') };
            state.nodes.push(copy);
            newIds.push(copy.id);
          }
          selectedIds.clear();
          newIds.forEach((id) => selectedIds.add(id));
          selected = newIds.length ? { type: 'node', id: newIds[0] } : null;
          renderAll();
          pushHistory();
          showToast(`Đã dán ${newIds.length} thẻ`);
        }, 25);
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
      if (isEditingText()) return;
      e.preventDefault();
      duplicateSelected();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isEditingText()) return;

    const k = e.key.toLowerCase();
    if (k === 'v') setTool('select');
    else if (k === 'w') setTool('whitebox');
    else if (k === 'x') setTool('text');
    else if (k === 'a') setTool('arrow');
    else if (k === 'p') setTool('pen');
    else if (k === 'h') setTool('highlighter');
    else if (k === 'l') setTool('laser');
    else if (k === 's') setSimEnabled(!state.simEnabled);
    else if (k === 'c' && e.shiftKey) {
      e.preventDefault();
      copyBoardPngToClipboard();
    } else if (k === 'c') $('timerWidget').classList.toggle('hidden');
    else if (k === 't') togglePresentation();
    else if (k === 'd') setTheme(state.theme === 'neon' ? 'white' : 'neon');
    else if (k === '?' || (e.shiftKey && k === '/')) {
      $('modalHelp').classList.remove('hidden');
    } else if (k === 'escape') {
      closeCtxMenu();
      closeExportMenu();
      closeEmojiPicker();
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
      selectItem(null);
      setTool('select');
    } else if (k === 'backspace' || k === 'delete') {
      deleteSelected();
    } else if (k === '+' || k === '=') {
      zoomAt(1.12);
    } else if (k === '-') {
      zoomAt(0.88);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spacePressed = false;
      viewport.className = `tool-${activeTool}`;
    }
  });

  window.addEventListener('resize', resizeOverlayCanvases);
  window.addEventListener('pagehide', saveActiveProjectNow);
}

// =========================================================
// BOOTSTRAP
// =========================================================
function init() {
  resizeOverlayCanvases();
  renderPalette();
  bindEvents();

  // Auto-collapse left palette on narrow tablet/phone screens
  if (window.innerWidth < 900) {
    palette.classList.add('collapsed');
    $('btnExpandPalette').classList.remove('hidden');
  }

  // Migrate any legacy AUTOSAVE_KEY board into local Gallery projects once so user loses nothing
  try {
    const projects = getSavedLessons();
    const rawSaved = localStorage.getItem(AUTOSAVE_KEY);
    const saved = rawSaved ? validateProjectPayload(safeJsonParse(rawSaved)) : null;
    if (saved && saved.nodes.length && !projects.length) {
      projects.unshift({
        id: uid('proj'),
        name: saved.title || 'Dự án gần nhất',
        savedAt: new Date().toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }),
        data: saved,
      });
      saveLessonsList(projects);
    }
  } catch {
    // ignore
  }

  // Land on bright local Gallery Home screen
  document.body.classList.add('on-home');
  renderHomeGallery('');
}

init();
