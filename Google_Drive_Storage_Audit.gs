/**
 * GOOGLE DRIVE STORAGE AUDIT
 * I-run ang startDriveAudit() para simulan ang buong scan.
 * Walang kailangang Advanced Drive API.
 * Hindi nito binabago o binubura ang mga sinusuring file.
 */
const DRIVE_AUDIT = Object.freeze({
  PREFIX: 'GDA_2026_',
  REPORT_FOLDER: 'Drive Storage Audit Reports',
  TOP_LIMIT: 100,
  LARGE_MB: 100,
  MAX_ITEMS_PER_RUN: 700,
  MAX_RUNTIME_MS: 4 * 60 * 1000,
  NEXT_RUN_DELAY_MS: 60 * 1000,
  TOP_CHUNK_SIZE: 10,
  TOP_PARTS: 10,
  LOG_EACH_ITEM: true
});

/** Simulan ang bagong audit. Uulitin nito ang nakabinbing lumang audit. */
function startDriveAudit() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('May ibang audit execution na kasalukuyang tumatakbo.');
  }
  try {
    auditRemoveTriggers_();
    auditClearProperties_();
    const state = {
      stage: 'FILES',
      token: '',
      startedAt: new Date().toISOString(),
      processed: 0,
      files: 0,
      folders: 0,
      trashed: 0,
      errors: 0,
      totalBytes: 0,
      bigCount: 0,
      nativeCount: 0,
      byType: {}
    };
    auditSaveState_(state);
    Logger.log('=== BAGONG GOOGLE DRIVE AUDIT ===');
    Logger.log('Simula: %s', state.startedAt);
    Logger.log('Threshold ng malaking file: %s MB', DRIVE_AUDIT.LARGE_MB);
    Logger.log('Bawat file at folder ay ilalagay sa execution logs.');
  } finally {
    lock.releaseLock();
  }
  continueDriveAudit();
}

