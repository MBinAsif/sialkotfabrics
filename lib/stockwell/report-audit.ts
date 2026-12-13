import { createReportData, reportNames } from "./reports";
import { financialRows, periodMatch, profit, round, roundQty, type Store } from "./model";
import { getReportStore } from "./record-selectors";
import { bankBalanceSummary } from "./bank-vouchers";
import { cashStatement } from "./operations";

/** Structural and financial invariants for every report exposed in the selector. */
export function auditReportTables(store: Store, through: string) {
  store = getReportStore(store);
  const issues: { report: string; detail: string }[] = [];
  const counts: Record<string, number> = {};
  const date=new Date(`${through}T12:00:00Z`);
  const previousStart=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-1,1)).toISOString().slice(0,10);
  const previousEnd=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),0)).toISOString().slice(0,10);
  const ranges = [{ from: "", to: through }, { from: `${through.slice(0,7)}-01`, to: through }, {from:previousStart,to:previousEnd}];
  for (const name of reportNames) for (const range of ranges) {
    const through=range.to;
    try {
      const data = createReportData(store, { report:name,...range,query:"",status:"All",paymentMethod:"All",reportContact:"",owner:true });
      const label = `${name} (${range.from || "all time"} to ${through})`;
      const equal=(detail:string,actual:number,expected:number)=>{
        if(!Number.isFinite(actual)||!Number.isFinite(expected)||Math.abs(actual-expected)>0.009)
          issues.push({report:label,detail:`${detail}: expected ${expected}, got ${actual}`});
      };
      counts[label] = data.rows.length;
      for (const row of data.rows) {
        if (row.length !== data.columns.length) issues.push({report:label,detail:"Row width does not match column headings"});
        if (row.some(value => typeof value === "number" && !Number.isFinite(value))) issues.push({report:label,detail:"Non-finite numeric value"});
      }
      for (const key of ["productIds","customerIds","supplierIds","contactIds","contactKinds"] as const)
        if (data[key] && data[key]!.length !== data.rows.length) issues.push({report:label,detail:`${key} does not match the displayed rows`});
      if (name === "Trial balance") {
        const difference=round(data.rows.reduce((sum,row)=>sum+Number(row[3])-Number(row[4]),0));
        if (difference) issues.push({report:label,detail:`Debit/credit difference: ${difference}`});
      }
      if (name === "Balance sheet") {
        const sum=(type:string)=>data.rows.filter(row=>row[2]===type).reduce((n,row)=>n+Number(row[3]),0);
        const difference=round(sum("Asset")-sum("Liability")-sum("Equity"));
        if(difference) issues.push({report:label,detail:`Assets minus liabilities and equity: ${difference}`});
      }
      if (name === "Expense report" || name === "Yearly summary") {
        const expected=round(store.expenses.filter(e=>periodMatch(e.date,range.from,through)).reduce((sum,e)=>sum+e.amount,0));
        equal("Expense total",round(data.rows.reduce((sum,row)=>sum+Number(row[name === "Expense report"?4:5]),0)),expected);
      }
      if (name === "Product & inventory report") {
        const totals=profit(store,range.from,through);
        equal("Net sales",round(data.rows.reduce((sum,row)=>sum+Number(row[10]),0)),totals.revenue);
        equal("Cost of goods sold",round(data.rows.reduce((sum,row)=>sum+Number(row[11]),0)),totals.cogs);
      }
      if (name === "Bank-balance report") equal("Bank closing total",round(data.rows.reduce((sum,row)=>sum+Number(row[7]),0)),bankBalanceSummary(store,through).total);
      if (name === "Cash-in-hand report") equal("Cash closing",Number(data.rows.find(row=>row[0]==="Closing balance")?.[1]),cashStatement(store,range.from,through).closing);
      if (name === "Stock aging report") for(const [index,row] of data.rows.entries()){
        const id=data.productIds?.[index];
        const expected=roundQty(store.movements.filter(m=>m.productId===id&&m.date<=through).reduce((sum,m)=>sum+m.qty,0));
        equal(`Stock quantity ${id}`,Number(row[3]),expected);
      }
      if (name === "Daily cash sheet") for(const row of data.rows) equal(`Daily cash ${row[0]}`,Number(row[4]),round(Number(row[1])+Number(row[2])-Number(row[3])));
      if (name === "Partner capital report") for(const row of data.rows) equal(`Partner closing ${row[0]}`,Number(row[4]),round(Number(row[1])+Number(row[2])-Number(row[3])));
      if (name === "Customer business report") for(const row of data.rows) equal(`Outstanding ${row[0]}`,Number(row[6]),round(Number(row[4])-Number(row[5])+Number(row[7])));
      if (name === "Accounts Head report") equal("Account-head cash movement",round(data.rows.reduce((sum,row)=>sum+Number(row[5]),0)),round(financialRows(store).filter(r=>periodMatch(r.date,range.from,through)).reduce((sum,r)=>sum+r.cash,0)));
      if (name === "Cash Flow / Fund Movement Report") {
        const get=(label:string,index:number)=>Number(data.rows.find(row=>row[0]===label)?.[index]||0);
        for(let i=1;i<data.columns.length;i++) equal(`Fund closing ${data.columns[i]}`,get("Closing balances",i),round(get("Opening balances",i)+get("Money received",i)-get("Business expenses paid",i)-get("Investor withdrawals",i)-get("Other payments and fund movements",i)));
      }
    } catch {
      issues.push({report:name,detail:"Report generation failed"});
    }
  }
  return { status:issues.length?"issues":"passed",counts,issues };
}
