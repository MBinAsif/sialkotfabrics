const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const m=require(process.env.STOCKWELL_MODEL);
const {createReportData,reportNames}=require(path.join(process.env.STOCKWELL_TEST_DIR,'reports.js'));
const opts=(report,patch={})=>({report,query:'',from:'',to:'2026-12-04',status:'All',paymentMethod:'All',reportContact:'',owner:true,...patch});
const expense=(id,date,amount,method='Cash')=>({id,number:`EXP-${id}`,date,amount,method,category:'General',head:'Expenses',notes:''});
const product={id:'p',name:'Fabric',sku:'1',barcode:'',category:'Fabric',cost:10,price:20,low:1,unit:'yard'};
const contact=(id,extra={})=>({id,name:id,phone:'',email:'',address:'',...extra});
const bill=(id,date,patch={})=>({id,date,number:`INV-${id}`,status:'posted',contactId:'buyer',lines:[{productId:'p',qty:1,price:100,cost:10}],discount:0,tax:0,paid:0,method:'Cash',head:'Sales',...patch});

test('every selectable report has a valid empty/populated result without mutating saved data',()=>{
 for(const populated of [false,true]){
  const s=m.emptyStore();s.inventoryExpenseOnlyMode=true;
  if(populated){s.products=[product];s.customers=[contact('buyer')];s.suppliers=[contact('supplier')];s.expenses=[expense('1','2026-11-24',1000),expense('2','2026-12-04',200)];s.invoices=[bill('1','2026-12-01')];}
  const before=JSON.stringify(s);
  for(const name of reportNames)for(const range of [{},{from:'2026-12-01'},{query:'no matching records'}]){
   const report=createReportData(s,opts(name,range));
   assert.ok(report.columns.length>0,name);
   for(const row of report.rows){assert.equal(row.length,report.columns.length,name);for(const value of row)if(typeof value==='number')assert.ok(Number.isFinite(value),name);}
   for(const key of ['productIds','customerIds','supplierIds','contactIds','contactKinds'])if(report[key])assert.equal(report[key].length,report.rows.length,`${name} ${key}`);
  }
  assert.equal(JSON.stringify(s),before);
 }
 assert.throws(()=>createReportData(m.emptyStore(),opts('Typo report')),/supported report/);
});
test('aging includes opening balances, settled account payments and historical cutoffs',()=>{
 const s=m.emptyStore();
 s.customers=[contact('buyer',{openingBalance:1000,openingBalanceDate:'2026-08-01'})];
 s.payments=[{id:'payment',date:'2026-09-01',kind:'Customer',contactId:'buyer',tradeId:'',accountLevel:true,amount:200,method:'Cash',head:'Customer payments',notes:''}];
 s.invoices=[bill('future','2026-12-01')];
 const report=createReportData(s,opts('Account aging report',{to:'2026-10-01'}));
 assert.equal(report.rows[0][7],800);
 assert.equal(report.rows[0][5],800);
 assert.equal(createReportData(s,opts('Account aging report',{to:'2026-07-01'})).rows.length,0);
});
test('yearly summaries obey the selected range and post corrections on their correction date',()=>{
 const s=m.emptyStore();
 s.expenses=[expense('a','2025-01-01',20),expense('b','2026-10-01',100),expense('c','2026-11-01',300)];
 const before=bill('1','2026-10-01');const after={...before,lines:[{...before.lines[0],price:150}]};
 s.invoices=[after];s.corrections=[{id:'fix',tradeId:'1',kind:'Sale',date:'2026-11-02',occurredAt:'2026-11-02T10:00:00Z',before,after}];
 assert.equal(createReportData(s,opts('Yearly summary',{from:'2026-10-01',to:'2026-10-31'})).rows[0][1],100);
 const november=createReportData(s,opts('Yearly summary',{from:'2026-11-01',to:'2026-11-30'}));
 assert.equal(november.rows.length,1);assert.equal(november.rows[0][1],50);assert.equal(november.rows[0][5],300);
});
test('bank reports include unassigned payments and reconcile the closing amount',()=>{
 const s=m.emptyStore();s.expenses=[expense('1','2026-11-01',50,'Bank')];
 const report=createReportData(s,opts('Bank-balance report'));
 assert.equal(report.rows.length,1);assert.equal(report.rows[0][0],'Unassigned bank entries');assert.equal(report.rows[0][7],-50);
 assert.equal(report.rows[0][2]+report.rows[0][3]+report.rows[0][4]-report.rows[0][6],report.rows[0][7]);
});

