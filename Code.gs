/**
 * Home Inspection Pro — 2-Way Sync API (Google Sheets + Google Drive Photos/Signatures)
 * Supports GET (pull latest data) and POST (push & merge data + upload base64 images to Drive)
 */

const FOLDER_NAME = "HomeInspectionPro_Media";

function getOrCreateMediaFolder() {
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) return folders.next();
  const folder = DriveApp.createFolder(FOLDER_NAME);
  folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return folder;
}

function saveBase64ToDrive(dataUrl, filename) {
  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
    return dataUrl || "";
  }
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return "";
  const mimeType = match[1];
  const ext = mimeType.includes("png") ? "png" : "jpg";
  const bytes = Utilities.base64Decode(match[2]);
  const blob = Utilities.newBlob(bytes, mimeType, `${filename}.${ext}`);
  const folder = getOrCreateMediaFolder();
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return `https://lh3.googleusercontent.com/d/${file.getId()}`;
}

function readSheetRows(ss, sheetName) {
  const sh = ss.getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
  return data.filter((r) => r[0] && String(r[0]).trim() !== "");
}

function buildStateFromSheet(ss) {
  const houseRows = readSheetRows(ss, "Houses");
  const houses = houseRows.map((r) => ({
    id: r[0],
    ownerName: r[1] || "",
    ownerPhone: r[2] || "",
    ownerEmail: r[3] || "",
    projectName: r[4] || "",
    houseNo: r[5] || "",
    houseType: r[6] || "บ้านเดี่ยว 2 ชั้น",
    usableArea: r[7] || "",
    landArea: r[8] || "",
    address: r[9] || "",
    photo: r[10] || "",
    overallStatus: r[11] || "รอตรวจ",
    createdDate: r[12] || "",
    notes: r[13] || ""
  }));

  const insRows = readSheetRows(ss, "Inspections");
  const inspections = insRows.map((r) => ({
    id: r[0],
    houseId: r[1] || "",
    roundNo: Number(r[2]) || 1,
    inspectionDate: r[3] || "",
    inspectorName: r[4] || "",
    roundStatus: r[5] || "กำลังตรวจ",
    summaryNotes: r[10] || "",
    inspectorSignature: r[11] || "",
    ownerSignature: r[12] || "",
    signedDate: r[13] || ""
  }));

  const photoRows = readSheetRows(ss, "Inspection_Photos");
  const photoMap = {};
  photoRows.forEach((r) => {
    const resId = r[1];
    if (!resId) return;
    if (!photoMap[resId]) photoMap[resId] = [];
    photoMap[resId].push({
      id: r[0],
      type: r[4] || "จุดบกพร่อง (ก่อนแก้)",
      caption: r[5] || "",
      takenAt: r[6] || "",
      dataUrl: r[3] || ""
    });
  });

  const resRows = readSheetRows(ss, "Inspection_Results");
  const results = resRows.map((r) => ({
    id: r[0],
    inspectionId: r[1] || "",
    houseId: r[2] || "",
    roundNo: Number(r[3]) || 1,
    itemCode: r[4] || "",
    category: r[5] || "งานสถาปัตยกรรม",
    zone: r[6] || "",
    checkItem: r[7] || "",
    status: r[8] || "รอตรวจ",
    severity: r[10] || "ปกติ",
    detail: r[11] || "",
    fixStatus: r[12] || "รอโครงการแก้",
    photos: photoMap[r[0]] || []
  }));

  return { houses, inspections, results };
}

