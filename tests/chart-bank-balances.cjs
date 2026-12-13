const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const m = require(process.env.STOCKWELL_MODEL);
const load = name => require(path.join(process.env.STOCKWELL_TEST_DIR, `${name}.js`));
const b = load('bank-vouchers'), j = load('journals'), a = load('accounts');
const ownerContext = () => ({actor:{id:'owner',role:'owner'},occurredAt:new Date().toISOString()});
function fixture() {
  let s = m.emptyStore();
  for (const account of [{id:'hbl',name:'HBL',type:'Bank'}, {id:'ubl',name:'UBL',type:'Bank'}, {id:'wallet',name:'Business Wallet',type:'Wallet'}]) {
    s = b.saveFinancialAccount(s, {...account, openingBalance: 100, openingDate:'2026-10-01'});
  }
  return s;
}
function voucher(s, patch = {}) {
  return b.saveBankVoucher(s, { id:m.uid(),number:'',date:'2026-10-10',kind:'Receipt',accountId:'hbl',toAccountId:'',counterAccountId:'legacy:Other income',amount:25,reference:'',notes:'',status:'draft',createdAt:1,...patch }, true);
}
function renderChartWithProps(s, props = {}) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync('components/stockwell/views/account-heads-view.tsx','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(source, { exports, require(name) {
    if(name === 'react') return {useState: value => [typeof value === 'function' ? value() : value, ()=>{}],useEffect:()=>{}};
    if(name.endsWith('ui-state-recovery')) return {useRecoverableState: (_name, initial) => [typeof initial === 'function' ? initial() : initial, ()=>{}]};
    if(name === 'react/jsx-runtime') return require(name);
    if(name.startsWith('@/lib/stockwell/')) return load(name.split('/').at(-1));
    return new Proxy({}, {get:(_,key)=>String(key)});
  }});
  const from = props.from || '';
  const to = props.to || '';
  return exports.AccountHeadsView({
    s,
    actor:{id:'owner',role:'owner'},
    commit:()=>{},
    matches:()=>true,
    accounting:m.financialRows(s),
    inRange: date => m.periodMatch(date, from, to),
    ...props,
  });
}
function renderChart(s) {
  return renderChartWithProps(s);
}
function elements(tree) {
  if(Array.isArray(tree)) return tree.flatMap(elements);
  if(!tree || typeof tree !== 'object') return [];
  return [tree,...elements(tree.props?.children)];
}
function text(tree) {
  if(Array.isArray(tree)) return tree.map(text).join(' ');
  if(tree && typeof tree === 'object') return text(tree.props?.children);
  return tree == null ? '' : String(tree);
}