test('payment report sorts bill-time receipts together with payments and retains newest legacy ties',()=>{
 const s=m.emptyStore();
 s.invoices=[bill('latest','2026-12-04',{paid:100,paymentVoucherNumber:'CRV-3'})];
 s.payments=['older','newer'].map(id=>({id,date:'2026-12-01',kind:'Customer',contactId:'buyer',tradeId:'',amount:1,method:'Cash',head:'Customer payments',notes:id}));
 const rows=createReportData(s,opts('Payment report')).rows;
 assert.equal(rows[0][5],'Collected at INV-latest');
 assert.deepEqual(rows.slice(1).map(row=>row[5]),['newer','older']);
});
test('draft purchase search resolves the supplier for PRO draft numbers',()=>{
 const s=m.emptyStore();s.suppliers=[contact('wholesale')];s.purchases=[bill('draft','2026-12-01',{number:'PRO-00001',status:'draft',contactId:'wholesale'})];
 assert.equal(createReportData(s,opts('Unposted bills',{query:'wholesale'})).rows.length,1);
});
test('damage location filtering excludes other stock locations',()=>{
 const s=m.emptyStore();s.products=[product];s.returns=[{id:'r',number:'RTN-1',kind:'Damaged stock',date:'2026-12-01',productId:'p',locationId:'other',qty:2,cost:10,amount:20,reason:'Damage',tradeId:''}];
 assert.equal(createReportData(s,opts('Damage report',{reportLocation:'main'})).rows.length,0);
 assert.equal(createReportData(s,opts('Damage report',{reportLocation:'other'})).rows[0][7],20);
});
test('forwarded supplier cheque settlements keep their actual clearance date after allocation',()=>{
 const s=m.emptyStore();s.suppliers=[contact('supplier')];
 s.purchases=[bill('purchase','2026-10-01',{number:'PUR-1',contactId:'supplier',head:'Purchases'})];
 s.payments=[{id:'cheque',date:'2026-10-01',clearedDate:'2026-10-10',kind:'Customer',contactId:'',amount:100,method:'Cheque',chequeStatus:'cleared',notes:'',head:'Bank'}];
 s.crossCheques=[{id:'forward',sourcePaymentId:'cheque',date:'2026-10-02',destinationKind:'Supplier',destinationId:'supplier',destinationName:'supplier',amount:100,status:'cleared',allocations:[{tradeId:'purchase',amount:100}]}];
 const early=createReportData(s,opts('Supplier ledger',{to:'2026-10-05',reportContact:'supplier'}));
 assert.equal(early.contactSummary.outstanding,100);
 const late=createReportData(s,opts('Supplier ledger',{to:'2026-10-10',reportContact:'supplier'}));
 assert.equal(late.contactSummary.outstanding,0);
 assert.ok(late.rows.some(row=>row[0]==='2026-10-10'&&row[3]===100));
});

test('balance sheet preserves credit balances on contra-asset accounts',()=>{
 const s=m.emptyStore();
 s.accounts=[
  {id:'cash',code:'A1',name:'Cash',type:'Asset',nature:'Debit',openingBalance:100},
  {id:'depreciation',code:'A2',name:'Accumulated depreciation',type:'Asset',nature:'Credit',openingBalance:50},
  {id:'equity',code:'E1',name:'Capital',type:'Equity',nature:'Credit',openingBalance:50},
 ].map(a=>({...a,parentId:'',openingDate:'2026-01-01',description:''}));
 const report=createReportData(s,opts('Balance sheet'));
 assert.equal(report.rows.find(row=>row[1]==='Accumulated depreciation')[3],-50);
 const sum=type=>report.rows.filter(row=>row[2]===type).reduce((n,row)=>n+row[3],0);
 assert.equal(sum('Asset'),sum('Liability')+sum('Equity'));
});

