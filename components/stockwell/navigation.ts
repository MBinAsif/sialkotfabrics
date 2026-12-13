import {
  Boxes,
  CircleDollarSign,
  ClipboardList,
  LockKeyhole,
  CreditCard,
  FileText,
  LayoutDashboard,
  Package,
  ReceiptText,
  Store as StoreIcon,
  TrendingUp,
  Truck,
  Undo2,
  Users,
  Wallet,
} from "lucide-react";
export type Module =
  | "Dashboard"
  | "Inventory"
  | "Purchases"
  | "Billing"
  | "Sales"
  | "Accounts Heads"
  | "Expenses"
  | "Payments"
  | "Vouchers"
  | "Suppliers"
  | "Customers"
  | "Returns & Damage"
  | "Reports"
  | "Closing"
  | "Employees"
  | "Settings"
  | "Notifications";
export const nav: {
  name: Module;
  label?: string;
  icon: typeof Package;
}[] = [
  { name: "Dashboard", icon: LayoutDashboard },
  { name: "Inventory", label: "Stock", icon: Boxes },
  { name: "Purchases", icon: Truck },
  { name: "Suppliers", icon: StoreIcon },
  { name: "Billing", icon: FileText },
  { name: "Sales", icon: TrendingUp },
  { name: "Customers", icon: Users },
  { name: "Returns & Damage", icon: Undo2 },
  { name: "Payments", icon: CreditCard },
  { name: "Expenses", icon: Wallet },
  { name: "Vouchers", icon: ReceiptText },
  { name: "Accounts Heads", icon: ClipboardList },
  { name: "Reports", icon: CircleDollarSign },
  { name: "Closing", icon: LockKeyhole },
];
const hiddenModules = new Set<Module>(["Employees"]);
export type VisibleModule = Exclude<Module, "Employees">;
export const isModuleVisible = (name: string): name is VisibleModule => !hiddenModules.has(name as Module);
export const descriptions: Record<Module, string> = {
  Settings: "Manage your store and team.",
  Notifications: "Admin notifications and activity history.",
  Dashboard: "A clear view of your business, from shelf to sale.",
  Inventory: "Track quantities and current stock value using each product’s current cost.",
  Purchases: "Record incoming goods and manage supplier purchases.",
  Billing: "Build a bill, collect payment, and keep the queue moving.",
  Sales: "Your sales records, with the detail behind every number.",
  "Accounts Heads": "Organize your financial transactions by account head.",
  Expenses: "Track the everyday costs of running your business.",
  Payments: "Collect customer balances and settle supplier payments.",
  Vouchers: "Review cash, bank, receipt, payment, and journal vouchers in one register.",
  Suppliers: "Your suppliers, purchases, and outstanding balances.",
  Customers: "Customer details, billing history, and balances in one place.",
  "Returns & Damage": "Record returns and damage with a clear stock trail.",
  Reports: "Turn your daily records into a clearer business picture.",
  Closing: "Reconcile the cash drawer and lock a completed business day.",
  Employees: "Manage private employee profiles and holiday dates.",
};
