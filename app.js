/* =========================================================
   Home Inspection Pro — Main Application Logic
   IndexedDB Storage + Multi-Photo + Fail Visit Counter + Signatures
   ========================================================= */

const DB_NAME = "HomeInspectionProDB";
const STORE_NAME = "appState";
const DEFAULT_WEBHOOK_URL = "https://script.google.com/macros/s/AKfycbzbIXEInatKXXAv-G48-zQIzmB_FGrtOFfVlZL7HelgOGg1t_R3zU_0PutP9Qlb2sapMQ/exec";
let state = null;
let currentView = "dashboard";
let activeHouseId = null;
let activeInspectionId = null;
let activeCategoryFilter = "ทั้งหมด";
let activeDefectHouseFilter = "ALL";
let houseSearchQuery = "";
let syncTimer = null;
let isSyncing = false;

function getWebhookUrl() {
  return (state?.settings?.webhookUrl || "").trim() || DEFAULT_WEBHOOK_URL;
}

function isRenderableImg(url) {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:image/"));
}

function setSyncBtnState(text, disabled = false) {
  const btn = document.getElementById("btn-sync-now");
  if (!btn) return;
  btn.textContent = text;
  btn.disabled = disabled;
}

/* ---------- Storage (IndexedDB with localStorage fallback) ---------- */
function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error("No IndexedDB"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadState() {
  try {
    const db = await openDB();
    const saved = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get("main");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (saved) return saved;
  } catch (e) {
    const ls = localStorage.getItem(DB_NAME);
    if (ls) return JSON.parse(ls);
  }
  return structuredClone(SEED_DATA);
}

async function saveState(shouldPush = true) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(state, "main");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    try { localStorage.setItem(DB_NAME, JSON.stringify(state)); } catch (_) {}
  }
  updateDefectBadge();
  if (shouldPush && getWebhookUrl()) {
    schedulePushToCloud();
  }
}

function schedulePushToCloud() {
  clearTimeout(syncTimer);
  setSyncBtnState("⏳ รอซิงค์...");
  syncTimer = setTimeout(() => pushToGoogleSheet(true), 1200);
}

async function pullFromGoogleSheet(silent = false) {
  const url = getWebhookUrl();
  if (!url || isSyncing) return;
  isSyncing = true;
  setSyncBtnState("🔄 กำลังดึงข้อมูล...", true);
  try {
    const resp = await fetch(url, { method: "GET", cache: "no-store" });
    const json = await resp.json();
    if (json && json.ok && json.state) {
      state.houses = json.state.houses || [];
      state.inspections = json.state.inspections || [];
      state.results = json.state.results || [];
      await saveState(false);
      render();
      const t = new Date();
      setSyncBtnState(`☁️ ซิงค์แล้ว ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`);
      if (!silent) showToast("อัปเดตข้อมูลล่าสุดจาก Google Sheet แล้ว");
    } else {
      throw new Error(json?.error || "Invalid response");
    }
  } catch (e) {
    console.warn("Pull sync failed:", e);
    setSyncBtnState("📴 ออฟไลน์");
    if (!silent) showToast("ไม่สามารถดึงข้อมูลจากคลาวด์ได้ (โหมดออฟไลน์)");
  } finally {
    isSyncing = false;
    const btn = document.getElementById("btn-sync-now");
    if (btn) btn.disabled = false;
  }
}

async function pushToGoogleSheet(silent = false) {
  const url = getWebhookUrl();
  if (!url) return;
  if (isSyncing) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => pushToGoogleSheet(silent), 1500);
    return;
  }
  isSyncing = true;
  setSyncBtnState("☁️ กำลังบันทึก...", true);
  try {
    const payload = {
      houses: state.houses,
      inspections: state.inspections,
      results: state.results
    };
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    const json = await resp.json();
    if (json && json.ok) {
      if (json.state) {
        state.houses = json.state.houses || state.houses;
        state.inspections = json.state.inspections || state.inspections;
        state.results = json.state.results || state.results;
        await saveState(false);
      }
      const t = new Date();
      setSyncBtnState(`☁️ ซิงค์แล้ว ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`);
      if (!silent) showToast("ซิงค์ข้อมูลขึ้น Google Sheet เรียบร้อยแล้ว!");
    } else {
      throw new Error(json?.error || "Push failed");
    }
  } catch (e) {
    console.warn("Push sync failed:", e);
    setSyncBtnState("⚠️ ซิงค์ไม่สำเร็จ");
    if (!silent) showToast("บันทึกในเครื่องแล้ว (รอซิงค์เมื่อมีเน็ต)");
  } finally {
    isSyncing = false;
    const btn = document.getElementById("btn-sync-now");
    if (btn) btn.disabled = false;
  }
}

/* ---------- Utilities ---------- */
function uid(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function nowStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

function compressImage(file, maxDim = 1200, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) { height = Math.round((height * maxDim) / width); width = maxDim; }
          else { width = Math.round((width * maxDim) / height); height = maxDim; }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---------- Core Domain Calculations ---------- */
function getFailVisitCount(res) {
  if (res.status !== "ไม่ผ่าน") return 0;
  return state.results.filter(
    (r) =>
      r.houseId === res.houseId &&
      r.itemCode === res.itemCode &&
      r.zone === res.zone &&
      r.status === "ไม่ผ่าน" &&
      Number(r.roundNo) <= Number(res.roundNo)
  ).length;
}

function getInspectionStats(inspectionId) {
  const items = state.results.filter((r) => r.inspectionId === inspectionId);
  const total = items.length;
  const pass = items.filter((r) => r.status === "ผ่าน").length;
  const fail = items.filter((r) => r.status === "ไม่ผ่าน").length;
  const pending = items.filter((r) => r.status === "รอตรวจ").length;
  const rate = total ? Math.round((pass / total) * 100) : 0;
  return { total, pass, fail, pending, rate };
}

function statusBadge(status) {
  if (status === "ผ่าน" || status === "ผ่านการตรวจรับ" || status === "ส่งมอบแล้ว") {
    return `<span class="badge badge-pass">✓ ${esc(status)}</span>`;
  }
  if (status === "ไม่ผ่าน") {
    return `<span class="badge badge-fail">✕ ไม่ผ่าน</span>`;
  }
  if (status === "รอแก้ไข" || status === "รอโครงการแก้") {
    return `<span class="badge badge-warn">⏳ ${esc(status)}</span>`;
  }
  return `<span class="badge badge-muted">${esc(status || "รอตรวจ")}</span>`;
}

function updateDefectBadge() {
  const count = state.results.filter((r) => r.status === "ไม่ผ่าน").length;
  const badge = document.getElementById("nav-defect-badge");
  if (badge) badge.textContent = count;
}

/* ---------- Navigation ---------- */
function navigate(view, params = {}) {
  currentView = view;
  if (params.houseId !== undefined) activeHouseId = params.houseId;
  if (params.inspectionId !== undefined) activeInspectionId = params.inspectionId;

  document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
    const v = btn.dataset.view;
    const isMatch = v === view || (view === "house-detail" && v === "houses") || (view === "inspection-sheet" && v === "houses");
    btn.classList.toggle("active", isMatch);
  });

  const backBtn = document.getElementById("btn-back-top");
  backBtn.style.display = (view === "house-detail" || view === "inspection-sheet") ? "inline-flex" : "none";

  render();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function render() {
  const container = document.getElementById("view-container");
  const titleEl = document.getElementById("page-title");
  const subEl = document.getElementById("page-subtitle");

  if (currentView === "dashboard") {
    titleEl.textContent = "แดชบอร์ดภาพรวม";
    subEl.textContent = "สรุปผลการตรวจรับบ้านและติดตามรายการที่ไม่ผ่านทั้งหมด";
    container.innerHTML = renderDashboard();
  } else if (currentView === "houses") {
    titleEl.textContent = "โครงการและบ้านลูกค้า";
    subEl.textContent = `ทั้งหมด ${state.houses.length} หลัง — เลือกบ้านเพื่อเข้าตรวจหรือดูประวัติรอบตรวจ`;
    container.innerHTML = renderHouses();
  } else if (currentView === "house-detail") {
    const house = state.houses.find((h) => h.id === activeHouseId);
    if (!house) return navigate("houses");
    titleEl.textContent = `${house.ownerName} (${house.houseNo})`;
    subEl.textContent = `${house.projectName} • ${house.houseType}`;
    container.innerHTML = renderHouseDetail(house);
  } else if (currentView === "inspection-sheet") {
    const ins = state.inspections.find((i) => i.id === activeInspectionId);
    const house = ins ? state.houses.find((h) => h.id === ins.houseId) : null;
    if (!ins || !house) return navigate("houses");
    titleEl.textContent = `ใบตรวจรับบ้าน รอบที่ ${ins.roundNo}`;
    subEl.textContent = `${house.ownerName} • ${house.projectName} (${house.houseNo})`;
    container.innerHTML = renderInspectionSheet(house, ins);
    initSignaturePads(ins);
  } else if (currentView === "defects") {
    titleEl.textContent = "ติดตามงานไม่ผ่าน (Defect Tracker)";
    subEl.textContent = "รวมทุกรายการที่ไม่ผ่านพร้อมจำนวนครั้งที่เข้าตรวจซ้ำ";
    container.innerHTML = renderDefects();
  } else if (currentView === "checklist-master") {
    titleEl.textContent = "เช็คลิสต์มาตรฐานตรวจรับบ้าน (40 รายการ)";
    subEl.textContent = "ครอบคลุมงานสถาปัตยกรรม งานสุขภัณฑ์ งานไฟฟ้า และงานประปา";
    container.innerHTML = renderChecklistMaster();
  }
}