/** Itutuloy rin ito ng time-driven trigger kung mahaba ang scan. */
function continueDriveAudit() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    Logger.log('SKIP: May nauna pang tumatakbong audit execution.');
    return;
  }

  try {
    const state = auditLoadState_();
    if (!state) {
      Logger.log('Walang aktibong audit. I-run muna ang startDriveAudit().');
      auditRemoveTriggers_();
      return;
    }

    const started = Date.now();
    let itemsThisRun = 0;
    let top = auditLoadTop_();
    Logger.log('--- BATCH START | stage=%s | processed=%s ---',
      state.stage, state.processed);

    // FILES: lahat ng file na ibinibigay ng DriveApp, kasama ang nested folders.
    if (state.stage === 'FILES') {
      const iterator = state.token
        ? DriveApp.continueFileIterator(state.token)
        : DriveApp.getFiles();

      while (iterator.hasNext() && auditHasTime_(started, itemsThisRun)) {
        const file = iterator.next();
        itemsThisRun++;
        state.processed++;

        try {
          if (file.isTrashed()) {
            state.trashed++;
            Logger.log('[SKIP TRASH] %s', file.getName());
            continue;
          }

          const name = file.getName();
          const mime = file.getMimeType() || 'unknown';
          const bytes = Math.max(0, Number(file.getSize()) || 0);
          const type = auditType_(mime);
          const isNative = mime.indexOf('application/vnd.google-apps.') === 0;

          state.files++;
          state.totalBytes += bytes;
          if (isNative) state.nativeCount++;
          if (bytes >= DRIVE_AUDIT.LARGE_MB * 1024 * 1024) state.bigCount++;
          if (!state.byType[type]) state.byType[type] = { count: 0, bytes: 0 };
          state.byType[type].count++;
          state.byType[type].bytes += bytes;

          if (DRIVE_AUDIT.LOG_EACH_ITEM) {
            Logger.log('[FILE %s] %s | %s | %s',
              state.files, name, auditSize_(bytes), mime);
          }

          // Top 100 lamang ang pinananatili sa memorya/state.
          if (bytes > 0 &&
              (top.length < DRIVE_AUDIT.TOP_LIMIT ||
               bytes > top[top.length - 1].s)) {
            top.push({
              n: auditShortName_(name),
              i: file.getId(),
              s: bytes,
              m: mime
            });
            top.sort((a, b) => b.s - a.s);
            if (top.length > DRIVE_AUDIT.TOP_LIMIT) top.length = DRIVE_AUDIT.TOP_LIMIT;
          }
        } catch (error) {
          state.errors++;
          Logger.log('[FILE ERROR] %s', String(error));
        }
      }

      if (iterator.hasNext()) {
        state.token = iterator.getContinuationToken();
        auditSaveProgress_(state, top);
        Logger.log('FILES PAUSED | processed=%s | valid files=%s | bytes=%s',
          state.processed, state.files, auditSize_(state.totalBytes));
        auditScheduleNext_();
        return;
      }

      Logger.log('FILE SCAN COMPLETE | total files=%s', state.files);
      state.stage = 'FOLDERS';
      state.token = '';
    }

    // FOLDERS: hiwalay na bilang, kasama rin ang nested folders.
    if (state.stage === 'FOLDERS') {
      const iterator = state.token
        ? DriveApp.continueFolderIterator(state.token)
        : DriveApp.getFolders();

      while (iterator.hasNext() && auditHasTime_(started, itemsThisRun)) {
        const folder = iterator.next();
        itemsThisRun++;
        try {
          if (folder.isTrashed()) continue;
          state.folders++;
          if (DRIVE_AUDIT.LOG_EACH_ITEM) {
            Logger.log('[FOLDER %s] %s | %s',
              state.folders, folder.getName(), folder.getUrl());
          }
        } catch (error) {
          state.errors++;
          Logger.log('[FOLDER ERROR] %s', String(error));
        }
      }

      if (iterator.hasNext()) {
        state.token = iterator.getContinuationToken();
        auditSaveProgress_(state, top);
        Logger.log('FOLDERS PAUSED | total folders=%s', state.folders);
        auditScheduleNext_();
        return;
      }

      state.stage = 'FINALIZE';
      state.token = '';
      Logger.log('FOLDER SCAN COMPLETE | total folders=%s', state.folders);
    }

    // Kung malapit nang maubos ang execution time, ipagpapatuloy ang export.
    if (Date.now() - started > DRIVE_AUDIT.MAX_RUNTIME_MS) {
      auditSaveProgress_(state, top);
      auditScheduleNext_();
      return;
    }

    if (state.stage === 'FINALIZE') {
      auditSaveProgress_(state, top);
      const result = auditCreateReport_(state, top);
      Logger.log('=== AUDIT COMPLETED ===');
      Logger.log('Report: %s', result.getName());
      Logger.log('Download/open TXT: %s', result.getUrl());
      Logger.log('Files=%s | Folders=%s | Total=%s | Big files=%s | Errors=%s',
        state.files, state.folders, auditSize_(state.totalBytes),
        state.bigCount, state.errors);
      auditRemoveTriggers_();
      auditClearProperties_();
    }
  } catch (error) {
    Logger.log('[AUDIT FAILED] %s', error && error.stack ? error.stack : String(error));
    Logger.log('Naka-save ang pinakahuling completed batch.');
    Logger.log('I-run ang continueDriveAudit() para subukang ituloy.');
    auditRemoveTriggers_();
    throw error;
  } finally {
    lock.releaseLock();
  }
}

/** I-check ang progreso kahit hindi pa tapos. */
function showDriveAuditStatus() {
  const state = auditLoadState_();
  if (!state) {
    Logger.log('Walang aktibong audit.');
    return;
  }
  Logger.log('Stage: %s | Scanned: %s | Files: %s | Folders: %s',
    state.stage, state.processed, state.files, state.folders);
  Logger.log('Known total: %s | >= %s MB: %s | Errors: %s',
    auditSize_(state.totalBytes), DRIVE_AUDIT.LARGE_MB,
    state.bigCount, state.errors);
}

/** Opsyonal: ihinto at burahin lamang ang audit state at audit triggers. */
function cancelDriveAudit() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('May tumatakbong batch. Subukang muli matapos iyon.');
  }
  try {
    auditRemoveTriggers_();
    auditClearProperties_();
    Logger.log('Audit cancelled. Walang existing Drive files na binago.');
  } finally {
    lock.releaseLock();
  }
}

