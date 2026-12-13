# Feature Audit and Priorities

## Response 1: Feature audit

**Our system does not yet have all the features in the Glacier inventory.** It covers the main retail workflows, but accounting, payroll, and reporting need substantial additions.

I made **no changes**. I reviewed the data models, forms, calculations, reports, API, storage, and tests. All **45 existing tests pass**, and TypeScript passes. This is a source-code and calculation audit; live deployment, physical printers, and attendance hardware were not tested.

I treated the document as a feature reference. Its suggested rebuild instructions were not executed.

**Core feature comparison**

“Partial” means related functionality exists, but it does not match the full feature described.

| Feature from the document | Current status | What is present or missing |
|---|---|---|
| Password login and admin access | Present | Email/password login, workspace owner, and team permissions. |
| Hierarchical chart of accounts | Partial | Flat account-head names exist. No parent accounts, hierarchical codes, account nature/type, or opening balances. |
| Customer/supplier account profiles | Partial | Name, phone, email, address; customer NTN. Missing separate contact person/mobile, sales-tax registration, description, and employee fields. |
| Article/item profile | Partial | SKU, barcode, category, unit, cost, sale rate, opening quantity, current stock, and low-stock threshold. |
| Packing and opening stock by store/size | Missing | Stock is tracked per product without store/size allocations or packing conversions. |
| Category setup | Present | Categories can be added and selected. |
| Employee setup | Missing | No employee records or employee module. |
| Cash sales | Present | Walk-in sales, quantities, rates, totals, discounts, tax, payments, and stock deduction. |
| Credit sales | Partial | Unpaid and partially paid bills exist. Entry lacks the previous customer balance, book, and separate voucher reference. |
| Searchable item lookup | Present | Searchable selection and barcode/SKU lookup. |
| Line-level discount | Missing | Discount is applied to the whole bill. |
| Cash/credit sale returns | Present | One return workflow handles both, with original-transaction limits, stock restoration, and credit/refund calculations. |
| Purchases and purchase returns | Present | Supplier purchases, outstanding balances, stock increases, and returns against original purchases. |
| Journal vouchers | Missing | No balanced debit/credit entry grid or journal posting. |
| Bank vouchers | Missing | Bank/wallet payment methods exist, but no bank-voucher workflow. |
| Expense entry | Present | Categories, account heads, amounts, methods, dates, and notes. |
| Cheques received/paid/entry | Partial | Cheque details, expected clearance date, pending status, and manual clearance exist for transaction payments. No independent cheque-entry register or complete bounce/cancellation workflow. |
| Edit posted vouchers | Missing | No voucher register or controlled voucher correction workflow. |
| Bill posting/unposting | Missing | Bills immediately affect stock and calculations; there is no separate posting stage. |
| Payroll | Missing | Holidays, employees, fixed advances, advance modification/receipt, attendance-machine import, salary generation, and payroll reports are all absent. |
| Report print-preview viewer | Partial | Reports render as tables with CSV export. Invoice print/PDF preview exists, but no equivalent paginated report viewer. |

Evidence: [data model](../lib/stockwell/model.ts), [sales/purchase form](../components/stockwell/forms/trade-form.tsx), [account-head view](../components/stockwell/views/account-heads-view.tsx), and [cheque/payment view](../components/stockwell/views/payments-view.tsx).

**Report comparison**