/* ---------- View 1: Dashboard ---------- */
function renderDashboard() {
  const totalHouses = state.houses.length;
  const totalInspections = state.inspections.length;
  const totalResults = state.results.length;
  const passCount = state.results.filter((r) => r.status === "ผ่าน").length;
  const failCount = state.results.filter((r) => r.status === "ไม่ผ่าน").length;
  const passRate = totalResults ? Math.round((passCount / totalResults) * 100) : 0;

  const catHtml = CATEGORIES.map((cat) => {
    const list = state.results.filter((r) => r.category === cat);
    const p = list.filter((r) => r.status === "ผ่าน").length;
    const f = list.filter((r) => r.status === "ไม่ผ่าน").length;
    const pct = list.length ? Math.round((p / list.length) * 100) : 0;
    return `
      <div class="cat-row">
        <div class="cat-row-head">
          <span>${esc(cat)}</span>
          <span>ผ่าน ${p}/${list.length} (${pct}%) ${f > 0 ? `<strong style="color:var(--fail)">• ไม่ผ่าน ${f}</strong>` : ""}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>`;
  }).join("");

  const failedItems = state.results
    .filter((r) => r.status === "ไม่ผ่าน")
    .map((r) => ({ ...r, failCount: getFailVisitCount(r) }))
    .sort((a, b) => b.failCount - a.failCount || b.roundNo - a.roundNo);

  const defectRows = failedItems.length
    ? failedItems.map((r) => {
        const h = state.houses.find((x) => x.id === r.houseId);
        return `
          <tr style="cursor:pointer" onclick="navigate('inspection-sheet',{houseId:'${r.houseId}',inspectionId:'${r.inspectionId}'})">
            <td><strong>${esc(h?.ownerName || r.houseId)}</strong><br><small style="color:var(--text-muted)">${esc(h?.houseNo || "")}</small></td>
            <td>รอบ ${r.roundNo}</td>
            <td>${esc(r.category)}</td>
            <td>${esc(r.zone)}</td>
            <td>${esc(r.checkItem)}</td>
            <td><span class="badge ${r.failCount > 1 ? "badge-fail-repeat" : "badge-fail"}">ไม่ผ่านครั้งที่ ${r.failCount}</span></td>
            <td>${r.photos?.length || 0} รูป</td>
          </tr>`;
      }).join("")
    : `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px;">🎉 ยังไม่มีรายการที่ไม่ผ่าน</td></tr>`;

  return `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">จำนวนบ้านทั้งหมด</div><div class="kpi-value">${totalHouses}</div></div>
      <div class="kpi-card"><div class="kpi-label">รอบการตรวจทั้งหมด</div><div class="kpi-value">${totalInspections}</div></div>
      <div class="kpi-card pass"><div class="kpi-label">รายการที่ผ่าน</div><div class="kpi-value">${passCount}</div></div>
      <div class="kpi-card fail"><div class="kpi-label">รายการที่ไม่ผ่าน</div><div class="kpi-value">${failCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">อัตราความเรียบร้อย</div><div class="kpi-value">${passRate}%</div></div>
    </div>

    <div class="grid-2" style="margin-bottom:20px;">
      <div class="card">
        <h3 style="margin-bottom:14px;font-size:16px;">📊 ความเรียบร้อยแยกตาม 4 หมวดงาน</h3>
        ${catHtml}
      </div>
      <div class="card">
        <h3 style="margin-bottom:14px;font-size:16px;">🏡 บ้านล่าสุดในระบบ</h3>
        ${state.houses.slice(0, 4).map((h) => {
          const insCount = state.inspections.filter((i) => i.houseId === h.id).length;
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);cursor:pointer" onclick="navigate('house-detail',{houseId:'${h.id}'})">
              <div>
                <div style="font-weight:600;font-size:14px;">${esc(h.ownerName)} (${esc(h.houseNo)})</div>
                <div style="font-size:12px;color:var(--text-muted);">${esc(h.projectName)} • ตรวจแล้ว ${insCount} รอบ</div>
              </div>
              ${statusBadge(h.overallStatus)}
            </div>`;
        }).join("")}
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;">
        <h3 style="font-size:16px;">⚠️ รายการงานที่ไม่ผ่านและจำนวนครั้งที่เข้าตรวจ</h3>
        <button class="btn btn-outline btn-sm" onclick="navigate('defects')">ดูทั้งหมด →</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>เจ้าของบ้าน</th><th>รอบ</th><th>หมวดงาน</th><th>บริเวณ/ห้อง</th><th>รายการตรวจ</th><th>จำนวนครั้งที่ไม่ผ่าน</th><th>รูปถ่าย</th></tr>
          </thead>
          <tbody>${defectRows}</tbody>
        </table>
      </div>
    </div>`;
}

/* ---------- View 2: Houses ---------- */
function renderHouses() {
  const q = houseSearchQuery.trim().toLowerCase();
  const filtered = state.houses.filter(
    (h) => !q || `${h.ownerName} ${h.projectName} ${h.houseNo} ${h.houseType}`.toLowerCase().includes(q)
  );

  return `
    <div style="display:flex;gap:10px;margin-bottom:18px;flex-wrap:wrap;">
      <input type="text" placeholder="🔍 ค้นหาชื่อเจ้าของบ้าน, โครงการ, บ้านเลขที่..." value="${esc(houseSearchQuery)}" oninput="houseSearchQuery=this.value;render();" style="max-width:420px;" />
    </div>
    <div class="house-grid">
      ${filtered.map((h) => {
        const rounds = state.inspections.filter((i) => i.houseId === h.id);
        const failCount = state.results.filter((r) => r.houseId === h.id && r.status === "ไม่ผ่าน").length;
        return `
          <div class="house-card" onclick="navigate('house-detail',{houseId:'${h.id}'})">
            <div class="house-cover">
              ${isRenderableImg(h.photo) ? `<img src="${h.photo}" alt="รูปหน้าบ้าน" />` : `🏡`}
            </div>
            <div class="house-body">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <div class="house-title">${esc(h.ownerName)}</div>
                ${statusBadge(h.overallStatus)}
              </div>
              <div class="house-meta">📍 ${esc(h.projectName)} • บ้านเลขที่ ${esc(h.houseNo)}</div>
              <div class="house-meta">📐 ${esc(h.houseType)} • พื้นที่ใช้สอย ${esc(h.usableArea || "-")} ตร.ม.</div>
              <div class="house-meta">📞 ${esc(h.ownerPhone || "-")}</div>
            </div>
            <div class="house-footer">
              <span style="font-size:12.5px;color:var(--text-muted);">ตรวจแล้ว <strong>${rounds.length}</strong> รอบ</span>
              <span style="font-size:12.5px;color:${failCount > 0 ? "var(--fail)" : "var(--pass)"};font-weight:600;">
                ${failCount > 0 ? `ไม่ผ่าน ${failCount} รายการ` : "ไม่มีจุดไม่ผ่าน"}
              </span>
            </div>
          </div>`;
      }).join("")}
    </div>`;
}

/* ---------- View 3: House Detail & Rounds ---------- */
function renderHouseDetail(house) {
  const rounds = state.inspections
    .filter((i) => i.houseId === house.id)
    .sort((a, b) => b.roundNo - a.roundNo);

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;" class="no-print">
      <button class="btn btn-outline btn-sm" onclick="navigate('houses')">← กลับหน้ารายชื่อบ้าน</button>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline btn-sm" onclick="openHouseModal('${house.id}')">✏️ แก้ไขข้อมูลบ้าน</button>
        <button class="btn btn-primary btn-sm" onclick="openNewRoundModal('${house.id}')">+ เปิดรอบตรวจใหม่ (รอบที่ ${rounds.length + 1})</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:center;">
        <div style="width:140px;height:105px;border-radius:12px;overflow:hidden;background:var(--navy);display:flex;align-items:center;justify-content:center;color:#fff;font-size:36px;flex-shrink:0;">
          ${isRenderableImg(house.photo) ? `<img src="${house.photo}" style="width:100%;height:100%;object-fit:cover;cursor:pointer" onclick="openLightbox('${house.photo}','รูปหน้าบ้าน ${esc(house.ownerName)}')" />` : "🏡"}
        </div>
        <div style="flex:1;min-width:240px;">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
            <h2 style="font-size:19px;">${esc(house.ownerName)}</h2>
            ${statusBadge(house.overallStatus)}
          </div>
          <div style="font-size:13.5px;color:var(--text-muted);display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:4px 16px;">
            <div><strong>โครงการ:</strong> ${esc(house.projectName)} (${esc(house.houseNo)})</div>
            <div><strong>ประเภท:</strong> ${esc(house.houseType)}</div>
            <div><strong>พื้นที่ใช้สอย:</strong> ${esc(house.usableArea || "-")} ตร.ม. / ที่ดิน ${esc(house.landArea || "-")} ตร.วา</div>
            <div><strong>เบอร์โทร:</strong> ${esc(house.ownerPhone || "-")}</div>
            <div><strong>อีเมล:</strong> ${esc(house.ownerEmail || "-")}</div>
            <div><strong>ที่อยู่:</strong> ${esc(house.address || "-")}</div>
          </div>
          ${house.notes ? `<div style="margin-top:8px;font-size:13px;background:#F8FAFC;padding:8px 12px;border-radius:8px;">📝 ${esc(house.notes)}</div>` : ""}
        </div>
      </div>
    </div>

    <h3 style="margin-bottom:12px;font-size:16px;">📋 ประวัติรอบการตรวจรับบ้าน (${rounds.length} รอบ)</h3>
    ${rounds.length ? rounds.map((ins) => {
      const st = getInspectionStats(ins.id);
      const hasSigs = Boolean(ins.inspectorSignature && ins.ownerSignature);
      return `
        <div class="card" style="margin-bottom:12px;cursor:pointer;" onclick="navigate('inspection-sheet',{houseId:'${house.id}',inspectionId:'${ins.id}'})">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
            <div>
              <div style="font-size:16px;font-weight:600;color:var(--navy-dark);">
                รอบการตรวจที่ ${ins.roundNo} — วันที่ ${esc(ins.inspectionDate)}
              </div>
              <div style="font-size:13px;color:var(--text-muted);margin-top:2px;">
                ผู้ตรวจ: ${esc(ins.inspectorName)} • ลายเซ็น: ${hasSigs ? '<span style="color:var(--pass)">✓ ลงนามครบแล้ว</span>' : '<span style="color:var(--warn)">ยังไม่ครบ</span>'}
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="badge badge-pass">ผ่าน ${st.pass}</span>
              <span class="badge badge-fail">ไม่ผ่าน ${st.fail}</span>
              <span class="badge badge-info">${st.rate}%</span>
              ${statusBadge(ins.roundStatus)}
              <button class="btn btn-primary btn-sm">เปิดใบตรวจ →</button>
            </div>
          </div>
        </div>`;
    }).join("") : `<div class="card" style="text-align:center;padding:32px;color:var(--text-muted);">ยังไม่มีรอบการตรวจ กดปุ่ม "+ เปิดรอบตรวจใหม่" ด้านบนเพื่อเริ่มตรวจรับบ้าน</div>`}
  `;
}