// =================== PRIVATE HELPERS ===================
function auditHasTime_(started, count) {
  return count < DRIVE_AUDIT.MAX_ITEMS_PER_RUN &&
    (Date.now() - started) < DRIVE_AUDIT.MAX_RUNTIME_MS;
}

function auditLoadState_() {
  const json = PropertiesService.getScriptProperties()
    .getProperty(DRIVE_AUDIT.PREFIX + 'STATE');
  return json ? JSON.parse(json) : null;
}

function auditSaveState_(state) {
  PropertiesService.getScriptProperties()
    .setProperty(DRIVE_AUDIT.PREFIX + 'STATE', JSON.stringify(state));
}

function auditLoadTop_() {
  const props = PropertiesService.getScriptProperties();
  const top = [];
  for (let p = 0; p < DRIVE_AUDIT.TOP_PARTS; p++) {
    const raw = props.getProperty(DRIVE_AUDIT.PREFIX + 'TOP_' + p);
    if (raw) top.push(...JSON.parse(raw));
  }
  return top.sort((a, b) => b.s - a.s);
}

function auditSaveProgress_(state, top) {
  // Hiwalay ang mga property upang manatili sa per-value storage limit.
  const props = PropertiesService.getScriptProperties();
  const data = {};
  data[DRIVE_AUDIT.PREFIX + 'STATE'] = JSON.stringify(state);
  for (let p = 0; p < DRIVE_AUDIT.TOP_PARTS; p++) {
    const part = top.slice(
      p * DRIVE_AUDIT.TOP_CHUNK_SIZE,
      (p + 1) * DRIVE_AUDIT.TOP_CHUNK_SIZE
    );
    data[DRIVE_AUDIT.PREFIX + 'TOP_' + p] = JSON.stringify(part);
  }
  props.setProperties(data, false);
  Logger.log('[SAVE CHECKPOINT] %s files, %s folders, %s top entries',
    state.files, state.folders, top.length);
}

function auditScheduleNext_() {
  auditRemoveTriggers_();
  ScriptApp.newTrigger('continueDriveAudit')
    .timeBased()
    .after(DRIVE_AUDIT.NEXT_RUN_DELAY_MS)
    .create();
  Logger.log('[SCHEDULED] Susunod na batch: humigit-kumulang 1 minuto o higit pa.');
}

function auditRemoveTriggers_() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (trigger.getHandlerFunction() === 'continueDriveAudit') {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });
  if (removed) Logger.log('[TRIGGERS] %s audit continuation trigger(s) removed', removed);
}

function auditClearProperties_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach(key => {
    if (key.indexOf(DRIVE_AUDIT.PREFIX) === 0) props.deleteProperty(key);
  });
}

