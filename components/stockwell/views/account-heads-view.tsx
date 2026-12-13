"use client";
import { ReasonDialog } from "../reason-dialog";
import { reverseVoucher, type Actor } from "@/lib/stockwell/operations";
import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { accountPath, chartAccounts, type Account } from "@/lib/stockwell/accounts";
import { JournalForm } from "@/components/stockwell/forms/journal-form";
import { journalTotals, journalAccountBalance, type JournalVoucher } from "@/lib/stockwell/journals";
import { AccountForm } from "@/components/stockwell/forms/account-form";
import type { FinancialRow } from "@/lib/stockwell/model";
import { Badge, Table, Modal, Empty, Stat } from "@/components/stockwell/ui";
import { GlassSelect } from "@/components/stockwell/glass-select";
import { money, periodMatch, round, today, type Store } from "@/lib/stockwell/model";
import { bankBalanceSummary, bankStatement, sharedBankLedger } from "@/lib/stockwell/bank-vouchers";
import { downloadLedgerExcel } from "@/lib/stockwell/ledger-export";
import { FileSpreadsheet } from "lucide-react";
import { useRecoverableState } from "../ui-state-recovery";

const MONTHS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
] as const;

function monthRange(year: string, month: string) {
  const start = `${year}-${month}-01`;
  const end = new Date(Date.UTC(Number(year), Number(month), 0)).toISOString().slice(0, 10);
  return { start, end };
}

function detectedMonth(fromDate: string, toDate: string): { year: string; month: string } | null {
  const match = /^(\d{4})-(\d{2})-01$/.exec(fromDate);
  if (!match) return null;
  const [, year, month] = match;
  return toDate === monthRange(year, month).end ? { year, month } : null;
}

function formatMonthTitle(year: string, month: string) {
  return new Intl.DateTimeFormat("en-PK", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(Number(year), Number(month) - 1, 15)));
}