test('billing reports show combined line and bill discounts',()=>{
 const s=m.emptyStore();s.invoices=[bill('1','2026-12-01',{discount:5,lines:[{productId:'p',qty:1,price:100,cost:10,discount:10}]})];
 const row=createReportData(s,opts('Billing report')).rows[0];
 assert.equal(row[4],15);assert.equal(row[6],85);
});

test('stock aging offsets a prior shortage before aging a later receipt',()=>{
 const s=m.emptyStore();s.products=[product];
 s.movements=[{id:'short',productId:'p',qty:-2,date:'2026-11-01',type:'Stock out',reference:'',reason:''},
  {id:'receipt',productId:'p',qty:5,date:'2026-12-01',type:'Opening stock',reference:'',reason:'',unitCost:10}];
 const report=createReportData(s,opts('Stock aging report'));
 assert.equal(report.rows[0][3],3);assert.equal(report.rows[0][4],'2026-12-01');
});

test('product report excludes deleted test rows but preserves deleted product sales history',()=>{
 const s=m.emptyStore();s.products=[product,{...product,id:'test',deletedAt:1}];
 assert.equal(createReportData(s,opts('Product & inventory report')).rows.length,1);
 s.invoices=[bill('history','2026-11-01',{lines:[{productId:'test',qty:2,price:20,cost:10}]})];
 const report=createReportData(s,opts('Product & inventory report'));
 assert.equal(report.rows.length,2);assert.equal(report.rows.find((row,index)=>report.productIds[index]==='test')[9],2);
});

test('customer business report discloses released return credit so its columns reconcile',()=>{
 const s=m.emptyStore();s.customers=[contact('buyer')];s.invoices=[bill('1','2026-11-01',{paid:100})];
 s.returns=[{id:'return',tradeId:'1',productId:'p',kind:'Sales return',date:'2026-11-02',qty:1,cost:10,amount:100,reason:''}];
 s.payments=[{id:'refund',date:'2026-11-03',contactId:'buyer',kind:'Customer',tradeId:'',accountLevel:true,amount:-100,method:'Cash',head:'Customer payments',notes:'Refund',refundSources:[{tradeId:'1',amount:100}]}];
 const row=createReportData(s,opts('Customer business report')).rows[0];
 assert.equal(row[6],0);assert.equal(row[7],100);assert.equal(row[4]-row[5]+row[7],row[6]);
});

test('report UI groups sold quantities by unit, preserves owner gating and exports the visible rows',()=>{
 const exports={};let download;
 const source=ts.transpileModule(fs.readFileSync('components/stockwell/views/reports-view.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,require(name){
  if(name==='react')return {useState:value=>[value,()=>{}]};
  if(name==='react/jsx-runtime')return require(name);
  if(name==='@/lib/stockwell/downloads')return {csv:(...args)=>{download=args;}};
  if(name.startsWith('@/lib/stockwell/'))return require(path.join(process.env.STOCKWELL_TEST_DIR,`${name.split('/').at(-1)}.js`));
  return new Proxy({},{get:(_,key)=>String(key)});
 }});
 const elements=tree=>Array.isArray(tree)?tree.flatMap(elements):tree&&typeof tree==='object'?[tree,...elements(tree.props?.children)]:[];
 const s=m.emptyStore();s.products=[product,{...product,id:'kg',unit:'kg'}];s.invoices=[bill('1','2026-12-01',{lines:[{productId:'p',qty:2,price:20,cost:10},{productId:'kg',qty:3,price:20,cost:10}]})];
 const data=createReportData(s,opts('Product & inventory report'));
 const props={owner:false,report:'Product & inventory report',s,reportResult:data,from:'',to:'2026-12-04',reportContact:'',reportProduct:'',setReport:()=>{},setReportContact:()=>{},setReportProduct:()=>{}};
 const tree=elements(exports.ReportsView(props));
 const quantity=tree.find(e=>e.props?.label==='Sold quantity by unit');
 assert.match(quantity.props.value,/2 yard/);assert.match(quantity.props.value,/3 kg/);
 assert.ok(!tree.some(e=>e.type==='option'&&e.props.children==='Partner capital report'));
 assert.ok(elements(exports.ReportsView({...props,owner:true})).some(e=>e.type==='option'&&e.props.children==='Partner capital report'));
 tree.find(e=>e.type==='button'&&Array.isArray(e.props.children)&&e.props.children.includes(' Download CSV')).props.onClick();
 assert.equal(download[2].length,data.rows.length);
 assert.ok(download[1].includes('Sold quantity'));
});