function auditType_(mime) {
  if (mime.indexOf('application/vnd.google-apps.') === 0) return 'Google Workspace / Shortcut';
  if (mime === 'application/pdf') return 'PDF';
  if (mime.indexOf('image/') === 0) return 'Images';
  if (mime.indexOf('video/') === 0) return 'Videos';
  if (mime.indexOf('audio/') === 0) return 'Audio';
  if (/zip|rar|7z|gzip|tar|compressed|x-iso9660-image/.test(mime)) return 'Archives / Disk Images';
  if (/spreadsheet|excel|csv/.test(mime)) return 'Spreadsheets / CSV';
  if (/word|document|opendocument.text|rtf/.test(mime)) return 'Documents';
  if (/presentation|powerpoint/.test(mime)) return 'Presentations';
  if (/javascript|json|xml|text\//.test(mime)) return 'Text / Source Code';
  if (/octet-stream|executable|x-msdownload|android.package/.test(mime)) return 'Executables / Binary';
  return 'Other';
}

function auditSize_(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return (bytes / Math.pow(1024, power)).toFixed(power === 0 ? 0 : 2) + ' ' + units[power];
}

function auditShortName_(name) {
  const str = String(name || '(Walang pangalan)');
  return str.length > 120 ? str.slice(0, 117) + '...' : str;
}

function auditCreateReport_(state, top) {
  Logger.log('[REPORT] Gumagawa ng TXT summary...');
  const now = new Date();
  const tz = Session.getScriptTimeZone();
  const stamp = Utilities.formatDate(now, tz, 'yyyy-MM-dd_HH-mm-ss');
  const filename = 'Google_Drive_Storage_Audit_' + stamp + '.txt';
  const lines = [
    'GOOGLE DRIVE STORAGE AUDIT REPORT',
    '============================================================',
    'Report date: ' + Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm:ss') + ' (' + tz + ')',
    'Scan started: ' + state.startedAt,
    'Scope: files and folders visible through DriveApp (not Shared Drives)',
    '',
    'OVERALL SUMMARY',
    '------------------------------------------------------------',
    'Files inspected (including trash): ' + state.processed,
    'Active files counted: ' + state.files,
    'Folders counted: ' + state.folders,
    'Trashed files skipped: ' + state.trashed,
    'Metadata read errors: ' + state.errors,
    'Total reported file size: ' + auditSize_(state.totalBytes),
    'Total bytes: ' + state.totalBytes,
    'Google-native files / shortcuts: ' + state.nativeCount,
    'Files >= ' + DRIVE_AUDIT.LARGE_MB + ' MB: ' + state.bigCount,
    '',
    'FILE CATEGORIES (LARGEST TOTAL FIRST)',
    '------------------------------------------------------------'
  ];

  const types = Object.keys(state.byType).map(name => ({
    name: name,
    count: state.byType[name].count,
    bytes: state.byType[name].bytes
  })).sort((a, b) => b.bytes - a.bytes || b.count - a.count);

  types.forEach((item, i) => {
    const percent = state.totalBytes
      ? (item.bytes / state.totalBytes * 100).toFixed(2) + '%'
      : '0.00%';
    lines.push((i + 1) + '. ' + item.name + ' | ' +
      item.count + ' files | ' + auditSize_(item.bytes) + ' | ' + percent);
  });

  lines.push('', 'TOP ' + DRIVE_AUDIT.TOP_LIMIT + ' LARGEST FILES',
    '------------------------------------------------------------');
  if (!top.length) lines.push('(Walang file na may sukat na higit sa 0 bytes.)');
  top.forEach((file, i) => {
    lines.push((i + 1) + '. ' + file.n);
    lines.push('   Size: ' + auditSize_(file.s) + ' (' + file.s + ' bytes)');
    lines.push('   MIME type: ' + file.m);
    lines.push('   Link: https://drive.google.com/open?id=' + encodeURIComponent(file.i));
    if (file.s >= DRIVE_AUDIT.LARGE_MB * 1024 * 1024) {
      lines.push('   HIGH-SIZE FILE: YES');
    }
    lines.push('');
  });

  lines.push('NOTES', '------------------------------------------------------------',
    '- Lahat ng accessible files ay ini-scan, pero Top ' + DRIVE_AUDIT.TOP_LIMIT +
      ' largest files lamang ang isa-isang nasa TXT report.',
    '- Ang bilang ng >= ' + DRIVE_AUDIT.LARGE_MB +
      ' MB ay para sa lahat ng scanned files, hindi lang sa Top list.',
    '- Google Docs/Sheets/Slides ay karaniwang nagbabalik ng 0 B sa DriveApp.',
    '- Approximation lamang ang sum; hindi ito eksaktong Drive quota usage.',
    '- Hindi kabilang ang Trash sa totals; hindi suportado ng DriveApp ang Shared Drives.',
    '- Ang execution logs ay maaaring i-truncate ng Google kapag napakaraming entries.',
    '- Walang existing files na binura, inilipat, o binago ng audit.',
    '============================================================');

  const folders = DriveApp.getFoldersByName(DRIVE_AUDIT.REPORT_FOLDER);
  const outputFolder = folders.hasNext()
    ? folders.next()
    : DriveApp.createFolder(DRIVE_AUDIT.REPORT_FOLDER);
  Logger.log('[REPORT] Target folder: %s', outputFolder.getUrl());
  const report = outputFolder.createFile(filename, lines.join('\n'), MimeType.PLAIN_TEXT);
  Logger.log('[REPORT] TXT file saved successfully: %s', report.getUrl());
  return report;
}