function doGet() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const state = buildStateFromSheet(ss);
    return ContentService.createTextOutput(JSON.stringify({ ok: true, state }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const payload = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // 1. Houses
    if (Array.isArray(payload.houses)) {
      const sh = ss.getSheetByName("Houses");
      const rows = payload.houses.map((h) => {
        const photoUrl = saveBase64ToDrive(h.photo, `house_${h.id}`);
        h.photo = photoUrl;
        return [
          h.id, h.ownerName || "", h.ownerPhone || "", h.ownerEmail || "",
          h.projectName || "", h.houseNo || "", h.houseType || "",
          h.usableArea || "", h.landArea || "", h.address || "",
          photoUrl, h.overallStatus || "รอตรวจ", h.createdDate || "", h.notes || ""
        ];
      });
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 14).clearContent();
      if (rows.length) sh.getRange(2, 1, rows.length, 14).setValues(rows);
    }

    // 2. Inspections (preserve formulas in columns G-J!)
    if (Array.isArray(payload.inspections)) {
      const sh = ss.getSheetByName("Inspections");
      const rows = payload.inspections.map((ins, idx) => {
        const rowNum = idx + 2;
        const insSigUrl = saveBase64ToDrive(ins.inspectorSignature, `sig_ins_${ins.id}`);
        const ownSigUrl = saveBase64ToDrive(ins.ownerSignature, `sig_own_${ins.id}`);
        ins.inspectorSignature = insSigUrl;
        ins.ownerSignature = ownSigUrl;
        return [
          ins.id, ins.houseId || "", Number(ins.roundNo) || 1,
          ins.inspectionDate || "", ins.inspectorName || "", ins.roundStatus || "กำลังตรวจ",
          `=COUNTIF(Inspection_Results!B:B, A${rowNum})`,
          `=COUNTIFS(Inspection_Results!B:B, A${rowNum}, Inspection_Results!I:I, "ผ่าน")`,
          `=COUNTIFS(Inspection_Results!B:B, A${rowNum}, Inspection_Results!I:I, "ไม่ผ่าน")`,
          `=IFERROR(H${rowNum}/G${rowNum}, 0)`,
          ins.summaryNotes || "", insSigUrl, ownSigUrl, ins.signedDate || ""
        ];
      });
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 14).clearContent();
      if (rows.length) sh.getRange(2, 1, rows.length, 14).setValues(rows);
    }

    // 3. Inspection_Results + Inspection_Photos (preserve Fail_Visit_Count formula in col J!)
    if (Array.isArray(payload.results)) {
      const shRes = ss.getSheetByName("Inspection_Results");
      const shPho = ss.getSheetByName("Inspection_Photos");
      const photoRows = [];

      const resRows = payload.results.map((r, idx) => {
        const rowNum = idx + 2;
        const photos = Array.isArray(r.photos) ? r.photos : [];
        photos.forEach((p, pIdx) => {
          const url = saveBase64ToDrive(p.dataUrl, `photo_${r.id}_${pIdx + 1}`);
          p.dataUrl = url;
          photoRows.push([
            p.id || `PHO-${r.id}-${pIdx + 1}`,
            r.id,
            r.houseId || "",
            url,
            p.type || "จุดบกพร่อง (ก่อนแก้)",
            p.caption || "",
            p.takenAt || ""
          ]);
        });
        return [
          r.id, r.inspectionId || "", r.houseId || "", Number(r.roundNo) || 1,
          r.itemCode || "", r.category || "", r.zone || "", r.checkItem || "",
          r.status || "รอตรวจ",
          `=IF(I${rowNum}="ไม่ผ่าน", COUNTIFS($C$2:$C$1000, C${rowNum}, $E$2:$E$1000, E${rowNum}, $G$2:$G$1000, G${rowNum}, $I$2:$I$1000, "ไม่ผ่าน", $D$2:$D$1000, "<="&D${rowNum}), 0)`,
          r.severity || "ปกติ", r.detail || "", r.fixStatus || "รอโครงการแก้",
          Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm")
        ];
      });

      if (shRes.getLastRow() > 1) shRes.getRange(2, 1, shRes.getLastRow() - 1, 14).clearContent();
      if (resRows.length) shRes.getRange(2, 1, resRows.length, 14).setValues(resRows);

      if (shPho.getLastRow() > 1) shPho.getRange(2, 1, shPho.getLastRow() - 1, 7).clearContent();
      if (photoRows.length) shPho.getRange(2, 1, photoRows.length, 7).setValues(photoRows);
    }

    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      syncedAt: Utilities.formatDate(new Date(), "Asia/Bangkok", "HH:mm:ss"),
      state: { houses: payload.houses, inspections: payload.inspections, results: payload.results }
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