test('chart summary is visible by default when no bank accounts exist',()=>{
  const tree = renderChart(m.emptyStore());
  assert.ok(elements(tree).some(e=>e.props?.id==='chart-total-bank-balance-title' && text(e)==='Total Bank Balance'));
  assert.match(text(tree),/New accounts will be included here automatically/);
  assert.ok(text(tree).includes(m.money(0)));
});
test('new banks and wallets share Bank under Assets without adding GL accounts',()=>{
  const s=fixture(), ledger=b.sharedBankLedger(s);
  assert.equal(ledger.code,'L0005'); assert.equal(ledger.type,'Asset');
  assert.equal(a.chartAccounts(s).length,a.chartAccounts(m.emptyStore()).length);
  assert.ok(s.financialAccounts.every(account=>account.ledgerAccountId===ledger.id));
  assert.equal(b.bankBalanceSummary(s).total,300);
  const tree=renderChart(s);
  for(const name of ['Total Bank Balance','HBL','UBL','Business Wallet']) assert.ok(text(tree).includes(name));
  assert.ok(text(tree).includes(m.money(300)));
});
test('shared-ledger transfers change each sub-ledger and preserve combined balance and GL movement',()=>{
  let s=fixture();
  s=voucher(s,{kind:'Transfer',toAccountId:'wallet',counterAccountId:'',amount:30});
  const summary=b.bankBalanceSummary(s);
  assert.deepEqual(summary.balances.map(a=>a.balance),[70,100,130]);
  assert.equal(summary.total,300);
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),300);
  assert.equal(j.journalTotals(b.bankVoucherLines(s,s.bankVouchers[0])).difference,0);
  s=voucher(s);
  assert.equal(b.bankBalanceSummary(s).total,325);
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),325);
});
test('deactivation retains balances and adding a bank updates the chart without manual linking',()=>{
  let s=fixture();
  s=b.saveFinancialAccount(s,{...s.financialAccounts[0],active:false});
  assert.equal(b.bankBalanceSummary(s).total,300);
  assert.match(text(renderChart(s)),/Inactive/);
  s=b.saveFinancialAccount(s,{id:'fourth',name:'Fourth Bank',type:'Bank',openingBalance:0});
  assert.equal(b.bankBalanceSummary(s).balances.length,4);
  assert.ok(text(renderChart(s)).includes('Fourth Bank'));
  assert.equal(b.bankBalanceSummary(s).total,300);
});
test('generic legacy Bank entries remain unassigned and are counted exactly once',()=>{
  const s=fixture();
  s.expenses.push({id:'legacy',date:'2026-10-10',category:'General',head:'Expenses',amount:10,method:'Bank',notes:''});
  const summary=b.bankBalanceSummary(s);
  assert.equal(summary.unassigned,-10); assert.equal(summary.total,290);
  assert.deepEqual(summary.balances.map(a=>a.balance),[100,100,100]);
  assert.match(text(renderChart(s)),/Unassigned bank entries/);
});
test('opening balances reject invalid input and cannot be silently rewritten',()=>{
  const s=fixture();
  for(const patch of [{openingBalance:-1},{openingBalance:NaN},{openingBalance:0.001},{openingDate:'2026-02-30'},{openingDate:''}]) {
    assert.throws(()=>b.saveFinancialAccount(s,{id:'invalid',name:'Invalid',type:'Bank',openingBalance:1,openingDate:'2026-10-01',...patch}));
  }
  assert.throws(()=>b.saveFinancialAccount(s,{...s.financialAccounts[0],openingBalance:500}),/locked/);
  assert.throws(()=>voucher(s,{date:'2026-09-30'}),/opening/);
  assert.equal(b.bankStatement(s,s.financialAccounts[0],'','2026-09-30').closing,0);
});
test('shared Bank journals require a real active bank and affect only that sub-ledger',()=>{
  const s=fixture();
  const journal={id:'journal',number:'',date:'2026-10-10',reference:'',notes:'',status:'draft',createdAt:1,lines:[{id:'a',accountId:'legacy:Bank',debit:10,credit:0,description:''},{id:'b',accountId:'legacy:Other income',debit:0,credit:10,description:''}]};
  assert.throws(()=>j.saveJournal(s,journal,true),/Select the bank/);
  const posted=j.saveJournal(s,{...journal,lines:journal.lines.map((l,i)=>i===0?{...l,financialAccountId:'wallet'}:l)},true);
  assert.deepEqual(b.bankBalanceSummary(posted).balances.map(a=>a.balance),[100,100,110]);
  assert.equal(b.bankBalanceSummary(posted).total,310);
  const invalid={...journal,lines:journal.lines.map((l,i)=>i===0?{...l,financialAccountId:'missing'}:l)};
  assert.throws(()=>j.saveJournal(s,invalid,true),/reference/);
});

test('unallocated Bank ledger opening is included once instead of disappearing or duplicating',()=>{
  let s=fixture();
  const bank=b.sharedBankLedger(s);
  s=a.saveAccount(s,{...bank,openingBalance:50,openingDate:'2026-10-01'});
  const summary=b.bankBalanceSummary(s);
  assert.equal(summary.total,350); assert.equal(summary.unassigned,50);
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),350);
});
test('imported historical transfers retain both original ledger postings',()=>{
  const s=m.emptyStore();
  s.heads.push('Old HBL','Old Wallet');
  s.accounts=[{id:'old-hbl',name:'Old HBL',code:'1010',type:'Asset',nature:'Debit',openingBalance:100,openingDate:'2026-10-01',parentId:'',description:''},{id:'old-wallet',name:'Old Wallet',code:'1020',type:'Asset',nature:'Debit',openingBalance:50,openingDate:'2026-10-01',parentId:'',description:''}];
  s.financialAccounts=[{id:'hbl',name:'HBL',type:'Bank',ledgerAccountId:'old-hbl'},{id:'wallet',name:'Wallet',type:'Wallet',ledgerAccountId:'old-wallet'}];
  s.bankVouchers=[{id:'historical',number:'BV-00001',date:'2026-10-10',kind:'Transfer',accountId:'hbl',toAccountId:'wallet',counterAccountId:'',amount:30,reference:'',notes:'',status:'posted',createdAt:1,postedAt:'2026-10-10T00:00:00Z'}];
  assert.deepEqual(b.bankVoucherLines(s,s.bankVouchers[0]).map(l=>l.accountId),['old-hbl','old-wallet']);
  assert.equal(j.journalAccountBalance(s,s.accounts[0]),70);
  assert.equal(j.journalAccountBalance(s,s.accounts[1]),80);
  assert.equal(b.bankBalanceSummary(s).total,150);
  assert.doesNotThrow(()=>b.saveFinancialAccount(s,{...s.financialAccounts[0],active:false}));
});