| Glacier report | Current status |
|---|---|
| Stock report | Present as current inventory report |
| Per-item stock ledger: received, issued, running balance, store filter | Partial: movement history exists; running balance and store filter are missing |
| Date-wise stock | Partial: dated movements exist; historical stock balances do not |
| Stock aging | Missing |
| Minimum level | Partial: low-stock filter exists; no dedicated report |
| Maximum level | Missing; no maximum threshold |
| Sales bills | Present as billing report |
| Cash-sale report | Partial: sales and payment-method filters exist; no dedicated cash-sale report |
| Credit-sale report | Partial: unpaid/partial status filters exist; no dedicated credit-sale report |
| Purchase reports | Present |
| Daily cash sheet | Partial: cash movements exist; no dedicated opening/closing cash sheet |
| Daily transactions | Present as date-wise transaction report |
| Post-dated cheque report | Missing; due dates appear in payment history |
| Account aging | Missing |
| Expense report | Present |
| Receivable/payable reports | Present, with date-balance limitation below |
| Account ledger with account/category filters | Partial: customer/supplier ledgers and account-head transactions exist |
| Trial balance | Missing |
| Payment reports | Partial: payment-history screen exists; no dedicated report/export option |
| Yearly summary | Missing |
| Income statement | Partial: profit summary exists; no complete account-based statement |
| Balance sheet | Missing |
| Unposted bills | Missing |

Evidence: [available report choices](../components/stockwell/views/reports-view.tsx) and [report calculations](../lib/stockwell/reports.ts).

**Existing issues requiring rectification**

1. **Pending cheques incorrectly reduce ledger balances.**  
   At the original audit checkpoint, I reproduced a bill with **PKR 200 due** and a pending cheque for **PKR 200**. The bill correctly remained unpaid, but the customer ledger showed **zero balance**. The ledger included payments without checking cheque clearance. [Affected calculation](../lib/stockwell/reports.ts)

2. **Historical receivable/payable reports show current balances.**  
   At the original audit checkpoint, date filters selected bills by their transaction dates, but “Paid,” “Return credit,” and “Balance” included later payments and returns. These reports could not reliably answer “what was outstanding on this date?” [Affected calculation](../lib/stockwell/reports.ts)

3. **Walk-in details are lost in sales reports and search.**  
   At the original audit checkpoint, bills stored walk-in names, company names, and phone numbers, but report naming fell back to “Walk-in customer,” and transaction search omitted those fields. [Search logic](../lib/stockwell/record-selectors.ts)

4. **The Excel backup does not contain complete server audit history.**  
   At the original audit checkpoint, Excel exported the browser snapshot, which received only the latest **300 audit events**. Older events remained on the server. It had no restore workflow and was not a full database backup. [Snapshot limit](../lib/stockwell/server.ts)

The sensible implementation order is: fix these reporting issues, establish proper accounts and voucher posting, complete cheque handling, add the missing reports, then implement payroll.

Manufacturing, unknown Utility/Window functions, and unspecified payroll rules remain **unconfirmed in the reference document**, so I have not counted them as mandatory missing features.

---

## Response 2: Prioritized work list

This list contains remaining work. The original feature audit above records the initial findings. Continue with P2 usability, item details, and reports, then payroll.

| Priority | Work item | Scope |
|---|---|---|
| **P2 — Medium** | Complete customer/supplier profiles | Contact person, separate mobile, sales-tax registration, descriptions, and opening balances. |
| **P2 — Medium** | Complete sales entry | Previous customer balance, book/voucher references, and line-level discounts. |
| **P2 — Medium** | Preserve walk-in identity in reports | Show and search names, company names, and phone numbers. |
| **P2 — Medium** | Complete item profiles | Packing, store/size stock allocations, maximum-stock thresholds, and required textile units. |
| **P2 — Medium** | Complete inventory reports | Running item ledger, historical/date-wise stock, stock aging, and minimum/maximum levels. |
| **P2 — Medium** | Complete operational reports | Cash/credit sales, daily cash sheet, payment reports, post-dated cheques, account aging, and unposted bills. |
| **P2 — Medium** | Add financial statements | Trial balance, account ledger, yearly summary, income statement, and balance sheet. Requires accounting foundations above. |
| **P2 — Medium** | Add report printing | Company headers, pagination, print preview, and PDF/Excel export. |
| **P3 — Later phase** | Add employee and holiday setup | Employee profiles, salary information, machine IDs, and holiday calendar. |
| **P3 — Later phase** | Add employee advances | Fixed advances, modifications, receipts/recoveries, and balances. |
| **P3 — Later phase** | Add attendance import | Confirm machine format and attendance rules before implementation. |
| **P3 — Later phase** | Add salary generation and payroll reports | Confirm salary, deduction, overtime, and payslip rules; connect payroll to accounting. |

