import { balance, money, total, type Store, type Trade } from "./model";

/** Human-readable party and amount context for an activity record link. */
export function activityRecordSummary(record: Record<string, unknown>, store: Store) {
  const contactId = [record.contactId, record.customerId, record.supplierId].find(value => typeof value === "string");
  const customer = typeof contactId === "string" ? store.customers.find(contact => contact.id === contactId) : undefined;
  const supplier = typeof contactId === "string" ? store.suppliers.find(contact => contact.id === contactId) : undefined;
  const party = customer ? `Customer: ${customer.name}`
    : supplier ? `Supplier: ${supplier.name}`
      : typeof record.destinationName === "string" ? `${typeof record.destinationKind === "string" ? record.destinationKind : "Recipient"}: ${record.destinationName}`
        : typeof record.walkInCompany === "string" && record.walkInCompany ? `Walk-in: ${record.walkInCompany}`
          : typeof record.walkInName === "string" && record.walkInName ? `Walk-in: ${record.walkInName}`
            : typeof record.partner === "string" ? `Partner: ${record.partner}` : "";
  const details = party ? [party] : [];
  if (Array.isArray(record.lines) && typeof record.discount === "number" && typeof record.tax === "number") {
    const trade = record as unknown as Trade;
    details.push(`Total: ${money(total(trade))}`);
    if (typeof record.paid === "number") details.push(`Paid: ${money(record.paid)}`);
    details.push(`Due: ${money(balance(store, trade))}`);
  } else if (typeof record.amount === "number") {
    details.push(`Amount: ${money(record.amount)}`);
  }
  return details.join(" · ");
}