/* ---------- View 4: Inspection Check Sheet ---------- */
function renderInspectionSheet(house, ins) {
  const allItems = state.results.filter((r) => r.inspectionId === ins.id);
  const st = getInspectionStats(ins.id);
  const visibleItems = activeCategoryFilter === "ทั้งหมด"
    ? allItems
    : allItems.filter((r) => r.category === activeCategoryFilter);

  const pills = ["ทั้งหมด", ...CATEGORIES].map((cat) => {
    const cnt = cat === "ทั้งหมด" ? allItems.length : allItems.filter((r) => r.category === cat).length;
    return `<button class="pill ${activeCategoryFilter === cat ? "active" : ""}" onclick="activeCategoryFilter='${cat}';render();">${cat} (${cnt})</button>`;
  }).join("");

  const cardsHtml = visibleItems.length
    ? visibleItems.map((r) => {
        const failCount = getFailVisitCount(r);
        const master = CHECKLIST_MASTER.find((m) => m.code === r.itemCode);
        const statusCls = r.status === "ผ่าน" ? "status-pass" : r.status === "ไม่ผ่าน" ? "status-fail" : "";
        const photosHtml = (r.photos || []).filter((p) => isRenderableImg(p.dataUrl)).map((p, idx) => `
          <div class="photo-thumb">
            <img src="${p.dataUrl}" alt="photo" onclick="openLightbox('${p.dataUrl}','${esc(p.type)} — ${esc(p.caption || r.checkItem)}')" />
            <button class="photo-del-btn no-print" title="ลบรูป" onclick="deletePhoto('${r.id}',${idx})">✕</button>
            <div class="photo-thumb-meta" title="${esc(p.caption || p.type)}">${esc(p.type)}</div>
          </div>`).join("");

        return `
          <div class="check-card ${statusCls}" id="card-${r.id}">
            <div class="check-head">
              <div style="flex:1;min-width:220px;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
                  <span class="badge badge-info">${esc(r.category)}</span>
                  <span class="badge badge-muted">📍 ${esc(r.zone)}</span>
                  ${failCount > 0 ? `<span class="badge ${failCount > 1 ? "badge-fail-repeat" : "badge-fail"}">⚠️ ไม่ผ่านครั้งที่ ${failCount}</span>` : ""}
                </div>
                <div class="check-title">${esc(r.itemCode)} — ${esc(r.checkItem)}</div>
                ${master ? `<div class="check-criteria">เกณฑ์มาตรฐาน: ${esc(master.criteria)}</div>` : ""}
              </div>
              <div class="status-btn-group no-print">
                <button class="status-btn ${r.status === "ผ่าน" ? "active-pass" : ""}" onclick="setItemStatus('${r.id}','ผ่าน')">✓ ผ่าน</button>
                <button class="status-btn ${r.status === "ไม่ผ่าน" ? "active-fail" : ""}" onclick="setItemStatus('${r.id}','ไม่ผ่าน')">✕ ไม่ผ่าน</button>
                <button class="status-btn ${r.status === "รอตรวจ" ? "active-pending" : ""}" onclick="setItemStatus('${r.id}','รอตรวจ')">รอตรวจ</button>
                <button class="status-btn ${r.status === "N/A" ? "active-na" : ""}" onclick="setItemStatus('${r.id}','N/A')">N/A</button>
                <button class="btn-icon" title="ลบรายการ" onclick="deleteResultItem('${r.id}')">🗑️</button>
              </div>
            </div>

            <div class="check-fields">
              <div class="form-group" style="margin:0;">
                <label>บริเวณ / ห้อง</label>
                <input type="text" value="${esc(r.zone)}" onchange="updateResultField('${r.id}','zone',this.value)" />
              </div>
              ${r.status === "ไม่ผ่าน" ? `
                <div class="form-group" style="margin:0;">
                  <label>ระดับความเร่งด่วน</label>
                  <select onchange="updateResultField('${r.id}','severity',this.value)">
                    ${["เร่งด่วน", "ปานกลาง", "เล็กน้อย"].map((s) => `<option ${r.severity === s ? "selected" : ""}>${s}</option>`).join("")}
                  </select>
                </div>
                <div class="form-group" style="margin:0;">
                  <label>สถานะการแก้ไข</label>
                  <select onchange="updateResultField('${r.id}','fixStatus',this.value)">
                    ${["รอโครงการแก้", "แก้ไขแล้วรอตรวจซ้ำ", "ปิดงานแล้ว"].map((s) => `<option ${r.fixStatus === s ? "selected" : ""}>${s}</option>`).join("")}
                  </select>
                </div>` : ""}
              <div class="form-group" style="margin:0;grid-column:1/-1;">
                <label>รายละเอียดจุดบกพร่อง / หมายเหตุ</label>
                <textarea rows="2" placeholder="ระบุรายละเอียดจุดบกพร่องหรือผลการตรวจ..." onchange="updateResultField('${r.id}','detail',this.value)">${esc(r.detail || "")}</textarea>
              </div>
            </div>

            <div class="photo-section">
              <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
                <span style="font-size:12.5px;font-weight:600;color:var(--navy-dark);">📷 รูปถ่ายประกอบ (${(r.photos || []).length} รูป)</span>
                <div style="display:flex;gap:6px;align-items:center;" class="no-print">
                  <select id="ptype-${r.id}" style="width:auto;padding:6px 10px;font-size:12px;">
                    <option value="จุดบกพร่อง (ก่อนแก้)">จุดบกพร่อง (ก่อนแก้)</option>
                    <option value="ตรวจซ้ำ (หลังแก้)">ตรวจซ้ำ (หลังแก้)</option>
                    <option value="ภาพรวมปกติ">ภาพรวมปกติ</option>
                  </select>
                  <label class="btn btn-outline btn-sm" style="cursor:pointer;">
                    + ถ่ายรูป / แนบหลายรูป
                    <input type="file" accept="image/*" multiple style="display:none;" onchange="handlePhotoUpload('${r.id}', this)" />
                  </label>
                </div>
              </div>
              ${photosHtml ? `<div class="photo-grid">${photosHtml}</div>` : `<div style="font-size:12px;color:var(--text-muted);margin-top:6px;">ยังไม่มีรูปถ่ายประกอบ (กดปุ่มด้านขวาเพื่อถ่ายหรือแนบได้หลายรูป)</div>`}
            </div>
          </div>`;
      }).join("")
    : `<div class="card" style="text-align:center;padding:32px;color:var(--text-muted);">ยังไม่มีรายการเช็คลิสต์ในหมวดนี้ กดปุ่ม <strong>"+ โหลดเช็คลิสต์มาตรฐาน 40 ข้อ"</strong> หรือ <strong>"+ เพิ่มรายการตรวจ"</strong> ด้านบน</div>`;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;" class="no-print">
      <button class="btn btn-outline btn-sm" onclick="navigate('house-detail',{houseId:'${house.id}'})">← กลับหน้าข้อมูลบ้าน</button>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline btn-sm" onclick="loadAllMasterChecklist('${ins.id}')">📋 โหลดเช็คลิสต์มาตรฐาน 40 ข้อ</button>
        <button class="btn btn-primary btn-sm" onclick="openAddCheckItemModal('${ins.id}')">+ เพิ่มรายการตรวจ</button>
        <button class="btn btn-success btn-sm" onclick="window.print()">🖨️ พิมพ์ / บันทึก PDF</button>
      </div>
    </div>

    <!-- Header Summary Card -->
    <div class="card" style="margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:12px;">
        <div>
          <div style="font-size:18px;font-weight:700;color:var(--navy-dark);">รายงานตรวจรับบ้าน — รอบที่ ${ins.roundNo}</div>
          <div style="font-size:13px;color:var(--text-muted);">
            เจ้าของบ้าน: <strong>${esc(house.ownerName)}</strong> • ${esc(house.projectName)} (${esc(house.houseNo)}) • วันที่ตรวจ: ${esc(ins.inspectionDate)} • ผู้ตรวจ: ${esc(ins.inspectorName)}
          </div>
        </div>
        <div class="no-print" style="display:flex;gap:8px;align-items:center;">
          <label style="font-size:12.5px;color:var(--text-muted);">สถานะรอบตรวจ:</label>
          <select style="width:auto;" onchange="updateInspectionField('${ins.id}','roundStatus',this.value)">
            ${["กำลังตรวจ", "รอแก้ไข", "ส่งมอบแล้ว"].map((s) => `<option ${ins.roundStatus === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="kpi-grid" style="margin-bottom:0;">
        <div class="kpi-card" style="padding:12px;"><div class="kpi-label">รายการทั้งหมด</div><div class="kpi-value" style="font-size:22px;">${st.total}</div></div>
        <div class="kpi-card pass" style="padding:12px;"><div class="kpi-label">ผ่าน</div><div class="kpi-value" style="font-size:22px;">${st.pass}</div></div>
        <div class="kpi-card fail" style="padding:12px;"><div class="kpi-label">ไม่ผ่าน</div><div class="kpi-value" style="font-size:22px;">${st.fail}</div></div>
        <div class="kpi-card" style="padding:12px;"><div class="kpi-label">ความเรียบร้อย</div><div class="kpi-value" style="font-size:22px;">${st.rate}%</div></div>
      </div>
    </div>

    <div class="pill-bar no-print">${pills}</div>

    ${cardsHtml}

    <!-- Summary Notes & Signatures -->
    <div class="card" style="margin-top:20px;">
      <h3 style="font-size:16px;margin-bottom:10px;">✍️ สรุปผลการตรวจและลงลายเซ็นรับรอง</h3>
      <div class="form-group">
        <label>สรุปผลการตรวจ / ข้อเสนอแนะเพิ่มเติม</label>
        <textarea placeholder="บันทึกสรุปภาพรวมการตรวจรอบนี้..." onchange="updateInspectionField('${ins.id}','summaryNotes',this.value)">${esc(ins.summaryNotes || "")}</textarea>
      </div>
      <div class="sig-grid">
        <div class="sig-box">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>ลายเซ็นผู้ตรวจ (${esc(ins.inspectorName)})</strong>
            <button class="btn btn-outline btn-sm no-print" onclick="clearSig('sig-inspector','${ins.id}','inspectorSignature')">ล้างลายเซ็น</button>
          </div>
          <canvas id="sig-inspector" class="sig-canvas"></canvas>
          <div style="font-size:12px;color:var(--text-muted);text-align:center;">เซ็นด้วยนิ้ว ปากกา หรือเมาส์ในกรอบด้านบน</div>
        </div>
        <div class="sig-box">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>ลายเซ็นเจ้าของบ้าน (${esc(house.ownerName)})</strong>
            <button class="btn btn-outline btn-sm no-print" onclick="clearSig('sig-owner','${ins.id}','ownerSignature')">ล้างลายเซ็น</button>
          </div>
          <canvas id="sig-owner" class="sig-canvas"></canvas>
          <div style="font-size:12px;color:var(--text-muted);text-align:center;">ลงนามรับทราบผลการตรวจ • ${esc(ins.signedDate || "ยังไม่ระบุวันเวลา")}</div>
        </div>
      </div>
    </div>`;
}

/* ---------- View 5: Defect Tracker ---------- */
function renderDefects() {
  const houseOptions = [`<option value="ALL">บ้านทั้งหมด (${state.houses.length} หลัง)</option>`]
    .concat(state.houses.map((h) => `<option value="${h.id}" ${activeDefectHouseFilter === h.id ? "selected" : ""}>${esc(h.ownerName)} (${esc(h.houseNo)})</option>`))
    .join("");

  const items = state.results
    .filter((r) => r.status === "ไม่ผ่าน" && (activeDefectHouseFilter === "ALL" || r.houseId === activeDefectHouseFilter))
    .map((r) => ({ ...r, failCount: getFailVisitCount(r) }))
    .sort((a, b) => b.failCount - a.failCount || b.roundNo - a.roundNo);

  return `
    <div style="display:flex;gap:10px;margin-bottom:16px;align-items:center;flex-wrap:wrap;">
      <select style="max-width:300px;" onchange="activeDefectHouseFilter=this.value;render();">${houseOptions}</select>
      <span class="badge badge-fail">พบงานไม่ผ่านทั้งหมด ${items.length} รายการ</span>
    </div>
    ${items.length ? items.map((r) => {
      const h = state.houses.find((x) => x.id === r.houseId);
      return `
        <div class="check-card status-fail" style="cursor:pointer;" onclick="navigate('inspection-sheet',{houseId:'${r.houseId}',inspectionId:'${r.inspectionId}'})">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
            <div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
                <span class="badge ${r.failCount > 1 ? "badge-fail-repeat" : "badge-fail"}">⚠️ ไม่ผ่านครั้งที่ ${r.failCount}</span>
                <span class="badge badge-info">${esc(r.category)}</span>
                <span class="badge badge-muted">รอบตรวจที่ ${r.roundNo}</span>
                <span class="badge badge-warn">${esc(r.fixStatus || "รอโครงการแก้")}</span>
              </div>
              <div class="check-title">${esc(r.checkItem)} — <span style="color:var(--text-muted);font-weight:400;">${esc(r.zone)}</span></div>
              <div style="font-size:13px;color:var(--text-muted);margin-top:4px;">🏡 ${esc(h?.ownerName || "")} (${esc(h?.projectName || "")} ${esc(h?.houseNo || "")})</div>
              <div style="font-size:13.5px;margin-top:6px;">${esc(r.detail || "-")}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:12.5px;color:var(--text-muted);">📷 ${(r.photos || []).length} รูป</div>
              <button class="btn btn-outline btn-sm" style="margin-top:8px;">เปิดแก้ไข →</button>
            </div>
          </div>
        </div>`;
    }).join("") : `<div class="card" style="text-align:center;padding:36px;color:var(--text-muted);">🎉 ไม่มีรายการงานที่ไม่ผ่าน</div>`}
  `;
}

/* ---------- View 6: Checklist Master ---------- */
function renderChecklistMaster() {
  return CATEGORIES.map((cat) => {
    const list = CHECKLIST_MASTER.filter((m) => m.category === cat);
    return `
      <div class="card" style="margin-bottom:16px;">
        <h3 style="font-size:16px;margin-bottom:12px;color:var(--navy);">${esc(cat)} (${list.length} รายการ)</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>รหัส</th><th>หมวดย่อย</th><th>รายการตรวจสอบ</th><th>เกณฑ์มาตรฐาน</th><th>ความสำคัญ</th></tr></thead>
            <tbody>
              ${list.map((m) => `
                <tr>
                  <td><strong>${esc(m.code)}</strong></td>
                  <td>${esc(m.sub)}</td>
                  <td>${esc(m.item)}</td>
                  <td style="color:var(--text-muted);">${esc(m.criteria)}</td>
                  <td><span class="badge ${m.priority === "สูง" ? "badge-fail" : m.priority === "กลาง" ? "badge-warn" : "badge-muted"}">${esc(m.priority)}</span></td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }).join("");
}

/* ---------- Actions: Checklist Items & Photos ---------- */
function setItemStatus(resultId, newStatus) {
  const item = state.results.find((r) => r.id === resultId);
  if (!item) return;
  item.status = newStatus;
  if (newStatus === "ผ่าน") { item.severity = "ปกติ"; item.fixStatus = "ปิดงานแล้ว"; }
  else if (newStatus === "ไม่ผ่าน" && (!item.severity || item.severity === "ปกติ")) {
    item.severity = "ปานกลาง"; item.fixStatus = "รอโครงการแก้";
  }
  saveState();
  render();
}

function updateResultField(resultId, field, value) {
  const item = state.results.find((r) => r.id === resultId);
  if (!item) return;
  item[field] = value;
  saveState();
  if (field === "zone") render();
}

function deleteResultItem(resultId) {
  if (!confirm("ต้องการลบรายการตรวจนี้ใช่หรือไม่?")) return;
  state.results = state.results.filter((r) => r.id !== resultId);
  saveState();
  render();
  showToast("ลบรายการตรวจแล้ว");
}

async function handlePhotoUpload(resultId, input) {
  const item = state.results.find((r) => r.id === resultId);
  if (!item || !input.files.length) return;
  const typeSelect = document.getElementById(`ptype-${resultId}`);
  const photoType = typeSelect ? typeSelect.value : "จุดบกพร่อง (ก่อนแก้)";
  item.photos = item.photos || [];

  showToast(`กำลังย่อขนาดและบันทึกรูปภาพ ${input.files.length} รูป...`);
  for (const file of Array.from(input.files)) {
    try {
      const dataUrl = await compressImage(file);
      item.photos.push({
        id: uid("PHO"),
        type: photoType,
        caption: file.name.replace(/\.[^.]+$/, ""),
        takenAt: nowStr(),
        dataUrl
      });
    } catch (e) { console.error(e); }
  }
  await saveState();
  render();
  showToast("แนบรูปถ่ายเรียบร้อยแล้ว");
}

function deletePhoto(resultId, idx) {
  const item = state.results.find((r) => r.id === resultId);
  if (!item || !item.photos) return;
  item.photos.splice(idx, 1);
  saveState();
  render();
}

function updateInspectionField(insId, field, value) {
  const ins = state.inspections.find((i) => i.id === insId);
  if (!ins) return;
  ins[field] = value;
  saveState();
  showToast("บันทึกข้อมูลแล้ว");
}

function loadAllMasterChecklist(insId) {
  const ins = state.inspections.find((i) => i.id === insId);
  if (!ins) return;
  const existingCodes = new Set(state.results.filter((r) => r.inspectionId === insId).map((r) => r.itemCode));
  let added = 0;
  CHECKLIST_MASTER.forEach((m) => {
    if (!existingCodes.has(m.code)) {
      state.results.push({
        id: uid("RES"),
        inspectionId: ins.id,
        houseId: ins.houseId,
        roundNo: ins.roundNo,
        itemCode: m.code,
        category: m.category,
        zone: "ทั่วไป / ทั้งหลัง",
        checkItem: m.item,
        status: "รอตรวจ",
        severity: "ปกติ",
        detail: "",
        fixStatus: "รอโครงการแก้",
        photos: []
      });
      added++;
    }
  });
  saveState();
  render();
  showToast(added > 0 ? `เพิ่มเช็คลิสต์มาตรฐาน ${added} รายการแล้ว` : "มีเช็คลิสต์มาตรฐานครบทุกข้อแล้ว");
}

/* ---------- Signature Pad (Pointer Events: Touch / Apple Pencil / Mouse) ---------- */
function initSignaturePads(ins) {
  setupCanvas("sig-inspector", ins, "inspectorSignature");
  setupCanvas("sig-owner", ins, "ownerSignature");
}

function setupCanvas(canvasId, ins, field) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(rect.width, 280) * dpr;
  canvas.height = 170 * dpr;
  ctx.scale(dpr, dpr);
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#0F172A";

  if (ins[field]) {
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, canvas.width / dpr, canvas.height / dpr);
    img.src = ins[field];
  }

  let drawing = false;
  const getPos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener("pointerdown", (e) => {
    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    const p = getPos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = getPos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  });

  const endDraw = () => {
    if (!drawing) return;
    drawing = false;
    ins[field] = canvas.toDataURL("image/png");
    ins.signedDate = nowStr();
    saveState();
  };
  canvas.addEventListener("pointerup", endDraw);
  canvas.addEventListener("pointercancel", endDraw);
}