test('future bank openings stay out of the current Chart of Accounts total',()=>{
  const s=b.saveFinancialAccount(m.emptyStore(),{id:'future',name:'Future Bank',type:'Bank',openingBalance:100,openingDate:'2099-01-01'});
  assert.equal(b.bankBalanceSummary(s).total,0);
  assert.ok(text(renderChart(s)).includes(m.money(0)));
});
test('inactive bank selection and journal dates before bank opening are rejected',()=>{
  let s=fixture();
  s=b.saveFinancialAccount(s,{...s.financialAccounts[0],active:false});
  const journal={id:'journal',number:'',date:'2026-10-10',reference:'',notes:'',status:'draft',createdAt:1,lines:[{id:'a',accountId:'legacy:Bank',financialAccountId:'hbl',debit:10,credit:0,description:''},{id:'b',accountId:'legacy:Other income',debit:0,credit:10,description:''}]};
  assert.throws(()=>j.saveJournal(s,journal,true),/Inactive/);
  journal.lines[0].financialAccountId='wallet'; journal.date='2026-09-30';
  assert.throws(()=>j.saveJournal(s,journal,true),/opening/);
});
test('per-bank debit openings do not change sign when the shared GL opening has credit nature',()=>{
  let s=fixture();
  s=a.saveAccount(s,{...b.sharedBankLedger(s),nature:'Credit',openingBalance:50,openingDate:'2026-10-01'});
  assert.deepEqual(b.bankBalanceSummary(s).balances.map(a=>a.balance),[100,100,100]);
  assert.equal(b.bankBalanceSummary(s).total,250);
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),250);
});

