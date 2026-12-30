const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const ctx=vm.createContext({});
vm.runInContext(readFileSync(path.join(__dirname,'../Google_Drive_Storage_Audit.gs'),'utf8'),ctx);
for (const [expr,expected] of [
 ['auditType_("application/pdf")','PDF'],
 ['auditType_("image/png")','Images'],
 ['auditType_("application/vnd.google-apps.document")','Google Workspace / Shortcut'],
 ['auditType_("application/zip")','Archives / Disk Images'],
 ['auditSize_(0)','0 B'],['auditSize_(1024)','1.00 KB'],
 ['auditSize_(1048576)','1.00 MB'],
 ['auditShortName_("a".repeat(140)).length',120],
 ['auditShortName_("file.txt")','file.txt']
]) assert.equal(vm.runInContext(expr,ctx),expected);
console.log('9 pure helper assertions passed; no Google services invoked.');