Payroll is required for full reference parity; its later position reflects implementation dependencies.

**Confirm scope before prioritizing:** manufacturing, unknown Utility/Window functions, and payroll rules not demonstrated in the reference.

No changes made.

---

## Abdul’s requirements — 8 October 2026

This section preserves the requirements assessment and proposed priorities recorded on 8 October 2026. Its “Current system / required work” column is a historical snapshot, not the present backlog: substantial implementation has happened since. Use [Current source recheck](#current-source-recheck-20-november-2026) below for the verified worktree status. Physical printer behavior and deployed-system acceptance still require real-world verification.

Priority meanings: **P0** fixes financial inaccuracies; **P1** covers essential controls and daily financial operations; **P2** completes usability, item details, supporting documents, and reports. Payroll remains **P3** in the original implementation sequence.

| Abdul’s concern | Coverage in original plan | Current system / required work | Priority |
|---|---|---|---|
| Cheque details; bill settled only after cheque clearance | Covered | Number, bank, expected clearance date, pending status, and manual clearance exist. Fix the ledger inconsistency and complete cheque lifecycle handling. | **P0** calculation fix; **P1** lifecycle |
| JazzCash, EasyPaisa, NayaPay | Partially covered | These wallet payment methods already exist. Explicitly retain them and verify recording and reporting for each wallet. | **P2** verification |
| Add and operate multiple bank accounts | Covered | Settings supports adding bank accounts. Complete separate account balances, reports, and stable transaction links. | **P1** |
| Measurement units | Covered | Unit selection exists. Confirm textile units, including whether yards are required, and provide unit management. | **P2** |
| Walk-in customer name, company, phone | Covered | These fields exist on bills. Complete customer linking, search, reporting, and address capture. | **P1** customer linking; **P2** details/search |
| Barcode scanners not compulsory | Not explicit | Barcode is already optional. Preserve manual product selection and SKU entry; no scanner or barcode may be required to save a product or bill. | **P2** acceptance check |
| Adjust printer size | Partially covered | A4, 80 mm, and 58 mm choices exist. Confirm the actual printer, paper width, margins, and desired layout, then verify physical output. | **P2** |
| Simple bill with customer name, address, and relevant details | Partially covered | Invoice output exists; walk-in address is missing. Agree a sample layout and required fields before changing the invoice. | **P2** |
| Buying goods on credit | Covered | Already supported through zero/partial purchase payment, supplier payable, and later Payments entries. Verify and document the workflow. | Existing; **P2** guidance/verification |
| Save every walk-in customer in Customers | Missing | Automatically create or link a customer profile when saving the bill. Define matching and duplicate handling so repeated visits do not create unnecessary duplicates. | **P1** |
| Find walk-ins by phone, company, or client name | Covered | Include all three in customer, transaction, and report search; show the saved identity rather than a generic walk-in label. | **P2** |
| Add expense account heads | Covered | Heads can be added through Accounts Heads and selected in Expenses. Explain that workflow; confirm whether inline creation in Expenses is also required. | Existing; **P2** guidance/optional inline creation |
| Admin may backdate expenses; others limited to two previous days | Missing | Enforce role-based date limits on the server and in forms, including offline sync. | **P1** |
| Why account heads are adjustable | Partially covered | Explain selection versus editing, define authority, and lock posted entries against uncontrolled changes. Use an audited correction/reversal workflow. | **P1** |
| Cash-in-hand report | Partially covered | Add a dedicated report with opening cash, receipts, payments, closing cash, and reconciliation. | **P1** |
| Bank-balance report | Covered broadly | Explicitly show opening balance, movements, and closing balance for each bank account. | **P1** |
| Cash-flow report | Missing | Add receipts, payments, net movement, and opening/closing balances; distinguish transfers from external cash flows. | **P1** |
| Follow the supplied video | Covered | Retain the feature comparison as the baseline. Confirm unopened screens and unresolved workflows rather than inventing their behavior. | Overall acceptance scope |
| Item colours | Missing | Add colour attributes or variants, display them in item selection and documents, and support search/filtering. Confirm whether colours require independent stock balances. | **P2** |
| GSM tab | Missing | Add GSM values and filtering. Confirm whether Abdul expects a product field, lookup list, or separate management tab. | **P2** |
| Admin can correct bills entered by another user | Partially covered | Explicitly add admin-only bill correction with stock, balance, payment, and return consistency, reasons, and before/after audit history. | **P1** |
| Expense attachments | Missing | Upload, view, download, and manage evidence attached to an expense, with access controls. | **P2** |
| Supplier bill-copy attachments | Missing | Attach supplier invoice copies to purchases and retain their links in purchase history. | **P2** |
| Daily reports | Covered broadly | Define a daily package covering sales, purchases, expenses, receipts/payments, returns, and cash/bank movement. | **P2** |
| Daily closing summary before closing the shop | Partially covered | Add a daily cash statement, counted cash, expected cash, variance, closing confirmation, and controlled reopening. | **P1** |
| Product inactive button | Missing | Allow authorized users to deactivate/reactivate products. Exclude inactive products from new sales/purchases while preserving historical records and valid returns. | **P2** |
| Shared Google Doc with images/videos | Missing | Separate review deliverable: organize requirements, evidence, screenshots/video references, decisions, and acceptance results. No Google Doc has been created by this Markdown update. | Coordination |

### Acceptance criteria and decisions

1. **Cheque settlement — P0/P1.** A future-dated cheque remains pending until clearance is confirmed; passing its expected date alone must not settle a bill. Only cleared amounts reduce the outstanding bill balance. Full clearance settles a bill only when the remaining balance is zero; partial clearance leaves the remainder due. Customer/supplier ledgers and reports must agree. Preserve receipt/issue date and clearance date separately. Bounced or cancelled cheques must have appropriate balance effects and an audit trail.

2. **Banks and wallets — P1/P2.** Support the three named wallets and multiple concurrent bank accounts. Store stable account references, report balances separately, and preserve historical account references when an account is disabled. Include opening balances and audited transfers; internal transfers must not inflate cash inflow/outflow totals.

3. **Walk-in customer saving — P1.** Saving a walk-in bill must create or link a searchable customer record and retain the identity on the bill. Capture client name, company, phone, and address as applicable. Confirm which fields are mandatory and the matching rule; never merge customers solely because their names match. Existing walk-in bills need a reviewed backfill approach that avoids duplicates and preserves balances.

4. **Expense date restriction — P1.** Proposed interpretation: non-admin users may enter expenses dated today or either of the previous two calendar days; admins may enter earlier dates. Confirm this interpretation and the business timezone. Apply the rule to API writes, edits, and offline changes, using a defined policy for entries created offline but synced later. Do not silently discard rejected pending entries. Decide future-date handling explicitly.

5. **Admin bill correction and account-head controls — P1.** Map “admin” to the workspace owner unless a separate admin role is agreed. Require a correction reason and keep before/after history. Recalculate affected stock and financial balances consistently. Define restrictions when payments, returns, cleared cheques, or a daily close already exist; posted/closed records require controlled correction or reversal rather than silent overwriting. Define whether other users can select heads, create heads, or edit existing entries.

6. **Cash, bank, cash-flow, and closing reports — P1.** Reports must use consistent opening balances and selected-date calculations. Provide separate bank/wallet figures and a cash-in-hand statement. Daily close records counted cash, expected cash, variance, user, time, and any explanation. Confirm who may finalize or reopen a close and how later corrections affect the saved closing statement.

7. **Units, colours, GSM, and product activity — P2.** Provide manageable units and the required textile attributes. Confirm whether colour/GSM combinations are separate stock variants or descriptive fields. Inactivation must preserve item IDs, historical invoices, valuation, and return eligibility, and be enforced when saving new transactions as well as in selectors.

8. **Expense and purchase attachments — P2.** Agree permitted formats, size limits, and attachment authority. Provide authenticated upload/view/download and controlled removal. Retain stable record links, and define attachment retention, offline behavior, and inclusion in backup/restore; an Excel workbook alone does not contain the uploaded files.

9. **Printing, manual entry, and simple invoices — P2.** Agree the printer model/paper and a sample invoice containing the required bill and customer details. Verify paper sizing, margins, wrapping, pagination, and legibility on the actual printer. Barcode entry remains optional throughout; manual selection must support the complete billing workflow.

10. **Credit purchases and expense-head guidance — P2.** Provide concise user instructions: create/select supplier, record a purchase with zero or partial paid amount, review the payable, and settle it through Payments. Explain adding a head in Accounts Heads and choosing it in Expenses. Verify these workflows with the deployed system.

### Proposed execution order at the original assessment

1. **P2:** Textile item fields, units, inactivation, walk-in identity/search, attachments, remaining reports, printer verification, and user guidance.
2. **P3:** Payroll as listed in the original plan, after confirming attendance, salary, advance, and deduction rules.

The shared review document and unresolved acceptance decisions can be prepared alongside these phases. Manufacturing and unknown Utility/Window features remain unconfirmed. This section updates the plan only; it does not change the application.

---

## Current source recheck — 20 November 2026

The comparison above is the original audit snapshot; several “missing” labels no longer describe the current worktree. I rechecked the current implementation and its regression coverage before continuing the audit.

### Verified in the current implementation

| Area | Current behavior and evidence |
|---|---|
| Accounts and vouchers | Hierarchical accounts, opening balances, journal vouchers, bank/wallet vouchers and reversals are implemented. See `lib/stockwell/accounts.ts`, `lib/stockwell/journals.ts`, `lib/stockwell/bank-vouchers.ts`, and their tests. |
| Profiles and products | Contact person, mobile, sales-tax number, descriptions, opening balances, product colour, GSM, packing, store/size labels, maximum stock, variants, and inactive status are represented in forms and models. Store/size remain descriptive product attributes; they do not segregate quantities. |
| Billing | Line discounts, drafts, controlled posting/unposting, owner corrections, and attachment support are implemented. New walk-in bills create a searchable customer record or link the unique normalized phone match; matching names alone never merge records, and ambiguous phone matches require an explicit choice. Historical walk-ins use a reviewed linking workflow. |
| Expense date policy | The form and server enforce Karachi-calendar dates: members can enter expenses today or within the previous two days, owners may backdate further, and future dates are rejected. Late offline entries remain saved for owner review rather than being silently dropped. |
| Cheques and reports | Expected dates do not settle cheques. Clearance, bounce, and cancellation have dated effects; customer ledgers and receivables use the selected as-of date. Cash-in-hand, cash flow, bank balances, daily cash, stock movement/aging, account aging, year summary, trial balance, income statement, balance sheet, and unposted-bill reports are present. |
| Supporting files | Expense evidence and supplier purchase copies support authenticated upload, offline retry, record-linked access, and controlled deletion. |
| Full backup and restore | Owner-only complete ZIP backups include the record snapshot, full audit history, and uploaded expense/purchase attachment bytes. SHA-256 file checks and ZIP CRC validation run before restore; matching existing objects are reused and mismatches are rejected. Excel remains a readable record export without binary files. |
| Inventory controls | Stock adjustments and physical counts preserve movement history. Stock counts snapshot active items and post only validated variances. Inactive products remain visible in inventory, can be filtered explicitly, and are rejected for new bill lines. Optional maximum-stock thresholds now have an Above maximum badge and filter. |
| Report output | Reports can be downloaded as CSV or opened in a paginated browser print-preview page with a dedicated print action. The preview includes the same summary metrics as the report view, date bounds, and only the active contact/category/product/location filters; cell values are HTML-escaped and popup blocking is reported. |

Regression references: [edge-case guide](REGRESSION-EDGE-CASES.md), [P1 workflow tests](../tests/p1.cjs), [report and selector tests](../tests/record-selectors.cjs), and [integration tests](../tests/workspace.test.ts).

### Confirmed gaps still requiring design or implementation

| Gap | Current evidence | Next step |
|---|---|---|
| Managed size/color/GSM variant matrix | Store-specific quantities, movements, thresholds, transfers, and reports are implemented. Size, colour, and GSM are represented on separate product/SKU records and can be linked with `variantOf`; the app does not generate or manage a matrix of variants. | Keep SKU-level stock identity to prevent double-counting. Confirm whether a managed variant matrix is needed and how SKUs should inherit identifiers, rates, and attributes before adding one. |

Manufacturing, unknown Utility/Window behavior, and payroll policy details remain unconfirmed. These gaps are intentionally not represented as completed by the current source recheck.

### Implemented store allocation model and current limits

- Keep a product/variant as the stock identity. The existing product record carries SKU, size, colour, GSM, and `variantOf`; do not add a second size axis that could double-count the same stock.
- Active inventory locations and location IDs now scope stock movements, bill lines, adjustments, counts, and returns. Sales choose the source location per line; purchases choose the receiving location per line. Return forms ask for a source location when a product appears at more than one location; damaged-stock entries name the location.
- Inventory transfers now create an immutable transfer record plus paired, equal-quantity movements in one atomic workspace change. Same-location transfers, inactive locations, invalid quantities/dates, and source shortages are rejected. Workspace revision conflicts use the existing sync conflict protection.
- Keep existing `stock(productId)` as the aggregate across locations so current reports and old integrations retain their meaning. Inventory and stock reports now offer a location selector; do not silently reinterpret `Product.store` as a movement history.
- Migration behavior: create a default `Main Store` location and assign historical movements and old bill lines with no location to it. This preserves each product's existing aggregate. Existing `Product.store` values remain descriptive legacy labels; owners reconcile opening balances into actual locations using audited transfers/adjustments. Historical locations are not inferred from labels that may have changed.
- Product-wide low/maximum thresholds remain fallbacks. Optional per-location overrides drive inventory status filters, badges, and location-filtered inventory reports.

Covered by the targeted tests: legacy aggregate preservation, per-location sale limits, source-location returns (including ambiguous same-product sources), damaged-stock limits, location-scoped counts, transfer pairing and backup round-trip, aggregate preservation, same-location rejection, malformed dates/quantities, insufficient stock, forged/missing transfer movements, report balances by location, and stale offline transfer rejection. A backup includes locations, transfers, and their movement references. Per-location low/maximum overrides feed status filters, badges, and location-filtered reports; unset values fall back independently to product-wide thresholds.

### Current implementation status

- Inventory now supports active locations, per-location stock views and valuation, product default locations, sale/purchase line locations, adjustments, stock counts, location-aware returns, and atomic transfers. Return forms keep partially returned purchases available until every source product/location quantity is exhausted. Legacy records without location IDs migrate to Main Store, preserving aggregate quantity.
- Product setup supports optional per-location low/maximum thresholds. Each unset value falls back independently to the product-wide threshold; inventory filters, badges, and location-filtered inventory reports use the same resolved values. Stock aging and movement running balances can be filtered by location; historical balances are reconstructed from immutable movement history rather than saved as snapshots.
- Employees is hidden from navigation and direct routes. Its reusable setup component and owner-only employee and holiday records are retained. Payroll generation is unavailable in the app while Employees is hidden.

If Employees and payroll are brought back into scope, payroll design requires decisions on attendance import, pay periods, holidays, absences, partial days, overtime, deductions, advance recovery, rounding, and accounting and payslip output.

The complete server audit history is already included in owner backups; the server integration test verifies exports with more than 325 events even though the normal workspace snapshot is limited to 300. This was initially listed as a gap in the older audit and is now resolved.