function paidBankSale(s, patch = {}) {
  s=m.saveProduct(s,{id:'cloth',name:'Cloth',sku:'BANK-CLOTH',barcode:'',category:'General',cost:10,price:25,low:0},10);
  return m.recordTrade(s,'Sale',{id:'bank-sale',date:'2026-10-10',contactId:'',lines:[{productId:'cloth',qty:1,price:25,cost:10}],discount:0,tax:0,paid:25,method:'HBL',head:'Sales',...patch});
}
test('paid bank sale reconciles the bank statement, GL and Bank rows in financial reports',()=>{
  const s=paidBankSale(fixture());
  assert.equal(b.bankStatement(s,s.financialAccounts[0]).closing,125);
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),325);
  const reports=load('reports');
  for(const report of ['Trial balance','Balance sheet']) {
    const rows=reports.createReportData(s,{report,to:'2026-10-24',from:'',query:'',status:'All',paymentMethod:'All',reportContact:''}).rows;
    assert.equal(rows.find(row=>row[1]==='Bank')[3],325);
  }
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s),'2026-10-09'),300);
});
test('balance sheet displays credit-nature liabilities and equity as positive natural balances',()=>{
  let s=m.emptyStore();
  const accounts=[
    {id:'payable',name:'Supplier payable',code:'2000',type:'Liability',nature:'Credit'},
    {id:'capital',name:'Owner capital',code:'3000',type:'Equity',nature:'Credit'},
  ];
  for(const account of accounts) s=a.saveAccount(s,{...account,parentId:'',openingBalance:0,openingDate:'',description:''});
  s=j.saveJournal(s,{id:'opening-position',number:'',date:'2026-10-10',reference:'',notes:'',status:'draft',createdAt:1,lines:[
    {id:'cash-line',accountId:'legacy:Cash',debit:100,credit:0,description:''},
    {id:'payable-line',accountId:'payable',debit:0,credit:60,description:''},
    {id:'capital-line',accountId:'capital',debit:0,credit:40,description:''},
  ]},true);
  s.payments.push({id:'cash-receipt',date:'2026-10-10',kind:'Customer',amount:25,method:'Cash',contactId:'customer',head:'Customer payments',notes:''});
  const rows=load('reports').createReportData(s,{report:'Balance sheet',to:'2026-10-10',from:'',query:'',status:'All',paymentMethod:'All',reportContact:''}).rows;
  assert.deepEqual(rows.map(row=>[row[1],row[3]]),[['Cash',125],['Supplier payable',60],['Owner capital',40]]);
});
test('balance sheet presents partner drawings as contra-equity and balances after withdrawals',()=>{
 const date='2026-10-10';
 let s=m.emptyStore();
 s.partners=[
  {id:'capital',date,partner:'Partner A',kind:'Contribution',amount:1000,method:'Cash',notes:''},
  {id:'draw',date,partner:'Partner A',kind:'Withdrawal',amount:20,method:'Cash',notes:''},
 ];
 const options={report:'Balance sheet',to:date,from:'',query:'',status:'All',paymentMethod:'All',reportContact:''};
 const rows=load('reports').createReportData(s,options).rows;
 assert.equal(rows.find(row=>row[1]==='Partner capital · Partner A')?.[3],1000);
 assert.equal(rows.find(row=>row[1]==='Partner drawings · Partner A')?.[3],-20);
 const assets=rows.filter(row=>row[2]==='Asset').reduce((sum,row)=>sum+Number(row[3]),0);
 const liabilitiesAndEquity=rows.filter(row=>row[2]==='Liability'||row[2]==='Equity').reduce((sum,row)=>sum+Number(row[3]),0);
 assert.equal(assets,liabilitiesAndEquity);
});
test('bank expenses and supplier payments reach the GL once alongside bank vouchers',()=>{
  let s=fixture();
  s.expenses.push({id:'expense',date:'2026-10-10',category:'General',head:'Expenses',amount:10,method:'HBL',financialAccountId:'hbl',notes:''});
  s.payments.push({id:'supplier-payment',kind:'Supplier',date:'2026-10-10',contactId:'supplier',tradeId:'',amount:20,method:'HBL',financialAccountId:'hbl',head:'Supplier payments',notes:''});
  s=voucher(s,{amount:5});
  assert.equal(b.bankStatement(s,s.financialAccounts[0]).closing,75);
  assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),275);
  assert.equal(b.bankBalanceSummary(s).total,275);
});
test('posting a single-bank journal persists its bank identity before another bank is added',()=>{
  let s=b.saveFinancialAccount(m.emptyStore(),{id:'hbl',name:'HBL',type:'Bank',openingBalance:100,openingDate:'2026-10-01'});
  const journal={id:'single-bank',number:'',date:'2026-10-10',reference:'',notes:'',status:'draft',createdAt:1,lines:[{id:'debit',accountId:'legacy:Bank',debit:25,credit:0,description:''},{id:'credit',accountId:'legacy:Other income',debit:0,credit:25,description:''}]};
  s=j.saveJournal(s,journal,true);
  assert.equal(s.journals[0].lines[0].financialAccountId,'hbl');
  s=b.saveFinancialAccount(s,{id:'wallet',name:'Wallet',type:'Wallet'});
  assert.deepEqual(b.bankBalanceSummary(s).balances.map(a=>a.balance),[125,0]);
  assert.equal(b.bankBalanceSummary(s).unassigned,0);
});
test('legacy untagged posted journals keep their original attribution when a bank is added',()=>{
  let s=m.emptyStore();
  s.financialAccounts=[{id:'hbl',name:'HBL',type:'Bank',ledgerAccountId:'legacy:Bank',openingBalance:100,openingDate:'2026-10-01'}];
  s.journals=[{id:'old-journal',number:'JV-00001',date:'2026-10-10',reference:'',notes:'',status:'posted',createdAt:1,postedAt:'2026-10-10T00:00:00.000Z',lines:[{id:'debit',accountId:'legacy:Bank',debit:25,credit:0,description:''},{id:'credit',accountId:'legacy:Other income',debit:0,credit:25,description:''}]}];
  const immutable=JSON.stringify(s.journals);
  s=b.saveFinancialAccount(s,{id:'wallet',name:'Wallet',type:'Wallet'});
  assert.equal(JSON.stringify(s.journals),immutable);
  assert.deepEqual(b.bankBalanceSummary(s).balances.map(a=>a.balance),[125,0]);
  assert.equal(b.bankBalanceSummary(s).unassigned,0);
  assert.throws(()=>b.saveFinancialAccount(s,{...s.financialAccounts[1],createdAt:'2020-01-01T00:00:00.000Z'}),/immutable/);
  const reversed=load('operations').reverseVoucher(s,'Journal','old-journal','2026-10-11','Reverse historical journal',{id:'owner',role:'owner'});
  load('workspace').verifyChange(s,reversed,'Accounts Heads',ownerContext());
  assert.equal(reversed.journals.at(-1).lines[0].financialAccountId,'hbl');
  assert.deepEqual(b.bankBalanceSummary(reversed).balances.map(a=>a.balance),[100,0]);
});
test('mixed shared and legacy ledger transfers pin both legs and reverse exactly',()=>{
  for(const reverseDirection of [false,true]) {
    let s=b.saveFinancialAccount(m.emptyStore(),{id:'hbl',name:'HBL',type:'Bank',openingBalance:100,openingDate:'2026-10-01'});
    s=a.saveAccount(s,{id:'old-wallet',code:'1001',name:'Old Wallet Ledger',type:'Asset',nature:'Debit',openingBalance:50,openingDate:'2026-10-01',parentId:'',description:''});
    s=b.saveFinancialAccount(s,{id:'wallet',name:'Wallet',type:'Wallet',ledgerAccountId:'old-wallet'});
    const before=s;
    s=voucher(s,{kind:'Transfer',accountId:reverseDirection?'wallet':'hbl',toAccountId:reverseDirection?'hbl':'wallet',counterAccountId:'',amount:30});
    const expected=reverseDirection?[130,20]:[70,80];
    assert.deepEqual(b.bankBalanceSummary(s).balances.map(a=>a.balance),expected);
    assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),expected[0]);
    assert.equal(j.journalAccountBalance(s,a.chartAccounts(s).find(a=>a.id==='old-wallet')),expected[1]);
    assert.deepEqual(b.bankVoucherLines(s,s.bankVouchers[0]).map(l=>l.accountId),reverseDirection?['old-wallet','legacy:Bank']:['legacy:Bank','old-wallet']);
    load('workspace').verifyChange(before,s,'Payments',ownerContext());
    const posted=s;
    s=load('operations').reverseVoucher(s,'Bank',s.bankVouchers[0].id,'2026-10-11','Reverse transfer',{id:'owner',role:'owner'});
    load('workspace').verifyChange(posted,s,'Payments',ownerContext());
    assert.deepEqual(b.bankBalanceSummary(s).balances.map(a=>a.balance),[100,50]);
    assert.equal(j.journalAccountBalance(s,b.sharedBankLedger(s)),100);
    assert.equal(j.journalAccountBalance(s,a.chartAccounts(s).find(a=>a.id==='old-wallet')),50);
  }
});

