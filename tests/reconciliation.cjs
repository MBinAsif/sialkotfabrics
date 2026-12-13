const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const m = require(process.env.STOCKWELL_MODEL);
const { reconcileWorkspace } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'reconciliation.js'));
function loadSource(file, dependencies) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source, {exports, require: name => name in dependencies ? dependencies[name] : require(name), process, Buffer, Response, Request, console, Intl, Date});
  return exports;
}

test('reconciliation preserves expense-only data, dates, and the original snapshot', () => {
  const s = m.emptyStore();
  s.inventoryExpenseOnlyMode = true;
  s.expenses = [{id:'expense',number:'EXP-1',date:'2026-11-24',amount:1000,head:'Expenses',category:'Rent',method:'Cash',notes:''}];
  const before = JSON.stringify(s);
  const result = reconcileWorkspace(s, '2026-12-04');
  assert.deepEqual(result.issues, []);
  assert.equal(result.totals.expenseTotal, 1000);
  assert.equal(result.totals.cash, -1000);
  assert.equal(JSON.stringify(s), before);
});
test('reconciliation detects duplicate expenses and an unbalanced posted journal', () => {
  const s = m.emptyStore();
  const expense = {id:'expense',number:'EXP-1',date:'2026-12-04',amount:20,head:'Expenses',category:'Rent',method:'Cash',notes:''};
  s.expenses = [expense, {...expense}];
  s.journals = [{id:'j',number:'JV-1',date:'2026-12-04',status:'posted',createdAt:1,reference:'',notes:'',lines:[{id:'l',accountId:'legacy:Expenses',debit:100,credit:0}]}];
  const result = reconcileWorkspace(s, '2026-12-04');
  assert.equal(result.status, 'issues');
  for (const check of ['duplicate-id','duplicate-number','unbalanced-journal']) assert.ok(result.issues.some(i => i.check === check));
});
test('reconciliation detects orphan movements, negative stock and incomplete transfers', () => {
  const s = m.emptyStore();
  s.products = [{id:'p',name:'Cloth',sku:'1',barcode:'',category:'Fabric',cost:10,price:20,low:1}];
  s.movements = [{id:'m',productId:'p',qty:-2,type:'Stock out',date:'2026-12-04',reference:'',reason:''}, {id:'orphan',productId:'missing',qty:1,type:'Opening stock',date:'2026-12-04',reference:'',reason:''}];
  s.stockTransfers = [{id:'t',date:'2026-12-04',productId:'p',qty:2,fromLocationId:'main',toLocationId:'other',outMovementId:'m',inMovementId:'absent',createdAt:1,reason:''}];
  const result = reconcileWorkspace(s, '2026-12-04');
  for (const check of ['negative-stock','orphan-movement','stock-transfer']) assert.ok(result.issues.some(i => i.check === check));
});

test('cron rejects missing or wrong authentication before running any checks', async () => {
  let calls = 0;
  const old = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-only-cron-secret';
  const {GET} = loadSource('app/api/cron/reconciliation/route.ts', {
    '@/lib/stockwell/reconciliation-runner': {runNightlyReconciliation:async () => { calls++; return {status:'passed'}; }},
  });
  try {
    for (const authorization of ['', 'Bearer wrong']) assert.equal((await GET(new Request('https://example.test/api/cron/reconciliation', {headers:{authorization}}))).status, 401);
    assert.equal(calls, 0);
    assert.equal((await GET(new Request('https://example.test/api/cron/reconciliation', {headers:{authorization:'Bearer test-only-cron-secret'}}))).status, 200);
    assert.equal(calls, 1);
    delete process.env.CRON_SECRET;
    assert.equal((await GET(new Request('https://example.test/api/cron/reconciliation', {headers:{authorization:'Bearer undefined'}}))).status, 401);
  } finally { if (old === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = old; }
});

test('runner skips overlaps, persists results and marks infrastructure errors as failures', async () => {
  for (const scenario of ['overlap','success','failure']) {
    const statements = [];
    let released = false, fetched = false;
    const query = async (sql, args) => {
      statements.push({sql,args});
      if(sql.includes('pg_try_advisory_xact_lock')) return {rows:[{locked:scenario!=='overlap'}]};
      if(sql.includes('SELECT id,revision,store')) {
        if(scenario==='failure') throw Error('database unavailable');
        if(fetched) return {rows:[]}; fetched = true;
        return {rows:[{id:'workspace',revision:42,store:JSON.stringify(m.emptyStore())}]};
      }
      return {rows:[]};
    };
    const pool = {query, connect:async()=>({query,release:()=>{released=true;}})};
    const {runNightlyReconciliation} = loadSource('lib/stockwell/reconciliation-runner.ts', {'./database':{db:()=>pool},'./reconciliation':{reconcileWorkspace}});
    if(scenario==='failure') {
      await assert.rejects(runNightlyReconciliation(),/unavailable/);
      assert.ok(statements.some(s=>s.sql.includes("status='failed',finished_at=NOW(),error=$2")));
    } else {
      const result = await runNightlyReconciliation();
      assert.equal(result.status,scenario==='overlap'?'already-running':'passed');
      assert.equal(result.checked,scenario==='overlap'?0:1);
      assert.equal(statements.filter(s=>s.sql.startsWith('INSERT INTO reconciliation_results')).length,scenario==='overlap'?0:1);
    }
    assert.ok(released);
    assert.ok(statements.some(s=>s.sql==='ROLLBACK'));
    assert.ok(!statements.some(s=>/UPDATE workspaces|DELETE FROM|INSERT INTO workspaces/.test(s.sql)));
  }
});

test('daily server schedule is 23:00 Pakistan time', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json','utf8'));
  assert.deepEqual(config.crons,[{path:'/api/cron/reconciliation',schedule:'0 18 * * *'}]);
});