test('all ledgers follow international double-entry standard with only required columns',()=>{
 const { buildReportPrintHtml } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'report-print.js'));
 const s=m.emptyStore();
 s.customers=[contact('buyer')];
 s.suppliers=[contact('vendor')];
 s.products=[product];
 s.invoices=[
  bill('i1','2026-10-01',{number:'INV-1',contactId:'buyer',paid:40}),
  bill('i2','2026-11-05',{number:'INV-2',contactId:'buyer',paid:0}),
 ];
 s.purchases=[
  bill('p1','2026-10-01',{number:'PUR-1',contactId:'vendor',head:'Purchases',paid:30}),
  bill('p2','2026-11-05',{number:'PUR-2',contactId:'vendor',head:'Purchases',paid:0}),
 ];
 s.returns=[
  {id:'r1',number:'RTN-1',tradeId:'i2',productId:'p',kind:'Sales return',date:'2026-11-06',qty:1,cost:10,amount:20,reason:'Defective'},
  {id:'r2',number:'RTN-2',tradeId:'p2',productId:'p',kind:'Purchase return',date:'2026-11-06',qty:1,cost:10,amount:25,reason:'Damaged'},
 ];

 const cust=createReportData(s,opts('Customer ledger',{reportContact:'buyer',from:'2026-11-01',to:'2026-11-30'}));
 assert.deepEqual(cust.columns,['Date','Reference','Particulars','Debit','Credit','Balance','Dr/Cr']);
 assert.equal(cust.rows[0][2],'Balance b/f');
 assert.equal(cust.rows[0][5],60);
 assert.equal(cust.rows[0][6],'Dr');
 assert.equal(cust.rows.at(-1)[2],'Totals');
 assert.equal(cust.rows.at(-1)[3],100);
 assert.equal(cust.rows.at(-1)[4],20);
 assert.equal(cust.rows.at(-1)[5],140);
 assert.equal(cust.rows.at(-1)[6],'Dr');

 const supp=createReportData(s,opts('Supplier ledger',{reportContact:'vendor',from:'2026-11-01',to:'2026-11-30'}));
 assert.deepEqual(supp.columns,['Date','Reference','Particulars','Debit','Credit','Balance','Dr/Cr']);
 assert.equal(supp.rows[0][2],'Balance b/f');
 assert.equal(supp.rows[0][5],70);
 assert.equal(supp.rows[0][6],'Cr');
 assert.equal(supp.rows.at(-1)[2],'Totals');
 assert.equal(supp.rows.at(-1)[3],25);
 assert.equal(supp.rows.at(-1)[4],100);
 assert.equal(supp.rows.at(-1)[5],145);
 assert.equal(supp.rows.at(-1)[6],'Cr');
 assert.ok(!supp.rows.some(row=>row[2]==='Product purchased'));

 // Bill with immediate payment splits into distinct Debit and Credit lines; no row posts both sides.
 const custAll=createReportData(s,opts('Customer ledger',{reportContact:'buyer',to:'2026-10-31'}));
 const detailRows=custAll.rows.filter(row=>row[2]!=='Totals'&&row[2]!=='Balance b/f');
 assert.equal(detailRows.length,2);
 for(const row of detailRows){
  const dr=Number(row[3]||0),cr=Number(row[4]||0);
  assert.ok(dr>=0&&cr>=0&&!(dr>0&&cr>0));
 }

 // Print HTML aligns numeric columns right and styles Balance b/f & Totals rows.
 const html=buildReportPrintHtml({report:'Customer ledger',from:'2026-11-01',to:'2026-11-30',filters:['Customer: buyer'],columns:cust.columns,rows:cust.rows,summary:[]});
 assert.match(html,/class="num"/);
 assert.match(html,/class="opening-row"/);
 assert.match(html,/class="totals-row"/);

 // Partner, Bank, Product, and General Ledger UI views follow international standard columns.
 const payments=fs.readFileSync('components/stockwell/views/payments-view.tsx','utf8');
 assert.match(payments,/\["Date", "Particulars", "Debit", "Credit", "Balance", "Dr\/Cr"\]/);
 assert.match(payments,/\["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr\/Cr"\]/);
 const productDetail=fs.readFileSync('components/stockwell/views/product-detail-view.tsx','utf8');
 assert.match(productDetail,/\["Date", "Reference", "Particulars", "In", "Out", "Balance", "Unit Cost", "Value"\]/);
 assert.doesNotMatch(productDetail,/<h3>Stock history<\/h3>/);
 const accountHeads=fs.readFileSync('components/stockwell/views/account-heads-view.tsx','utf8');
 assert.match(accountHeads,/\["Code", "Account", "Type", "Debit", "Credit", "Balance", "Dr\/Cr", "Action"\]/);
 assert.match(accountHeads,/\["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr\/Cr"\]/);
});