test('server rejects an untagged new Bank journal even with only one bank account',()=>{
  const s=b.saveFinancialAccount(m.emptyStore(),{id:'hbl',name:'HBL',type:'Bank'});
  const after={...s,journals:[{id:'raw',number:'JV-00001',date:'2026-10-10',reference:'',notes:'',status:'posted',createdAt:1,postedAt:new Date().toISOString(),lines:[{id:'a',accountId:'legacy:Bank',debit:25,credit:0,description:''},{id:'b',accountId:'legacy:Other income',debit:0,credit:25,description:''}]}]};
  assert.throws(()=>load('workspace').verifyChange(s,after,'Accounts Heads',ownerContext()),/Select the bank/);
});
test('journals cannot assign a legacy bank movement to a different GL account',()=>{
  let s=fixture();
  s=a.saveAccount(s,{id:'legacy-gl',code:'1010',name:'Legacy bank',type:'Asset',nature:'Debit',openingBalance:0,openingDate:'',parentId:'',description:''});
  s=b.saveFinancialAccount(s,{id:'legacy-bank',name:'Legacy Bank Account',type:'Bank',ledgerAccountId:'legacy-gl'});
  const journal={id:'wrong-gl',number:'',date:'2026-10-10',reference:'',notes:'',status:'draft',createdAt:1,lines:[{id:'a',accountId:'legacy:Bank',financialAccountId:'legacy-bank',debit:25,credit:0,description:''},{id:'b',accountId:'legacy:Other income',debit:0,credit:25,description:''}]};
  assert.throws(()=>j.saveJournal(s,journal,true),/reference/);
});

