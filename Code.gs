/**
 * Google Apps Script — Sync Home Inspection Pro Web App -> Google Sheet
 * วิธีใช้งาน:
 * 1. เปิด Google Sheet "ระบบฐานข้อมูลตรวจรับบ้าน (Home Inspection DB)"
 * 2. ไปที่ ส่วนขยาย (Extensions) > Apps Script
 * 3. วางโค้ดนี้ แล้วกด Deploy > New deployment > Web app (Who has access: Anyone)
 * 4. คัดลอก Web App URL ไปวางในเมนู "ซิงค์ / สำรองข้อมูล" ของเว็บแอป
 */
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (data.houses && data.houses.length) {
      const sh = ss.getSheetByName("Houses");
      const rows = data.houses.map((h) => [
        h.id, h.ownerName, h.ownerPhone || "", h.ownerEmail || "",
        h.projectName, h.houseNo, h.houseType, h.usableArea || "",
        h.landArea || "", h.address || "", "", h.overallStatus,
        h.createdDate || "", h.notes || ""
      ]);
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 14).clearContent();
      sh.getRange(2, 1, rows.length, 14).setValues(rows);
    }

    if (data.results && data.results.length) {
      const sh = ss.getSheetByName("Inspection_Results");
      const rows = data.results.map((r) => [
        r.id, r.inspectionId, r.houseId, r.roundNo, r.itemCode,
        r.category, r.zone, r.checkItem, r.status, r.failVisitCount || 0,
        r.severity || "", r.detail || "", r.fixStatus || "", new Date().toISOString()
      ]);
      if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 14).clearContent();
      sh.getRange(2, 1, rows.length, 14).setValues(rows);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message })).setMimeType(ContentService.MimeType.JSON);
  }
}
