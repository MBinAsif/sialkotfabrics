# StockHale Accounting, Settlements & Ledger Verification Suite

## Purpose and scope

This is a system-specific verification plan for StockHale's posted purchases and sales, customer/supplier payments, advances and credits, structured accounts, journals, bank vouchers, returns, reporting, daily closing, and offline synchronization. Run against a disposable workspace with the business date set in Asia/Karachi. Use the existing owner and member roles and the normal UI/API validation path.

The attached source suite described a conventional perpetual-inventory general ledger, automatic FIFO settlement, threshold composition dialogs, AP/AR aging buckets, and fixed account codes. StockHale does not document those exact interfaces or fixed codes. Treat this suite's stated StockHale behavior and reports as authoritative; do not require the source document's unimplemented assumptions.

## StockHale accounting model

- Trades are saved as drafts or posted. Drafts do not affect stock, payments, receivables/payables, or profit. Posting applies their effects once.
- Stock is derived from append-only movements. Posted purchases update product cost; posted sales use the cost captured on their lines.
- Payments are tied to a contact and either a bill, selected bill allocations, or an explicitly recorded customer/supplier advance/account balance. Advances and credit balances are not separate hard-coded CoA accounts.
- Existing settled advances can be applied to later bills. Credit applications identify the credit source and selected target bill(s); they do not create cash/bank movement.
- A customer/supplier's net balance can be negative, representing credit/refund owed in the opposite direction. Account aging reports expose the contact balance; do not assume a dedicated advance liability/asset column unless that view explicitly provides it.
- Structured accounts have owner-maintained code, name, type (Asset, Liability, Equity, Income, Expense, Unclassified), debit/credit nature, parent, and opening balance/date. There is no requirement that accounts use the attached suite's numeric codes.
- Posted journals must balance to the cent, use classified detail accounts, and become immutable. Corrections are made using reversals with reasons and dates.
- Posted bills with linked payments, returns, or cheques are corrected through controlled returns/refunds, corrections, or reversals rather than rewriting history.

## Test setup and fixtures

Create a disposable workspace with:

- Owner and member users; grant the member Billing, Purchases, Payments, and Reports access as needed.
- One active product with stock of at least 100 units, cost PKR 5/unit and selling price PKR 10/unit.
- One customer and one supplier.
- Cash and a linked bank/wallet account; set opening balances and dates where the test needs cash/bank statement checks.
- Existing account heads and classified detail accounts for any journal/voucher tests.

Use current business dates unless a test is specifically about historical dates or closed periods. Capture starting stock, contact balances, cash/bank balances, profit, and relevant report rows before each scenario.

## A. Supplier purchases, overpayment, and advance application

### A1. Post an unpaid purchase

1. Save a supplier purchase draft for 100 units at PKR 10 each, unpaid.
2. Confirm the draft has no stock, supplier balance, payment, or profit effect and appears in Unposted bills.
3. Post the bill.

Expected: stock rises by 100; the posted purchase is visible in purchase history and supplier ledger; outstanding supplier payable is PKR 1,000; no payment/cash flow is created. The bill receives its official purchase number when posted.

### A2. Pay more than the bill

1. On the purchase form, enter PKR 2,000 as paid for the PKR 1,000 purchase and post it, using Cash or a selected bank/wallet.
2. Confirm the form applies PKR 1,000 to the purchase and records the PKR 1,000 surplus as a separate supplier advance.
3. Inspect supplier ledger, contact balance, payment history, and cash/bank statement.

Expected: the trade form splits the payment into PKR 1,000 applied to the bill and PKR 1,000 recorded as an advance. Cash/bank decreases by PKR 2,000 exactly once; bill balance is zero; supplier net balance is PKR 1,000 credit (negative contact balance under the model); available supplier advance is PKR 1,000. Attempting to attach the full PKR 2,000 as a payment to an already-posted PKR 1,000 bill must be rejected.

### A3. Apply supplier advance to a later purchase

1. On the purchase form, post a new PKR 1,500 purchase for the same supplier with no new cash payment.
2. Use the available PKR 1,000 prepayment on the bill.

Expected: advance availability becomes zero; new bill payable is PKR 500; no second cash/bank movement occurs from the credit application. The ledger identifies the source credit and target bill.

### A4. Partial settlement when a payable exists

1. With a posted supplier bill owing PKR 1,000 and no advance, record a PKR 500 payment.

Expected: payable becomes PKR 500 and no advance is created. Attempting to create a new advance while net account credit already exists must be rejected with a clear validation message.

### A5. Existing advance plus new cash payment

1. Create a settled supplier advance of PKR 1,000.
2. Post a PKR 1,000 purchase and record a further PKR 1,500 settled payment. The workflow applies PKR 1,000 of existing advance to the bill and records the new cash surplus as additional advance; verify this in the purchase form before posting.

Expected: the bill is paid, remaining supplier advance is PKR 1,500, and cash/bank decreases by the actual PKR 1,500 new payment only. Verify the prior advance is consumed once.

## B. Customer sales, overpayment, and advance application

### B1. Post a sale and overpay

1. On the billing form, enter a PKR 1,000 sale with line cost totaling PKR 600 and enter PKR 2,000 as received.
2. Post the bill; the form should apply PKR 1,000 to the invoice and record the PKR 1,000 surplus as a separate customer advance.

Expected: invoice balance is zero; customer has PKR 1,000 available advance/credit; cash/bank increases by PKR 2,000 once; stock falls by the sold quantity. Attempting to attach the PKR 2,000 receipt directly to an already-posted PKR 1,000 invoice must be rejected. Profit uses revenue excluding sales tax and after discounts/returns, less captured line COGS and other applicable expenses/income.