function clearSig(canvasId, insId, field) {
  const ins = state.inspections.find((i) => i.id === insId);
  if (!ins) return;
  ins[field] = "";
  saveState();
  const canvas = document.getElementById(canvasId);
  if (canvas) canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
  showToast("ล้างลายเซ็นแล้ว");
}

/* ---------- Modals ---------- */
function openModal(title, html) {
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").innerHTML = html;
  document.getElementById("modal-backdrop").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modal-backdrop").classList.add("hidden");
}

function openHouseModal(editId = null) {
  const h = editId ? state.houses.find((x) => x.id === editId) : null;
  openModal(h ? "แก้ไขข้อมูลเจ้าของบ้านและบ้าน" : "เพิ่มข้อมูลลูกค้าและบ้านใหม่", `
    <form id="house-form">
      <div class="grid-2" style="gap:10px;">
        <div class="form-group"><label>ชื่อเจ้าของบ้าน *</label><input name="ownerName" required value="${esc(h?.ownerName || "")}" placeholder="เช่น คุณสมชาย ใจดี" /></div>
        <div class="form-group"><label>เบอร์โทรศัพท์</label><input name="ownerPhone" value="${esc(h?.ownerPhone || "")}" placeholder="081-xxx-xxxx" /></div>
      </div>
      <div class="grid-2" style="gap:10px;">
        <div class="form-group"><label>ชื่อโครงการ / หมู่บ้าน *</label><input name="projectName" required value="${esc(h?.projectName || "")}" placeholder="เช่น หมู่บ้านเดอะพาร์ค" /></div>
        <div class="form-group"><label>บ้านเลขที่ / แปลงที่ *</label><input name="houseNo" required value="${esc(h?.houseNo || "")}" placeholder="เช่น 99/12" /></div>
      </div>
      <div class="grid-2" style="gap:10px;">
        <div class="form-group">
          <label>ประเภทบ้าน</label>
          <select name="houseType">
            ${["บ้านเดี่ยว 1 ชั้น", "บ้านเดี่ยว 2 ชั้น", "บ้านแฝด", "ทาวน์โฮม 2 ชั้น", "ทาวน์โฮม 3 ชั้น", "คอนโดมิเนียม", "อาคารพาณิชย์"].map((t) => `<option ${h?.houseType === t ? "selected" : ""}>${t}</option>`).join("")}
          </select>
        </div>
        <div class="form-group">
          <label>สถานะภาพรวม</label>
          <select name="overallStatus">
            ${["รอตรวจ", "กำลังตรวจ", "รอแก้ไข", "ผ่านการตรวจรับ"].map((s) => `<option ${h?.overallStatus === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="grid-2" style="gap:10px;">
        <div class="form-group"><label>พื้นที่ใช้สอย (ตร.ม.)</label><input type="number" step="0.1" name="usableArea" value="${esc(h?.usableArea || "")}" /></div>
        <div class="form-group"><label>ขนาดที่ดิน (ตร.วา)</label><input type="number" step="0.1" name="landArea" value="${esc(h?.landArea || "")}" /></div>
      </div>
      <div class="form-group"><label>อีเมล</label><input type="email" name="ownerEmail" value="${esc(h?.ownerEmail || "")}" /></div>
      <div class="form-group"><label>ที่อยู่</label><input name="address" value="${esc(h?.address || "")}" /></div>
      <div class="form-group"><label>รูปถ่ายหน้าบ้าน (ไม่บังคับ)</label><input type="file" accept="image/*" id="house-photo-input" /></div>
      <div class="form-group"><label>หมายเหตุ</label><textarea name="notes">${esc(h?.notes || "")}</textarea></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">ยกเลิก</button>
        <button type="submit" class="btn btn-primary">💾 บันทึกข้อมูล</button>
      </div>
    </form>
  `);

  document.getElementById("house-form").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const fileInput = document.getElementById("house-photo-input");
    let photoData = h?.photo || "";
    if (fileInput.files[0]) photoData = await compressImage(fileInput.files[0], 1000, 0.78);

    const payload = {
      id: h ? h.id : `H-${String(state.houses.length + 1).padStart(3, "0")}`,
      ownerName: fd.get("ownerName"),
      ownerPhone: fd.get("ownerPhone"),
      ownerEmail: fd.get("ownerEmail"),
      projectName: fd.get("projectName"),
      houseNo: fd.get("houseNo"),
      houseType: fd.get("houseType"),
      usableArea: fd.get("usableArea"),
      landArea: fd.get("landArea"),
      address: fd.get("address"),
      overallStatus: fd.get("overallStatus"),
      notes: fd.get("notes"),
      photo: photoData,
      createdDate: h ? h.createdDate : todayStr()
    };

    if (h) Object.assign(h, payload);
    else state.houses.unshift(payload);

    await saveState();
    closeModal();
    navigate("house-detail", { houseId: payload.id });
    showToast("บันทึกข้อมูลบ้านเรียบร้อยแล้ว");
  };
}

function openNewRoundModal(houseId) {
  const existingRounds = state.inspections.filter((i) => i.houseId === houseId);
  const nextRound = existingRounds.length + 1;
  const lastRound = existingRounds.sort((a, b) => b.roundNo - a.roundNo)[0];
  const prevFailedCount = lastRound
    ? state.results.filter((r) => r.inspectionId === lastRound.id && r.status === "ไม่ผ่าน").length
    : 0;

  openModal(`เปิดรอบตรวจรับบ้าน (รอบที่ ${nextRound})`, `
    <form id="round-form">
      <div class="form-group"><label>วันที่เข้าตรวจ</label><input type="date" name="inspectionDate" required value="${todayStr()}" /></div>
      <div class="form-group"><label>ชื่อผู้ตรวจ / วิศวกร *</label><input name="inspectorName" required value="${esc(lastRound?.inspectorName || "วิศวกรตรวจบ้าน")}" /></div>
      <div class="form-group">
        <label>รายการเช็คลิสต์ตั้งต้นสำหรับรอบนี้</label>
        <select name="initMode">
          ${prevFailedCount > 0 ? `<option value="carry-failed">ดึงเฉพาะรายการที่ไม่ผ่านจากรอบที่ ${lastRound.roundNo} มาตรวจซ้ำ (${prevFailedCount} รายการ)</option>` : ""}
          <option value="master-40">โหลดเช็คลิสต์มาตรฐานครบ 40 รายการ (สถาปัตย์/สุขภัณฑ์/ไฟฟ้า/ประปา)</option>
          <option value="empty">เริ่มใบตรวจเปล่า (เพิ่มรายการเองหน้างาน)</option>
        </select>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">ยกเลิก</button>
        <button type="submit" class="btn btn-primary">🚀 เริ่มตรวจรับบ้าน</button>
      </div>
    </form>
  `);

  document.getElementById("round-form").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const ins = {
      id: uid("INS"),
      houseId,
      roundNo: nextRound,
      inspectionDate: fd.get("inspectionDate"),
      inspectorName: fd.get("inspectorName"),
      roundStatus: "กำลังตรวจ",
      summaryNotes: "",
      inspectorSignature: "",
      ownerSignature: "",
      signedDate: ""
    };
    state.inspections.push(ins);

    const mode = fd.get("initMode");
    if (mode === "carry-failed" && lastRound) {
      const prevFailed = state.results.filter((r) => r.inspectionId === lastRound.id && r.status === "ไม่ผ่าน");
      prevFailed.forEach((pf) => {
        state.results.push({
          id: uid("RES"),
          inspectionId: ins.id,
          houseId,
          roundNo: nextRound,
          itemCode: pf.itemCode,
          category: pf.category,
          zone: pf.zone,
          checkItem: pf.checkItem,
          status: "รอตรวจ",
          severity: pf.severity,
          detail: `[ตรวจซ้ำจากรอบที่ ${lastRound.roundNo}] ${pf.detail || ""}`,
          fixStatus: "แก้ไขแล้วรอตรวจซ้ำ",
          photos: []
        });
      });
    } else if (mode === "master-40") {
      CHECKLIST_MASTER.forEach((m) => {
        state.results.push({
          id: uid("RES"),
          inspectionId: ins.id,
          houseId,
          roundNo: nextRound,
          itemCode: m.code,
          category: m.category,
          zone: "ทั่วไป / ทั้งหลัง",
          checkItem: m.item,
          status: "รอตรวจ",
          severity: "ปกติ",
          detail: "",
          fixStatus: "รอโครงการแก้",
          photos: []
        });
      });
    }

    await saveState();
    closeModal();
    activeCategoryFilter = "ทั้งหมด";
    navigate("inspection-sheet", { houseId, inspectionId: ins.id });
    showToast(`สร้างรอบตรวจที่ ${nextRound} เรียบร้อยแล้ว`);
  };
}

function openAddCheckItemModal(insId) {
  const ins = state.inspections.find((i) => i.id === insId);
  if (!ins) return;

  openModal("เพิ่มรายการตรวจสอบ", `
    <form id="add-item-form">
      <div class="form-group">
        <label>หมวดงาน</label>
        <select name="category" id="add-item-cat">
          ${CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("")}
        </select>
      </div>
      <div class="form-group">
        <label>เลือกจากเช็คลิสต์มาตรฐาน</label>
        <select name="itemCode" id="add-item-master"></select>
      </div>
      <div class="form-group">
        <label>บริเวณ / ห้อง</label>
        <input name="zone" list="zone-suggestions" required value="ห้องนั่งเล่นชั้น 1" />
        <datalist id="zone-suggestions">${DEFAULT_ZONES.map((z) => `<option value="${z}">`).join("")}</datalist>
      </div>
      <div class="form-group">
        <label>สถานะเบื้องต้น</label>
        <select name="status">
          <option value="ไม่ผ่าน">ไม่ผ่าน</option>
          <option value="ผ่าน">ผ่าน</option>
          <option value="รอตรวจ">รอตรวจ</option>
        </select>
      </div>
      <div class="form-group"><label>รายละเอียดเพิ่มเติม</label><textarea name="detail" placeholder="ระบุตำแหน่งหรือลักษณะปัญหา..."></textarea></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">ยกเลิก</button>
        <button type="submit" class="btn btn-primary">+ เพิ่มรายการ</button>
      </div>
    </form>
  `);

  const catSel = document.getElementById("add-item-cat");
  const masterSel = document.getElementById("add-item-master");
  const populateMaster = () => {
    const list = CHECKLIST_MASTER.filter((m) => m.category === catSel.value);
    masterSel.innerHTML = list.map((m) => `<option value="${m.code}">${m.code} — ${m.item}</option>`).join("");
  };
  catSel.onchange = populateMaster;
  populateMaster();

  document.getElementById("add-item-form").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const master = CHECKLIST_MASTER.find((m) => m.code === fd.get("itemCode"));
    const st = fd.get("status");
    state.results.unshift({
      id: uid("RES"),
      inspectionId: ins.id,
      houseId: ins.houseId,
      roundNo: ins.roundNo,
      itemCode: master.code,
      category: master.category,
      zone: fd.get("zone"),
      checkItem: master.item,
      status: st,
      severity: st === "ไม่ผ่าน" ? "ปานกลาง" : "ปกติ",
      detail: fd.get("detail"),
      fixStatus: st === "ไม่ผ่าน" ? "รอโครงการแก้" : "ปิดงานแล้ว",
      photos: []
    });
    await saveState();
    closeModal();
    render();
    showToast("เพิ่มรายการตรวจสอบแล้ว");
  };
}

/* ---------- Sync & Backup Modal ---------- */
function openSyncModal() {
  openModal("☁️ ซิงค์ Google Sheets และสำรองข้อมูล", `
    <div style="margin-bottom:16px;">
      <h4 style="font-size:14.5px;margin-bottom:8px;">1. ส่งออกข้อมูล (Excel / Google Sheets / Backup)</h4>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-primary btn-sm" onclick="exportCSV()">📥 ส่งออก CSV (เปิดใน Google Sheets/Excel)</button>
        <button class="btn btn-outline btn-sm" onclick="exportJSON()">💾 สำรองไฟล์ JSON</button>
        <label class="btn btn-outline btn-sm" style="cursor:pointer;">
          📂 นำเข้าไฟล์ JSON
          <input type="file" accept=".json" style="display:none;" onchange="importJSON(this)" />
        </label>
      </div>
    </div>

    <div style="border-top:1px solid var(--border);padding-top:14px;margin-bottom:16px;">
      <h4 style="font-size:14.5px;margin-bottom:6px;">2. ซิงค์ตรงเข้า Google Sheet (ผ่าน Apps Script Webhook)</h4>
      <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px;">นำโค้ดจากไฟล์ <code>apps-script/Code.gs</code> ไปวางใน Google Sheet ของคุณแล้ว Deploy เป็น Web App จากนั้นนำ URL มาวางด้านล่าง</p>
      <div class="form-group">
        <input type="url" id="webhook-url-input" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(getWebhookUrl())}" />
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-primary btn-sm" onclick="saveWebhookAndPull()">📥 ดึงข้อมูลล่าสุดจาก Google Sheet</button>
        <button class="btn btn-success btn-sm" onclick="syncToGoogleSheet()">☁️ ส่งข้อมูลขึ้น Google Sheet</button>
      </div>
    </div>

    <div style="border-top:1px solid var(--border);padding-top:14px;">
      <button class="btn btn-outline btn-sm" style="color:var(--fail);" onclick="resetDemoData()">🔄 รีเซ็ตกลับเป็นข้อมูลตัวอย่างเริ่มต้น</button>
    </div>
  `);
}

function exportCSV() {
  const headers = ["Result_ID", "Inspection_ID", "House_ID", "Owner_Name", "Project_Name", "Round_No", "Item_Code", "Category", "Zone_Room", "Check_Item", "Status", "Fail_Visit_Count", "Severity", "Defect_Detail", "Fix_Status", "Photo_Count"];
  const rows = state.results.map((r) => {
    const h = state.houses.find((x) => x.id === r.houseId);
    return [r.id, r.inspectionId, r.houseId, h?.ownerName || "", h?.projectName || "", r.roundNo, r.itemCode, r.category, r.zone, r.checkItem, r.status, getFailVisitCount(r), r.severity, r.detail, r.fixStatus, (r.photos || []).length]
      .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",");
  });
  const blob = new Blob(["\uFEFF" + [headers.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `home-inspection-export-${todayStr()}.csv`;
  a.click();
  showToast("ดาวน์โหลดไฟล์ CSV เรียบร้อยแล้ว");
}

function exportJSON() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `home-inspection-backup-${todayStr()}.json`;
  a.click();
  showToast("สำรองไฟล์ JSON เรียบร้อยแล้ว");
}

function importJSON(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed.houses || !parsed.inspections || !parsed.results) throw new Error("Invalid format");
      state = parsed;
      await saveState();
      closeModal();
      navigate("dashboard");
      showToast("นำเข้าข้อมูลเรียบร้อยแล้ว");
    } catch (e) { alert("ไฟล์ JSON ไม่ถูกต้อง"); }
  };
  reader.readAsText(file);
}

async function saveWebhookAndPull() {
  const url = document.getElementById("webhook-url-input").value.trim();
  state.settings = state.settings || {};
  state.settings.webhookUrl = url;
  await saveState(false);
  closeModal();
  await pullFromGoogleSheet(false);
}

async function syncToGoogleSheet() {
  const url = document.getElementById("webhook-url-input").value.trim();
  state.settings = state.settings || {};
  state.settings.webhookUrl = url;
  await saveState(false);
  if (!url) return alert("กรุณากรอก Google Apps Script Web App URL ก่อนครับ");
  closeModal();
  await pushToGoogleSheet(false);
}

async function resetDemoData() {
  if (!confirm("ต้องการรีเซ็ตข้อมูลทั้งหมดกลับเป็นข้อมูลตัวอย่างใช่หรือไม่?")) return;
  state = structuredClone(SEED_DATA);
  await saveState();
  closeModal();
  navigate("dashboard");
  showToast("รีเซ็ตข้อมูลเรียบร้อยแล้ว");
}

/* ---------- Lightbox ---------- */
function openLightbox(src, caption) {
  document.getElementById("lightbox-img").src = src;
  document.getElementById("lightbox-caption").textContent = caption || "";
  document.getElementById("lightbox").classList.remove("hidden");
}

/* ---------- Boot ---------- */
window.addEventListener("DOMContentLoaded", async () => {
  state = await loadState();
  updateDefectBadge();

  document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.dataset.view));
  });
  document.getElementById("btn-quick-add-house").addEventListener("click", () => openHouseModal());
  document.getElementById("btn-sync-now").addEventListener("click", () => pullFromGoogleSheet(false));
  document.getElementById("btn-open-sync").addEventListener("click", openSyncModal);
  document.getElementById("btn-open-sync-mobile").addEventListener("click", openSyncModal);
  document.getElementById("btn-back-top").addEventListener("click", () => {
    if (currentView === "inspection-sheet") navigate("house-detail", { houseId: activeHouseId });
    else navigate("houses");
  });
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", (e) => { if (e.target.id === "modal-backdrop") closeModal(); });
  document.getElementById("lightbox-close").addEventListener("click", () => document.getElementById("lightbox").classList.add("hidden"));
  document.getElementById("lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") e.target.classList.add("hidden"); });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  render();
  // Auto-pull latest data from Google Sheet on load & when tab becomes active
  pullFromGoogleSheet(true);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !isSyncing && !syncTimer) {
      pullFromGoogleSheet(true);
    }
  });
});