test('downloaded ledgers contain only necessary info across Excel, CSV, and print',async()=>{
 const { buildLedgerWorkbook, sanitizeLedgerRows, ledgerFileSlug } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'ledger-export.js'));
 const { buildReportPrintHtml } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'report-print.js'));
 const s=m.emptyStore();
 s.customers=[{...contact('buyer'),company:'Buyer Co',phone:'03001234567',ntn:'1234567-8'}];
 s.suppliers=[{...contact('vendor'),company:'Vendor Mills',phone:'03009876543',ntn:'7654321-0'}];
 s.products=[product];
 s.invoices=[bill('i1','2026-10-01',{number:'INV-1',contactId:'buyer',paid:40})];
 s.purchases=[bill('p1','2026-10-01',{number:'PUR-1',contactId:'vendor',head:'Purchases',paid:30})];

 // Customer & Supplier Excel workbooks contain only title row, header row, and clean numeric ledger rows.
 for(const kind of ['Customer','Supplier']){
  const report=createReportData(s,opts(`${kind} ledger`,{reportContact:kind==='Customer'?'buyer':'vendor'}));
  const book=await buildLedgerWorkbook({
   title:`${kind} Ledger — ${kind==='Customer'?'buyer':'vendor'} (PKR)`,
   sheetName:`${kind} Ledger`,
   columns:report.columns,
   rows:sanitizeLedgerRows(report.columns,report.rows),
  });
  const sheet=book.worksheets[0];
  assert.equal(sheet.getRow(1).getCell(1).value,`${kind} Ledger — ${kind==='Customer'?'buyer':'vendor'} (PKR)`);
  assert.deepEqual(sheet.getRow(2).values.slice(1),['Date','Reference','Particulars','Debit','Credit','Balance','Dr/Cr']);
  assert.equal(sheet.rowCount,2+report.rows.length);
  // No phone numbers, NTNs, company clutter, or product SKU rows anywhere in the downloaded sheet.
  const allText=[];
  sheet.eachRow(row=>row.eachCell(cell=>allText.push(String(cell.value??''))));
  const joined=allText.join(' | ');
  assert.doesNotMatch(joined,/03001234567|03009876543|1234567-8|7654321-0|Product purchased|PKR \d/);
  // Totals row is bold and has pure numeric values with currency format.
  const totalsRow=sheet.getRow(sheet.rowCount);
  assert.equal(totalsRow.getCell(3).value,'Totals');
  assert.equal(totalsRow.font?.bold,true);
  assert.equal(typeof totalsRow.getCell(4).value,'number');
  assert.equal(typeof totalsRow.getCell(5).value,'number');
  assert.equal(typeof totalsRow.getCell(6).value,'number');
  assert.equal(totalsRow.getCell(6).numFmt,'#,##0.00');
 }

 // Ledger print HTML strips UI eyebrow, row-count pill, empty filter line, and duplicate summary cards.
 const supp=createReportData(s,opts('Supplier ledger',{reportContact:'vendor'}));
 const printHtml=buildReportPrintHtml({
  report:'Supplier ledger',from:'',to:'2026-10-31',filters:[],columns:supp.columns,rows:supp.rows,
  summary:[{label:'Total debit',value:'Rs 30'},{label:'Total credit',value:'Rs 100'}],
 });
 assert.doesNotMatch(printHtml,/Retail operations · Report/);
 assert.doesNotMatch(printHtml,/Applied filters:/);
 assert.doesNotMatch(printHtml,/aria-label="Report summary"/);
 assert.match(printHtml,/class="totals-row"/);

 // Clean filename slug helper.
 assert.equal(ledgerFileSlug('Supplier Ledger — Vendor Mills!'),'supplier-ledger-vendor-mills');

 // Every ledger view wires downloadLedgerExcel.
 for(const file of [
  'components/stockwell/views/contacts-view.tsx',
  'components/stockwell/views/reports-view.tsx',
  'components/stockwell/views/payments-view.tsx',
  'components/stockwell/views/product-detail-view.tsx',
  'components/stockwell/views/account-heads-view.tsx',
 ]){
  assert.match(fs.readFileSync(file,'utf8'),/downloadLedgerExcel/);
 }
});