test('shared-Bank transfers reverse by bank identity even when both GL account IDs match',()=>{
  const before=fixture();
  const posted=voucher(before,{kind:'Transfer',accountId:'hbl',toAccountId:'wallet',counterAccountId:'',amount:30});
  const reversed=load('operations').reverseVoucher(posted,'Bank',posted.bankVouchers[0].id,'2026-10-11','Cancel transfer',{id:'owner',role:'owner'});
  load('workspace').verifyChange(posted,reversed,'Payments',ownerContext());
  assert.deepEqual(b.bankBalanceSummary(reversed).balances.map(a=>a.balance),[100,100,100]);
  assert.equal(j.journalAccountBalance(reversed,b.sharedBankLedger(reversed)),300);
});
test('a journal reversal cannot substitute another bank under the same shared GL',()=>{
  let s=fixture();
  s=j.saveJournal(s,{id:'bank-journal',number:'',date:'2026-10-10',reference:'',notes:'',status:'draft',createdAt:1,lines:[{id:'a',accountId:'legacy:Bank',financialAccountId:'hbl',debit:25,credit:0,description:''},{id:'b',accountId:'legacy:Other income',debit:0,credit:25,description:''}]},true);
  const reversed=load('operations').reverseVoucher(s,'Journal',s.journals[0].id,'2026-10-11','Cancel journal',{id:'owner',role:'owner'});
  load('workspace').verifyChange(s,reversed,'Accounts Heads',ownerContext());
  const forged=structuredClone(reversed);
  forged.journals.at(-1).lines[0].financialAccountId='wallet';
  assert.throws(()=>load('workspace').verifyChange(s,forged,'Accounts Heads',ownerContext()),/exactly reverse/);
});

test('account heads view filters balances, head summaries, journals, and multi-week transactions by time range and particular month',()=>{
  let s=fixture();
  s.expenses.push(
    {id:'exp-oct-1',number:'EXP-0001',date:'2026-10-03',category:'Rent',head:'Expenses',amount:40,method:'Cash',notes:'October week 1'},
    {id:'exp-oct-2',number:'EXP-0002',date:'2026-10-25',category:'Utilities',head:'Expenses',amount:60,method:'HBL',financialAccountId:'hbl',notes:'October week 4'},
    {id:'exp-nov-1',number:'EXP-0003',date:'2026-11-05',category:'Supplies',head:'Other expenses',amount:90,method:'HBL',financialAccountId:'hbl',notes:'November expense'},
  );
  s=voucher(s,{date:'2026-10-10',amount:25});
  s=voucher(s,{date:'2026-11-12',amount:50});

  const octTree=renderChartWithProps(s,{from:'2026-10-01',to:'2026-10-31'});
  const octElements=elements(octTree);
  const octText=text(octTree);
  assert.ok(octText.includes('October 2026 (2026-10-01 – 2026-10-31)'));
  assert.ok(octText.includes('Closing balance as of 2026-10-31'));
  // Bank total as of 2026-10-31: 300 opening + 25 Oct receipt - 60 Oct HBL expense = 265 (excludes Nov +50 / -90).
  const bankPanel=octElements.find(e=>e.props?.className==='total-bank-balance-panel');
  assert.ok(text(bankPanel).includes(m.money(265)));
  assert.ok(!text(bankPanel).includes(m.money(225)));
  // Account head summary shows October heads (Expenses, Bank, Other income) and excludes November-only head (Other expenses).
  const summaryTable=octElements.find(e=>e.props?.['aria-labelledby']==='account-head-summary-title');
  const summaryRows=elements(summaryTable).find(e=>e.type==='Table')?.props?.rows||[];
  assert.ok(summaryRows.some(row=>row[1]==='Expenses'));
  assert.ok(!summaryRows.some(row=>row[1]==='Other expenses'));
  // Transactions by account head shows all October transactions across multiple weeks without truncating to one week.
  const txSection=octElements.find(e=>e.props?.className==='card mt-8 account-transactions-card');
  const txTable=elements(txSection).find(e=>e.type==='Table');
  const txDates=(txTable?.props?.rows||[]).map(row=>row[0]);
  assert.ok(txDates.includes('2026-10-03'));
  assert.ok(txDates.includes('2026-10-25'));
  assert.ok(!txDates.includes('2026-11-05'));
  assert.equal(txDates.length,4);

  // Selecting a particular month via the Month GlassSelect updates from and to to that full calendar month.
  let nextFrom='', nextTo='';
  const interactiveTree=renderChartWithProps(s,{
    from:'2026-10-01',
    to:'2026-10-31',
    setFrom:v=>{ nextFrom=v; },
    setTo:v=>{ nextTo=v; },
  });
  const monthSelect=elements(interactiveTree).find(e=>e.type==='GlassSelect' && e.props?.['aria-label']==='Particular month');
  assert.equal(monthSelect.props.value,'10');
  monthSelect.props.onValueChange('02');
  assert.equal(nextFrom,'2026-02-01');
  assert.equal(nextTo,'2026-02-28');
  const yearSelect=elements(interactiveTree).find(e=>e.type==='GlassSelect' && e.props?.['aria-label']==='Year');
  yearSelect.props.onValueChange('2024');
  assert.equal(nextFrom,'2024-10-01');
  assert.equal(nextTo,'2024-10-31');

  const allTimeButton=elements(interactiveTree).find(e=>e.type==='button' && text(e)==='All time');
  allTimeButton.props.onClick();
  assert.equal(nextFrom,'');
  assert.equal(nextTo,'');
});