### B2. Apply advance with a partial receipt

1. On the billing form, enter and post a second invoice for PKR 1,500 for the same customer, with PKR 500 received and the available PKR 1,000 advance applied.

Expected: second invoice balance and available advance are zero; cash/bank increases only by the new PKR 500; credit application itself creates no cash/bank movement.

### B3. Multiple bills and explicit allocation

1. Create two posted bills for one contact.
2. Allocate one payment or credit application across the two selected bills.

Expected: allocations sum exactly to payment/credit amount, each target belongs to that contact and has sufficient remaining balance, no bill is allocated twice in one request, and no allocation exceeds the remaining amount after pending cheques/forwarded supplier cheques. Do not assume FIFO auto-allocation; StockHale uses explicit allocations where required.

## C. Credits, returns, refunds, and source integrity

1. Create a customer or supplier credit using a valid return, overpayment, or account-level payment.
2. Apply the credit to one or more unpaid bills using explicit credit sources.
3. Re-submit an application that reuses a source, exceeds the available source, targets another contact, or exceeds bill balances.

Expected: valid application reduces source credit and target balances by the same amount and makes no cash movement. Invalid/replayed applications are rejected; source credit is never consumed twice.

For a return against an already paid bill, verify the return creates the correct customer/supplier credit and stock movement, retains the original bill/payment history, and does not create an unrequested cash refund. To refund money, record the supported account-level refund/payment with the correct sign and verify cash/bank and contact balance effects.

## D. Payment composition and limits

StockHale's documented behavior has no configurable overpayment threshold or required payment-composition modal. Verify instead:

- A payment tied to bills cannot exceed their remaining eligible balance, accounting for pending cheques and forwarded supplier cheques.
- An overpayment is recorded as a supported advance/credit where the workflow allows it; it is not silently allocated to unrelated bills.
- Explicit allocations must sum to the payment amount.
- Credit adjustments must use the Credit adjustment method, have matching source and target totals, and leave cash/bank unchanged.
- Payment methods must be Cash, Bank, Cheque, or an active configured financial account. Cheques require their identifying details; an expected clearance date alone does not settle them.

## E. Journal and account integrity

1. Save a draft journal with at least two lines; verify it does not affect account balances.
2. Attempt to post an unbalanced journal, a journal with an unclassified account, a zero-value posted line, a parent-account posting where a child is required, or a journal before the account opening date.
3. Post a balanced journal with classified detail accounts, then attempt to edit/delete it.
4. Reverse it with a valid date and reason; attempt a second reversal.

Expected: only balanced, valid journals post; posted journals are immutable; reversal swaps debit/credit effects, retains original history, records reason/date, and duplicate reversal is rejected. Account identity/classification/opening controls used in posted history stay locked.

For bank vouchers, verify draft/posting behavior, transfer accounting, linked financial-account validation, and one exact reversal. Transfers between cash, bank, or wallets must not inflate external cash-flow receipts/payments.

## F. Reports and financial reconciliation

Run each report for the scenario date range and reconcile against source records:

- Supplier ledger and payable balance to posted purchases, settled payments, returns, advances, and credit applications.
- Customer ledger and receivable balance to posted invoices, settled receipts, returns, advances, and credit applications.
- Account aging report to contact balances; negative balances represent net customer/supplier credit. Do not require classic 0–30/90+ aging columns or separate advance CoA accounts unless implemented in the current report.
- Bank/wallet statement to opening balance and dated settled movements; pending cheques do not settle bills.
- Cash-in-hand and cash flow to dated external movements; internal transfers do not count as external inflow/outflow.
- Profit summary/Sales to revenue after discounts and returns, line-level COGS, recorded expenses, damaged-stock cost, and eligible posted journal/bank-voucher income or expense. Supplier settlement is not a second expense; capital movements are not profit.
- Inventory snapshot to movement-derived current stock and current product cost. Do not treat it as historical inventory valuation.

Reconcile with cent precision. Operational trade/payment records feed the system's ledgers and reports; do not expect a separate double-entry journal row to be generated for every operational event.

## G. Permissions, dates, closing, and history

- A member may select existing heads/accounts but cannot create/change account definitions, opening balances, or classifications.
- Validate bill, payment, return, journal, and voucher dates against future-date rules and closed periods.
- A closed date rejects new stock/financial entries on or before it. Only owner may reopen; reopen later closes first and retain the original close figures/reason.
- Posted bills with linked payments/cheques/returns cannot be rewritten; use the supported correction/reversal/return workflow.
- Deleting a posted purchase as owner must reverse stock/cost effects while retaining settled payment as supplier advance, as covered by the application behavior.

## H. Offline and concurrency edge cases

1. On two devices, attempt to apply the same advance or credit to two bills from a stale workspace revision.
2. Retry an accepted payment event after simulating a lost response.
3. Sync a payment, return, journal, or credit application after another device changes the same source bill or credit.

Expected: server serialization/revision checks prevent lost updates and double application; accepted event IDs apply once; independent changes may sync; conflicting changes remain queued for review and are never reported as successful offline writes. Reconcile the final balances and audit history after refresh.

## Known boundaries from the attached source suite

The following expectations are not StockHale requirements unless the product is extended: fixed CoA codes 1000–5000; automatic FIFO; a configurable overpayment threshold/composition modal; security-deposit classifications; mandatory reclassification of negative contact balances to dedicated CoA accounts; conventional AP/AR aging buckets with a separate advance column; and automatic journal entries for every inventory/trade/payment event. These may be proposed product features, but tests must not fail the current system for not implementing them.
