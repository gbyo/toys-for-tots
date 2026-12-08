/**
 * NSHS Toys for Tots — donation totals by grade.
 *
 * Paste into the donation spreadsheet (Extensions → Apps Script), then
 * Deploy → New deployment → Web app:
 *   Execute as:      Me
 *   Who has access:  Anyone
 *
 * The web app returns ONLY four numbers, for example:
 *   {"senior":41,"freshman":14,"sophomore":4,"junior":0}
 *
 * It reads just the "Grade Level" and "Number of Items Donated" columns.
 * Name columns are never read, and the spreadsheet itself stays private.
 */

var SHEET_NAME = ''; // leave blank to use the first sheet
var GRADE_HEADER = 'grade level';
var COUNT_HEADER = 'number of items donated';
var CACHE_SECONDS = 20;

function doGet() {
  var cache = CacheService.getScriptCache();
  var json = cache.get('totals');
  if (!json) {
    json = JSON.stringify(totals_());
    cache.put('totals', json, CACHE_SECONDS);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function totals_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) throw new Error('The sheet is empty.');

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h).trim().toLowerCase();
  });
  var gradeCol = headers.indexOf(GRADE_HEADER) + 1;
  var countCol = headers.indexOf(COUNT_HEADER) + 1;
  if (!gradeCol || !countCol) {
    // Fail loudly: the page keeps its last good totals instead of showing zeros.
    throw new Error('Could not find the "Grade Level" and "Number of Items Donated" columns.');
  }

  var out = { senior: 0, freshman: 0, sophomore: 0, junior: 0 };
  if (lastRow < 2) return out;
  var grades = sheet.getRange(2, gradeCol, lastRow - 1, 1).getValues();
  var counts = sheet.getRange(2, countCol, lastRow - 1, 1).getValues();

  for (var i = 0; i < grades.length; i++) {
    var grade = gradeKey_(grades[i][0]);
    var n = Number(counts[i][0]);
    if (!grade || !isFinite(n) || n <= 0) continue;
    out[grade] += Math.round(n);
  }
  return out;
}

/** Accepts "Senior", "Seniors", "12", "12th", "12th Grade", etc. */
function gradeKey_(value) {
  var v = String(value).trim().toLowerCase();
  if (/fresh|^9(th)?\b|ninth/.test(v)) return 'freshman';
  if (/soph|^10(th)?\b|tenth/.test(v)) return 'sophomore';
  if (/junior|^11(th)?\b|eleventh/.test(v)) return 'junior';
  if (/senior|^12(th)?\b|twelfth/.test(v)) return 'senior';
  return null;
}

/** Run from the editor to preview what the web app will return. */
function testTotals() {
  Logger.log(JSON.stringify(totals_()));
}