test('customer and supplier ledgers support both Summary and Detailed (itemized) modes without zero-figure rows',async()=>{
 const { applyLedgerRowDetails, buildLedgerWorkbook } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'ledger-export.js'));
 const { buildReportPrintHtml } = require(path.join(process.env.STOCKWELL_TEST_DIR, 'report-print.js'));
 const s=m.emptyStore();
 s.customers=[contact('buyer')];
 s.suppliers=[contact('vendor')];
 s.products=[{...product,name:'BUBBLE POLYESTER 300T',color:'BLACK',gsm:125,unit:'yard'}];
 s.invoices=[bill('i1','2026-10-01',{number:'INV-1',contactId:'buyer',paid:0,lines:[{productId:'p',qty:109,price:180,cost:120,unit:'yard'}]})];
 s.purchases=[bill('p1','2026-10-01',{number:'PUR-1',contactId:'vendor',head:'Purchases',paid:0,lines:[{productId:'p',qty:109,price:120,cost:120,unit:'yard'}]})];

 for(const kind of ['Customer','Supplier']){
  const contactId=kind==='Customer'?'buyer':'vendor';
  const summary=createReportData(s,opts(`${kind} ledger`,{reportContact:contactId,ledgerMode:'summary'}));
  assert.equal(summary.rowDetails,undefined);

  const detailed=createReportData(s,opts(`${kind} ledger`,{reportContact:contactId,ledgerMode:'detailed'}));
  assert.equal(detailed.rows.length,summary.rows.length,'Detailed mode must not add zero-figure rows');
  assert.equal(detailed.rowDetails?.length,detailed.rows.length);
  assert.match(detailed.rowDetails[0][0],/BUBBLE POLYESTER 300T · BLACK · 125 GSM — 109 yard @ (180|120)\.00/);

  // Detailed Excel export embeds item lines inside Particulars with wrapText and preserves numeric columns.
  const exportRows=applyLedgerRowDetails(detailed.columns,detailed.rows,detailed.rowDetails);
  const book=await buildLedgerWorkbook({title:`${kind} Ledger (Detailed · PKR)`,sheetName:`${kind} Ledger`,columns:detailed.columns,rows:exportRows});
  const sheet=book.worksheets[0];
  const invoiceCell=sheet.getRow(3).getCell(3);
  assert.match(String(invoiceCell.value),/BUBBLE POLYESTER 300T · BLACK · 125 GSM — 109 yard @/);
  assert.equal(invoiceCell.alignment?.wrapText,true);
  assert.equal(sheet.rowCount,2+detailed.rows.length);

  // Detailed print HTML renders compact item list inside Particulars.
  const html=buildReportPrintHtml({
   report:`${kind} ledger (Detailed)`,from:'',to:'2026-10-31',filters:[`${kind}: ${contactId}`],
   columns:detailed.columns,rows:detailed.rows,rowDetails:detailed.rowDetails,summary:[],
  });
  assert.match(html,/class="item-details"/);
  assert.match(html,/BUBBLE POLYESTER 300T/);
 }

 // Both ReportsView and ContactsView expose Summary / Detailed toggle.
 assert.match(fs.readFileSync('components/stockwell/views/reports-view.tsx','utf8'),/Detailed ledger \(with items\)/);
 assert.match(fs.readFileSync('components/stockwell/views/contacts-view.tsx','utf8'),/Show detailed \(with items\)/);
});