// Parse record dates in UTC so week boundaries do not shift with device timezone.
function transactionWeek(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
}
function weekLabel(start: string) {
  const first = new Date(`${start}T00:00:00Z`);
  const last = new Date(first);
  last.setUTCDate(last.getUTCDate() + 6);
  const format = new Intl.DateTimeFormat("en-PK", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${format.format(first)} – ${format.format(last)}`;
}
type Props = {
  actor: Actor;
  s: Store;
  displayStore?: Store;
  commit: (next: Store, message: string) => void;
  matches: (...values: unknown[]) => boolean;
  accounting: FinancialRow[];
  inRange: (date: string) => boolean;
  from?: string;
  to?: string;
  setFrom?: Dispatch<SetStateAction<string>>;
  setTo?: Dispatch<SetStateAction<string>>;
};
export function AccountHeadsView({
  s,
  displayStore = s,
  matches,
  accounting,
  inRange,
  commit,
  actor,
  from = "",
  to = "",
  setFrom,
  setTo,
}: Props) {
  const [reversing, setReversing] = useRecoverableState("accounts.reversing", "");
  const [editing, setEditing] = useRecoverableState<Account | null>("accounts.editing", null);
  const [journalEditor, setJournalEditor] = useRecoverableState<JournalVoucher | "new" | null>("accounts.journal-editor", null);
  const [journalDetails, setJournalDetails] = useRecoverableState<JournalVoucher | null>("accounts.journal-details", null);
  const [selectedWeek, setSelectedWeek] = useRecoverableState("accounts.selected-week", "");
  const [accountPage, setAccountPage] = useRecoverableState("accounts.page", 0);
  const [headFilter, setHeadFilter] = useRecoverableState("accounts.head-filter", "All");
  const [transactionViewMode, setTransactionViewMode] = useRecoverableState<"week" | "period">("accounts.tx-view-mode", "week");
  const [localFrom, setLocalFrom] = useState("");
  const [localTo, setLocalTo] = useState("");
  const activeFrom = setFrom ? from : (localFrom || from);
  const activeTo = setTo ? to : (localTo || to);
  const hasDateFilter = Boolean(activeFrom || activeTo);
  const setRange = (nextFrom: string, nextTo: string) => {
    if (setFrom) setFrom(nextFrom);
    else setLocalFrom(nextFrom);
    if (setTo) setTo(nextTo);
    else setLocalTo(nextTo);
  };
  const dateInRange = (date: string) => inRange(date) && periodMatch(date, activeFrom, activeTo);

  const todayStr = today();
  const currentYear = todayStr.slice(0, 4);
  const currentMonth = todayStr.slice(5, 7);
  const weekDate = new Date(`${todayStr}T12:00:00Z`);
  weekDate.setUTCDate(weekDate.getUTCDate() - ((weekDate.getUTCDay() + 6) % 7));
  const thisWeekFrom = weekDate.toISOString().slice(0, 10);
  const thisMonthFrom = `${currentYear}-${currentMonth}-01`;
  const lastMonthYear = Number(currentMonth) === 1 ? String(Number(currentYear) - 1) : currentYear;
  const lastMonthCode = String(Number(currentMonth) === 1 ? 12 : Number(currentMonth) - 1).padStart(2, "0");
  const lastMonthRange = monthRange(lastMonthYear, lastMonthCode);

  const matchedMonth = detectedMonth(activeFrom, activeTo);
  const selectedMonth = matchedMonth?.month || "";
  const [pickerYear, setPickerYear] = useState(currentYear);
  const activeYear = matchedMonth?.year || pickerYear;
  useEffect(() => {
    if (matchedMonth) setPickerYear(matchedMonth.year);
  }, [matchedMonth?.year, matchedMonth?.month]);

  const throughDate = activeTo || todayStr;
  const activePeriodLabel = !hasDateFilter
    ? "All time"
    : matchedMonth
      ? `${formatMonthTitle(matchedMonth.year, matchedMonth.month)} (${activeFrom} – ${activeTo})`
      : activeFrom && activeTo
        ? (activeFrom === activeTo ? activeFrom : `${activeFrom} – ${activeTo}`)
        : activeFrom
          ? `From ${activeFrom} to today`
          : `Through ${activeTo}`;

  const transactions = accounting
    .filter(r => dateInRange(r.date) && matches(r.head, r.reference, r.type))
    .sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference, undefined, { numeric: true }));
  const accounts = chartAccounts(displayStore);
  const sharedBank = sharedBankLedger(displayStore);
  const isCashAccount = (account: Account) => account.name.trim().toLocaleLowerCase() === "cash" && account.type === "Asset";
  const isBankAccount = (account: Account) => account.id === sharedBank?.id || (displayStore.financialAccounts || []).some(bank => bank.ledgerAccountId === account.id);
  const allHeadNames = Array.from(new Set([
    ...accounts.map(a => a.name),
    ...displayStore.heads,
    ...accounting.map(r => r.head),
  ])).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const activeHeadFilter = headFilter === "All" || allHeadNames.includes(headFilter) ? headFilter : "All";
  const filteredHeadAccount = activeHeadFilter === "All" ? undefined : accounts.find(a => a.name === activeHeadFilter);
  const matchesHeadFilter = (r: FinancialRow) => {
    if (activeHeadFilter === "All") return true;
    if (r.head === activeHeadFilter) return true;
    if (filteredHeadAccount && isCashAccount(filteredHeadAccount) && r.cash !== 0) return true;
    if (filteredHeadAccount && isBankAccount(filteredHeadAccount) && r.bank !== 0) return true;
    return false;
  };
  const filteredTransactions = activeHeadFilter === "All"
    ? transactions
    : transactions.filter(matchesHeadFilter);

  const availableYears = Array.from(new Set([
    currentYear,
    String(Number(currentYear) - 1),
    String(Number(currentYear) - 2),
    activeYear,
    ...accounting.map(r => r.date.slice(0, 4)),
    ...(displayStore.journals || []).map(v => v.date.slice(0, 4)),
    ...accounts.map(a => a.openingDate.slice(0, 4)),
    activeFrom.slice(0, 4),
    activeTo.slice(0, 4),
  ].filter(y => /^\d{4}$/.test(y)))).sort((a, b) => b.localeCompare(a));

  const weeks = [...new Set(filteredTransactions.map(r => transactionWeek(r.date)))].sort().reverse();
  const weekIndex = Math.max(0, weeks.indexOf(selectedWeek));
  const activeWeek = weeks[weekIndex];
  const weeklyTransactions = filteredTransactions.filter(r => transactionWeek(r.date) === activeWeek);
  const showFullPeriodTable = hasDateFilter || transactionViewMode === "period";
  const displayedTransactions = showFullPeriodTable ? filteredTransactions : weeklyTransactions;

  const { balances: bankBalances, unassigned: unassignedBankBalance, total: totalBankBalance } = bankBalanceSummary(displayStore, throughDate);
  const sorted = [...accounts].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const visible = new Set(sorted.filter(a => (activeHeadFilter === "All" || a.name === activeHeadFilter) && matches(a.code, accountPath(accounts, a), a.type, a.description)).map(a => a.id));
  // Retain descendants when a head filter or search matches a parent account, and retain parents for context.
  for (const account of sorted.filter(a => visible.has(a.id))) {
    let parentId = account.parentId;
    const seen = new Set([account.id]);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId); visible.add(parentId);
      parentId = accounts.find(a => a.id === parentId)?.parentId || "";
    }
  }
  const collectDescendants = (parentId: string, seen = new Set<string>([parentId])): Account[] =>
    sorted
      .filter(a => a.parentId === parentId && !seen.has(a.id))
      .flatMap(child => {
        const nextSeen = new Set(seen);
        nextSeen.add(child.id);
        return [child, ...collectDescendants(child.id, nextSeen)];
      });
  if (activeHeadFilter !== "All" && filteredHeadAccount && visible.has(filteredHeadAccount.id)) {
    for (const descendant of collectDescendants(filteredHeadAccount.id)) {
      visible.add(descendant.id);
    }
  }
  const journals = [...(displayStore.journals || [])].filter(v => dateInRange(v.date)
    && (activeHeadFilter === "All" || v.lines.some(l => accounts.find(a => a.id === l.accountId)?.name === activeHeadFilter))
    && matches(
      v.number, v.reference, v.notes, v.status,
      ...v.lines.flatMap(l => [accounts.find(a => a.id === l.accountId)?.name, l.description]),
    )).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  const headSummaries = allHeadNames
    .filter(head => (activeHeadFilter === "All" || head === activeHeadFilter) && matches(head, accounts.find(a => a.name === head)?.code, accounts.find(a => a.name === head)?.type))
    .map(head => {
      const account = accounts.find(a => a.name === head);
      const rows = accounting.filter(r => r.head === head && dateInRange(r.date));
      const netAmount = round(rows.reduce((sum, r) => sum + r.amount, 0));
      const debits = round(rows.reduce((sum, r) => sum + (r.debit || 0), 0));
      const credits = round(rows.reduce((sum, r) => sum + (r.credit || 0), 0));
      const cashMovement = round(rows.reduce((sum, r) => sum + r.cash, 0));
      const bankMovement = round(rows.reduce((sum, r) => sum + r.bank, 0));
      const ledgerBalance = account ? journalAccountBalance(displayStore, account, throughDate) : null;
      return { head, account, count: rows.length, netAmount, debits, credits, cashMovement, bankMovement, ledgerBalance };
    })
    .filter(summary => summary.count > 0);

  const rowDebitCredit = (r: FinancialRow, account?: Account) => {
    if (r.debit !== undefined || r.credit !== undefined) {
      return { debit: round(r.debit || 0), credit: round(r.credit || 0) };
    }
    if (account && isCashAccount(account) && r.cash !== 0) {
      return { debit: r.cash > 0 ? round(r.cash) : 0, credit: r.cash < 0 ? round(-r.cash) : 0 };
    }
    if (account && isBankAccount(account) && r.bank !== 0) {
      return { debit: r.bank > 0 ? round(r.bank) : 0, credit: r.bank < 0 ? round(-r.bank) : 0 };
    }
    const creditNormal = account ? account.nature === "Credit" || ["Liability", "Equity", "Income"].includes(account.type) : false;
    if (creditNormal) {
      return { debit: r.amount < 0 ? round(-r.amount) : 0, credit: r.amount > 0 ? round(r.amount) : 0 };
    }
    return { debit: r.amount > 0 ? round(r.amount) : 0, credit: r.amount < 0 ? round(-r.amount) : 0 };
  };
  const generalLedgerData = (() => {
    const side = (bal: number) => (bal === 0 ? "" : bal > 0 ? "Dr" : "Cr");
    if (activeHeadFilter !== "All") {
      const chronological = [...displayedTransactions].sort(
        (a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference, undefined, { numeric: true }),
      );
      const openingBal = filteredHeadAccount && activeFrom
        ? (() => {
            const prevDay = new Date(`${activeFrom}T12:00:00Z`);
            prevDay.setUTCDate(prevDay.getUTCDate() - 1);
            return round(journalAccountBalance(displayStore, filteredHeadAccount, prevDay.toISOString().slice(0, 10)));
          })()
        : filteredHeadAccount
          ? round((filteredHeadAccount.nature === "Credit" ? -1 : 1) * (filteredHeadAccount.openingBalance || 0))
          : 0;
      let running = openingBal;
      let totalDebit = 0;
      let totalCredit = 0;
      const rows: (string | ReactNode)[][] = [];
      const exportRows: (string | number)[][] = [];
      if (openingBal !== 0) {
        rows.push([
          activeFrom || filteredHeadAccount?.openingDate || "",
          "",
          "Balance b/f",
          "",
          "",
          money(Math.abs(openingBal)),
          side(openingBal),
        ]);
        exportRows.push([
          activeFrom || filteredHeadAccount?.openingDate || "",
          "",
          "Balance b/f",
          "",
          "",
          Math.abs(openingBal),
          side(openingBal),
        ]);
      }
      for (const r of chronological) {
        const { debit, credit } = rowDebitCredit(r, filteredHeadAccount);
        totalDebit = round(totalDebit + debit);
        totalCredit = round(totalCredit + credit);
        running = round(running + debit - credit);
        rows.push([
          r.date,
          r.reference || "",
          r.type,
          debit ? money(debit) : "",
          credit ? money(credit) : "",
          money(Math.abs(running)),
          side(running),
        ]);
        exportRows.push([
          r.date,
          r.reference || "",
          r.type,
          debit || "",
          credit || "",
          Math.abs(running),
          side(running),
        ]);
      }
      if (rows.length) {
        rows.push([
          "",
          "",
          "Totals",
          money(totalDebit),
          money(totalCredit),
          money(Math.abs(running)),
          side(running),
        ]);
        exportRows.push([
          "",
          "",
          "Totals",
          totalDebit,
          totalCredit,
          Math.abs(running),
          side(running),
        ]);
      }
      return { rows, exportRows };
    }
    const rows: (string | ReactNode)[][] = [];
    const exportRows: (string | number)[][] = [];
    for (const r of displayedTransactions) {
      const account = accounts.find(a => a.name === r.head);
      const { debit, credit } = rowDebitCredit(r, account);
      rows.push([
        r.date,
        r.reference || "",
        <Badge key={`head-${r.date}-${r.reference}`}>{r.head}</Badge>,
        r.type,
        debit ? money(debit) : "",
        credit ? money(credit) : "",
      ]);
      exportRows.push([
        r.date,
        r.reference || "",
        r.head,
        r.type,
        debit || "",
        credit || "",
      ]);
    }
    return { rows, exportRows };
  })();
  const generalLedgerRows = generalLedgerData.rows;
  const periodNetAmount = round(filteredTransactions.reduce((sum, r) => sum + r.amount, 0));
  const periodDebits = round(filteredTransactions.reduce((sum, r) => sum + (r.debit || 0), 0));
  const periodCredits = round(filteredTransactions.reduce((sum, r) => sum + (r.credit || 0), 0));
  const periodCash = round(filteredTransactions.reduce((sum, r) => sum + r.cash, 0));
  const periodBank = round(filteredTransactions.reduce((sum, r) => sum + r.bank, 0));

  const roots = sorted.filter(a => !a.parentId || !accounts.some(parent => parent.id === a.parentId));
  const visibleRoots = roots.filter(account => visible.has(account.id));
  const accountPageSize = 25;
  const accountPageCount = Math.ceil(visibleRoots.length / accountPageSize);
  const currentAccountPage = Math.min(accountPage, Math.max(0, accountPageCount - 1));
  useEffect(() => setAccountPage(0), [visible.size, matches, activeHeadFilter]);
  function renderAccount(account: Account, ancestors: string[] = []) {
    if (!visible.has(account.id) || ancestors.includes(account.id)) return null;
    const children = sorted.filter(a => a.parentId === account.id && visible.has(a.id));
    const descendants = collectDescendants(account.id);
    const journalBalance = journalAccountBalance(displayStore, account, throughDate);
    const isCashLedger = isCashAccount(account);
    const isBankLedger = isBankAccount(account);
    const accountTransactions = accounting.filter(r => {
      if (!dateInRange(r.date)) return false;
      if (r.head === account.name) return true;
      if (isCashLedger && r.cash !== 0) return true;
      if (isBankLedger && r.bank !== 0) return true;
      return false;
    });
    const count = accountTransactions.length;
    const transactionTotal = round(accountTransactions.reduce((sum, row) => {
      if (row.head === account.name) return sum + row.amount;
      if (isCashLedger) return sum + row.cash;
      if (isBankLedger) return sum + row.bank;
      return sum + row.amount;
    }, 0));
    const accountDebits = round(accountTransactions.reduce((sum, row) => sum + (row.debit || 0), 0));
    const accountCredits = round(accountTransactions.reduce((sum, row) => sum + (row.credit || 0), 0));
    const descendantNames = new Set(descendants.map(item => item.name));
    const groupBalance = descendants.length
      ? round(journalBalance + descendants.reduce((sum, child) => sum + journalAccountBalance(displayStore, child, throughDate), 0))
      : null;
    const groupTransactions = descendants.length
      ? accounting.filter(r => (r.head === account.name || descendantNames.has(r.head)) && dateInRange(r.date))
      : [];
    const groupTransactionTotal = descendants.length
      ? round(groupTransactions.reduce((sum, row) => sum + row.amount, 0))
      : 0;
    return <li className="account-branch" key={account.id}>
      <article className="chart-account-card" aria-label={`Account ${account.name}`}>
        <div className="chart-account-top"><span className="chart-account-code">{account.code}</span><Badge>{account.type}</Badge></div>
        <h3>{account.name}</h3>
        {account.parentId && <p className="chart-account-parent">Under {accounts.find(a => a.id === account.parentId)?.name}</p>}
        <dl className="chart-account-balance"><div><dt>Opening balance</dt><dd>{money(account.openingBalance)}</dd></div><div><dt>Nature</dt><dd>{account.nature}</dd></div></dl>
        <p className="chart-account-date">{account.openingDate ? `As of ${account.openingDate}` : "No opening date recorded"}</p>
        <p className="chart-account-activity">
          {isCashLedger ? "Net cash movement" : isBankLedger ? "Net bank movement" : "Net transaction amount"}{" "}
          <b>{money(transactionTotal)}</b>
          <small>{activePeriodLabel} · Dr {money(accountDebits)} · Cr {money(accountCredits)}</small>
        </p>
        <p className="chart-account-journal-balance">{activeTo ? `Ledger balance as of ${activeTo}` : isBankLedger ? "Current bank ledger balance" : "Current ledger balance · updates from posted activity automatically"} <b>{`${money(Math.abs(journalBalance))} ${journalBalance < 0 ? "Cr" : "Dr"}`}</b></p>
        {groupBalance !== null && (
          <p className="chart-account-journal-balance">
            {`Group total (incl. ${descendants.length} subaccount${descendants.length === 1 ? "" : "s"})`}
            <b>{`${money(Math.abs(groupBalance))} ${groupBalance < 0 ? "Cr" : "Dr"}`}</b>
            <small>{`${activePeriodLabel} · ${money(groupTransactionTotal)} across ${groupTransactions.length} ${groupTransactions.length === 1 ? "entry" : "entries"}`}</small>
          </p>
        )}
        {account.description && <p className="chart-account-description">{account.description}</p>}
        <div className="chart-account-footer">
          <span>{`${count} ${count === 1 ? "transaction" : "transactions"}`}</span>
          <div className="chart-account-footer-actions">
            <button type="button" className="link" onClick={() => setHeadFilter(activeHeadFilter === account.name ? "All" : account.name)}>
              {activeHeadFilter === account.name ? "Showing all heads" : "Filter transactions"}
            </button>
            {actor.role === "owner" && <button className="link" onClick={() => setEditing(account)}>Edit account</button>}
          </div>
        </div>
      </article>
      {!!children.length && <ul className="chart-account-children">{children.map(child => renderAccount(child, [...ancestors, account.id]))}</ul>}
    </li>;
  }
  return (
    <>
      <section className="card account-period-panel" aria-label="Account head time range and month filter">
        <div className="account-period-top">
          <div className="period-tabs" role="group" aria-label="Quick time ranges">
            {[
              { label: "All time", selected: !hasDateFilter, onClick: () => setRange("", "") },
              { label: "Today", selected: activeFrom === todayStr && activeTo === todayStr, onClick: () => setRange(todayStr, todayStr) },
              { label: "This week", selected: activeFrom === thisWeekFrom && activeTo === todayStr, onClick: () => setRange(thisWeekFrom, todayStr) },
              {
                label: "This month",
                selected: activeFrom === thisMonthFrom && (activeTo === todayStr || activeTo === monthRange(currentYear, currentMonth).end),
                onClick: () => setRange(thisMonthFrom, todayStr),
              },
              {
                label: "Last month",
                selected: activeFrom === lastMonthRange.start && activeTo === lastMonthRange.end,
                onClick: () => setRange(lastMonthRange.start, lastMonthRange.end),
              },
            ].map(tab => (
              <button key={tab.label} type="button" className={tab.selected ? "selected" : ""} onClick={tab.onClick}>
                {tab.label}
              </button>
            ))}
          </div>
          <div className="account-month-controls">
            <GlassSelect
              aria-label="Particular month"
              value={selectedMonth}
              onValueChange={value => {
                if (!value) {
                  setRange("", "");
                  return;
                }
                const nextRange = monthRange(activeYear, value);
                setRange(nextRange.start, nextRange.end);
              }}
            >
              <option value="">All / custom range</option>
              {MONTHS.map(month => <option key={month.value} value={month.value}>{month.label}</option>)}
            </GlassSelect>
            <GlassSelect
              aria-label="Year"
              value={activeYear}
              onValueChange={value => {
                setPickerYear(value);
                if (selectedMonth) {
                  const nextRange = monthRange(value, selectedMonth);
                  setRange(nextRange.start, nextRange.end);
                }
              }}
            >
              {availableYears.map(year => <option key={year} value={year}>{year}</option>)}
            </GlassSelect>
            <GlassSelect
              searchable
              searchPlaceholder="Search account heads…"
              aria-label="Account head"
              value={activeHeadFilter}
              onValueChange={setHeadFilter}
            >
              <option value="All">All account heads</option>
              {allHeadNames.map(name => <option key={name} value={name}>{name}</option>)}
            </GlassSelect>
          </div>
        </div>
        <div className="account-period-status">
          <div className="account-period-summary-badges">
            <Badge tone={hasDateFilter ? "green" : ""}>{activePeriodLabel}</Badge>
            {activeHeadFilter !== "All" && <Badge tone="amber">Head: {activeHeadFilter}</Badge>}
            <span>{headSummaries.length} active {headSummaries.length === 1 ? "head" : "heads"} · {filteredTransactions.length} {filteredTransactions.length === 1 ? "transaction" : "transactions"}</span>
          </div>
          {(hasDateFilter || activeHeadFilter !== "All") && (
            <button type="button" className="link" onClick={() => { setRange("", ""); setHeadFilter("All"); }}>
              Reset period &amp; head
            </button>
          )}
        </div>
      </section>
      <div className="stats-grid account-period-stats" aria-label="Account head period summary">
        <Stat
          label="Transactions in period"
          value={String(filteredTransactions.length)}
          detail={`${activePeriodLabel}${activeHeadFilter !== "All" ? ` · ${activeHeadFilter}` : ""}`}
          accent
        />
        <Stat
          label="Net transaction amount"
          value={money(periodNetAmount)}
          detail={`Dr ${money(periodDebits)} · Cr ${money(periodCredits)}`}
        />
        <Stat
          label="Cash movement"
          value={money(periodCash)}
          detail="Net cash flow in selected period"
        />
        <Stat
          label="Bank movement"
          value={money(periodBank)}
          detail="Net bank / wallet flow in selected period"
        />
      </div>
      <section className="total-bank-balance-panel" aria-labelledby="chart-total-bank-balance-title">
        <div className="total-bank-balance-panel-heading">
          <div>
            <span>ASSETS · BANK AND WALLETS</span>
            <h2 id="chart-total-bank-balance-title">Total Bank Balance</h2>
            <strong>{money(totalBankBalance)}</strong>
            {hasDateFilter && <small className="total-bank-balance-period">{`Closing balance as of ${throughDate}`}</small>}
          </div>
          <Badge>{bankBalances.length} bank/wallet {bankBalances.length === 1 ? "account" : "accounts"}</Badge>
        </div>
        <div className="total-bank-balance-list">
          {bankBalances.map(account => {
            const statement = hasDateFilter ? bankStatement(displayStore, account, activeFrom, activeTo) : null;
            return <div className="total-bank-balance-row" key={account.id}>
              <span>
                <b>{account.name}</b>
                <small>
                  {account.type}{account.active === false ? " · Inactive" : ""}
                  {statement ? ` · +${money(statement.receipts)} in · -${money(statement.payments)} out` : ""}
                </small>
              </span>
              <strong>{money(account.balance)}</strong>
            </div>;
          })}
          {unassignedBankBalance !== 0 && <div className="total-bank-balance-row"><span><b>Unassigned bank entries</b><small>Bank amounts not assigned to a specific bank/wallet</small></span><strong>{money(unassignedBankBalance)}</strong></div>}
          {!bankBalances.length && unassignedBankBalance === 0 && <p>No banks or wallets yet. New accounts will be included here automatically.</p>}
        </div>
      </section>
      <section className="card account-head-summary-card" aria-labelledby="account-head-summary-title">
        <div className="section-head">
          <div>
            <h2 id="account-head-summary-title">Account head summary</h2>
            <p>{activePeriodLabel} · Balances as of {throughDate}. Select a head to filter its transactions.</p>
          </div>
          <Badge>{headSummaries.length} {headSummaries.length === 1 ? "head" : "heads"}</Badge>
        </div>
        <Table
          headers={["Code", "Account", "Type", "Debit", "Credit", "Balance", "Dr/Cr", "Action"]}
          empty="No account head activity in this period"
          rows={headSummaries.map(item => [
            item.account?.code || "—",
            item.head,
            <Badge>{item.account?.type || "Unclassified"}</Badge>,
            item.debits ? money(item.debits) : "",
            item.credits ? money(item.credits) : "",
            item.ledgerBalance === null ? "—" : money(Math.abs(item.ledgerBalance)),
            item.ledgerBalance === null || item.ledgerBalance === 0 ? "" : item.ledgerBalance < 0 ? "Cr" : "Dr",
            <button type="button" className="link" onClick={() => setHeadFilter(activeHeadFilter === item.head ? "All" : item.head)}>
              {activeHeadFilter === item.head ? "Show all heads" : "View ledger"}
            </button>,
          ])}
        />
      </section>
      <section className="chart-accounts-section" aria-labelledby="chart-accounts-title">
        <div className="section-head mt-4"><div><h2 id="chart-accounts-title">Chart of accounts</h2><p>Browse account details and opening balances. Subaccounts are grouped under their parent.</p></div><Badge>{visible.size} of {accounts.length} accounts</Badge></div>
        {visible.size ? <>
          <ul className="chart-accounts-grid">{visibleRoots.slice(currentAccountPage * accountPageSize, (currentAccountPage + 1) * accountPageSize).map(account => renderAccount(account))}</ul>
          {accountPageCount > 1 && <nav className="account-week-pagination" aria-label="Chart of accounts pages">
            <button className="secondary" disabled={currentAccountPage === 0} onClick={() => setAccountPage(currentAccountPage - 1)}>← Previous</button>
            <span aria-live="polite">Showing {currentAccountPage * accountPageSize + 1}–{Math.min((currentAccountPage + 1) * accountPageSize, visibleRoots.length)} of {visibleRoots.length} account groups · Page {currentAccountPage + 1} of {accountPageCount}</span>
            <button className="secondary" disabled={currentAccountPage >= accountPageCount - 1} onClick={() => setAccountPage(currentAccountPage + 1)}>Next →</button>
          </nav>}
        </> : <Empty title="No matching accounts">Try another account name, code, or type.</Empty>}
      </section>
      {editing && <Modal title="Edit account" close={() => setEditing(null)}><AccountForm key={editing.id} s={s} account={editing} commit={async (next, message) => { await commit(next, message); setEditing(null); }} /></Modal>}
      <section className="card" aria-labelledby="journal-register-title">
        <div className="section-head">
          <div><h2 id="journal-register-title">Journal vouchers</h2><p>Drafts can be edited. Posted vouchers record balanced account entries. · {activePeriodLabel}</p></div>
          <div className="journal-register-actions"><Badge>{journals.length} vouchers</Badge><button className="primary" onClick={() => setJournalEditor("new")}>New journal</button></div>
        </div>
        <Table
          headers={["Date", "Voucher", "Reference / notes", "Status", "Debit", "Credit", "Balance check", "Action"]}
          empty="No matching journal vouchers"
          rows={journals.map(v => {
            const totals = journalTotals(v.lines);
            return [
              v.date,
              <div className="journal-register-reference"><span>{v.number}</span><small>{v.lines.length} lines</small></div>,
              <div className="journal-register-reference"><span>{v.reference || "—"}</span>{v.notes && <small>{v.notes}</small>}</div>,
              <Badge tone={v.status === "posted" ? "green" : "amber"}>{v.status === "posted" ? "Posted" : "Draft"}</Badge>,
              money(totals.debit),
              money(totals.credit),
              <Badge tone={totals.difference === 0 ? "green" : "amber"}>{totals.difference === 0 ? "Balanced" : `Difference ${money(totals.difference)}`}</Badge>,
              <button className="link" onClick={() => v.status === "draft" ? setJournalEditor(v) : setJournalDetails(v)} aria-label={`${v.status === "draft" ? "Edit" : "View"} ${v.number}`}>{v.status === "draft" ? "Edit / post" : "View entries"}</button>,
            ];
          })}
        />
      </section>
      {reversing && <ReasonDialog title="Reverse journal" close={() => setReversing("")} confirm={(reason, date) => commit(reverseVoucher(s, "Journal", reversing, date, reason, actor), "Journal reversal posted. Original retained.")} />}
      {journalEditor && <Modal title={journalEditor === "new" ? "New journal voucher" : `Edit ${journalEditor.number}`} close={() => setJournalEditor(null)}><JournalForm s={s} voucher={journalEditor === "new" ? undefined : journalEditor} commit={async (next, message) => { await commit(next, message); setJournalEditor(null); }} /></Modal>}
      {journalDetails && <Modal title={journalDetails.number} close={() => setJournalDetails(null)}>
        <p>{journalDetails.date} · {journalDetails.reference || "No external reference"}</p><p>{journalDetails.notes}</p>
        <Table headers={["Account", "Description", "Debit", "Credit"]} rows={journalDetails.lines.map(l => [accounts.find(a => a.id === l.accountId)?.name || "Account no longer in this workspace", l.description, money(l.debit), money(l.credit)])} />
        {actor.role === "owner" && !s.journals?.some(v => v.reversalOf === journalDetails.id) && <button className="secondary" onClick={() => { setReversing(journalDetails.id); setJournalDetails(null); }}>Reverse journal</button>}
        <p>Debit {money(journalTotals(journalDetails.lines).debit)} · Credit {money(journalTotals(journalDetails.lines).credit)}</p><p>Posted {journalDetails.postedAt ? new Date(journalDetails.postedAt).toLocaleString("en-PK") : ""} · Locked</p>
      </Modal>}
      <section className="card mt-8 account-transactions-card">
        <div className="section-head">
          <div>
            <h2>Transactions by account head</h2>
            <p>
              {showFullPeriodTable
                ? `${activePeriodLabel}${activeHeadFilter !== "All" ? ` · ${activeHeadFilter}` : ""}`
                : `Monday–Sunday · ${activeWeek ? weekLabel(activeWeek) : "No matching transactions"}`}
            </p>
          </div>
          <div className="journal-register-actions">
            {!hasDateFilter && !!filteredTransactions.length && (
              <button
                type="button"
                className="secondary"
                onClick={() => setTransactionViewMode(transactionViewMode === "week" ? "period" : "week")}
              >
                {transactionViewMode === "week" ? "Show all transactions" : "Group by week"}
              </button>
            )}
            <button
              type="button"
              className="secondary-button"
              disabled={!generalLedgerData.exportRows.length}
              onClick={() => void downloadLedgerExcel({
                title: `General Ledger${activeHeadFilter !== "All" ? ` — ${activeHeadFilter}` : ""} (PKR)`,
                sheetName: "General Ledger",
                filename: activeHeadFilter !== "All" ? `general-ledger-${activeHeadFilter}` : "general-ledger",
                columns: activeHeadFilter !== "All"
                  ? ["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]
                  : ["Date", "Reference", "Account", "Particulars", "Debit", "Credit"],
                rows: generalLedgerData.exportRows,
              })}
            >
              <FileSpreadsheet size={16} /> Download Excel
            </button>
            <Badge>{displayedTransactions.length} transactions</Badge>
          </div>
        </div>
        {!showFullPeriodTable && !!weeks.length && <nav className="account-week-pagination" aria-label="Transaction history weeks">
          <button className="secondary" disabled={weekIndex >= weeks.length - 1} onClick={() => setSelectedWeek(weeks[weekIndex + 1])}>← Older week</button>
          <span aria-live="polite">Week {weekIndex + 1} of {weeks.length} with transactions</span>
          <button className="secondary" disabled={weekIndex === 0} onClick={() => setSelectedWeek(weeks[weekIndex - 1])}>Newer week →</button>
        </nav>}
        <Table
          headers={activeHeadFilter !== "All"
            ? ["Date", "Reference", "Particulars", "Debit", "Credit", "Balance", "Dr/Cr"]
            : ["Date", "Reference", "Account", "Particulars", "Debit", "Credit"]}
          empty="No matching transactions"
          rows={generalLedgerRows}
        />
      </section>
    </>
  );
}