test('chart of accounts reflects expense cash/bank flows, subaccount rollups, and inventory-expense-only workspaces',()=>{
  let s=m.saveProduct(fixture(),{id:'cloth',name:'Cloth',sku:'C-1',barcode:'',category:'Fabric',cost:50,price:80,low:0},10);
  const expParent=a.chartAccounts(s).find(account=>account.name==='Expenses');
  s=a.saveAccount(s,{id:'mkt-exp',code:`${expParent.code}.01`,name:'Marketing Expenses',parentId:expParent.id,type:'Expense',nature:'Debit',openingBalance:0,openingDate:'',description:''});
  s.expenses.push(
    {id:'e1',number:'EXP-00138',date:'2026-11-24',category:'Marketing',head:'Marketing Expenses',amount:7750,method:'Cash',notes:'Opening Treat'},
    {id:'e2',number:'EXP-00130',date:'2026-11-24',category:'Misc',head:'Expenses',amount:13070,method:'Cash',notes:''},
    {id:'e3',number:'EXP-00131',date:'2026-11-20',category:'Bank fee',head:'Expenses',amount:100,method:'HBL',financialAccountId:'hbl',notes:'Bank fee'},
  );
  // Mirror workspace-app.tsx behavior for inventoryExpenseOnlyMode: exclude preserved Opening stock while keeping expenses.
  const accountHeadsStore={...s,movements:s.movements.filter(mv=>mv.type!=='Opening stock')};
  const tree=renderChartWithProps(accountHeadsStore,{from:'2026-11-01',to:'2026-11-30'});
  const allCards=elements(tree).filter(e=>e.type==='article' && e.props?.className==='chart-account-card');

  const cashCard=allCards.find(c=>c.props?.['aria-label']==='Account Cash');
  assert.ok(text(cashCard).includes('Net cash movement'));
  assert.ok(text(cashCard).includes(m.money(-20820)));
  assert.ok(text(cashCard).includes('2 transactions'));

  const bankCard=allCards.find(c=>c.props?.['aria-label']==='Account Bank');
  assert.ok(text(bankCard).includes('Net bank movement'));
  assert.ok(text(bankCard).includes(m.money(-100)));
  assert.ok(text(bankCard).includes('1 transaction'));

  const expensesCard=allCards.find(c=>c.props?.['aria-label']==='Account Expenses');
  assert.ok(text(expensesCard).includes('Group total (incl. 1 subaccount)'));
  assert.ok(text(expensesCard).includes(`${m.money(20920)} Dr`));
  assert.ok(text(expensesCard).includes('3 entries'));

  const marketingCard=allCards.find(c=>c.props?.['aria-label']==='Account Marketing Expenses');
  assert.ok(text(marketingCard).includes(`${m.money(7750)} Dr`));
  assert.ok(text(marketingCard).includes('1 transaction'));

  const inventoryCard=allCards.find(c=>c.props?.['aria-label']==='Account Inventory');
  assert.ok(text(inventoryCard).includes('0 transactions'));

  const workspaceApp=fs.readFileSync('components/stockwell/workspace-app.tsx','utf8');
  assert.match(workspaceApp,/displayStore=\{accountHeadsStore\}[\s\S]*accounting=\{accountHeadsAccounting\}/);
});
