"use client";
import { useState, type FormEvent } from "react";
import { Field, Table, NumericInput } from "@/components/stockwell/ui";
import { deleteHoliday, saveEmployee, saveHoliday, today, uid, type Employee, type Holiday, type Store } from "@/lib/stockwell/model";
type Props = { s: Store; commit: (next: Store, message: string) => Promise<void> };
const blankEmployee = (): Employee => ({ id: "", name: "", jobTitle: "", phone: "", mobile: "", address: "", monthlySalary: 0, machineId: "", active: true, notes: "" });
const blankHoliday = (): Holiday => ({ id: "", date: today(), name: "", notes: "" });
export function EmployeeSetup({ s, commit }: Props) {
  const [employee, setEmployee] = useState<Employee>(blankEmployee), [holiday, setHoliday] = useState<Holiday>(blankHoliday);
  const [error, setError] = useState("");
  async function saveEmployeeForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    try {
      for (const [label, value] of [["Phone", employee.phone], ["Mobile", employee.mobile]] as const) {
        if (value && !/^\d{11}$/.test(value)) throw new Error(`${label} must contain exactly 11 digits, or be left blank.`);
      }
      const next = saveEmployee(s, { ...employee, id: employee.id || uid() });
      await commit(next, employee.id ? "Employee profile updated." : "Employee profile added.");
      setEmployee(blankEmployee());
    } catch (e) { setError(e instanceof Error ? e.message : "Employee profile could not be saved."); }
  }
  async function saveHolidayForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    try {
      const next = saveHoliday(s, { ...holiday, id: holiday.id || uid() });
      await commit(next, holiday.id ? "Holiday updated." : "Holiday added.");
      setHoliday(blankHoliday());
    } catch (e) { setError(e instanceof Error ? e.message : "Holiday could not be saved."); }
  }
  async function removeHoliday(id: string) {
    if (!window.confirm("Remove this holiday from the calendar?")) return;
    setError("");
    try { await commit(deleteHoliday(s, id), "Holiday removed."); }
    catch (e) { setError(e instanceof Error ? e.message : "Holiday could not be removed."); }
  }
  return <div className="employee-setup">
    <div className="page-heading"><div><span className="eyebrow">OWNER ONLY</span><h1>Employees</h1><p>Maintain employee details, machine IDs, and holiday dates.</p></div></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <section className="panel"><h2>{employee.id ? "Edit employee" : "Add employee"}</h2><p>Salary is stored as reference data; salary calculations and payslips are not enabled yet.</p>
      <form className="form-grid" onSubmit={saveEmployeeForm}>
        <Field label="Employee name"><input required maxLength={200} value={employee.name} onChange={e => setEmployee({ ...employee, name: e.target.value })} /></Field>
        <Field label="Job title"><input maxLength={120} value={employee.jobTitle} onChange={e => setEmployee({ ...employee, jobTitle: e.target.value })} /></Field>
        <Field label="Phone"><input type="tel" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} title="Enter exactly 11 digits or leave blank." value={employee.phone} onChange={e => setEmployee({ ...employee, phone: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
        <Field label="Mobile"><input type="tel" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} title="Enter exactly 11 digits or leave blank." value={employee.mobile} onChange={e => setEmployee({ ...employee, mobile: e.target.value.replace(/\D/g, "").slice(0, 11) })} /></Field>
        <Field label="Address"><input maxLength={300} value={employee.address} onChange={e => setEmployee({ ...employee, address: e.target.value })} /></Field>
        <Field label="Start date"><input type="date" value={employee.hireDate || ""} onChange={e => setEmployee({ ...employee, hireDate: e.target.value || undefined })} /></Field>
        <Field label="Monthly salary (PKR)"><NumericInput  min="0" step="0.01" required value={employee.monthlySalary} onChange={e => setEmployee({ ...employee, monthlySalary: Number(e.target.value) })} /></Field>
        <Field label="Attendance machine ID"><input maxLength={120} value={employee.machineId} onChange={e => setEmployee({ ...employee, machineId: e.target.value })} /></Field>
        <div className="form-wide"><Field label="Notes"><textarea maxLength={2000} value={employee.notes} onChange={e => setEmployee({ ...employee, notes: e.target.value })} /></Field></div>
        {employee.id && <label className="checkbox-row"><input type="checkbox" checked={employee.active} onChange={e => setEmployee({ ...employee, active: e.target.checked })} /> Active employee</label>}
        <div className="form-foot"><button className="primary">{employee.id ? "Save employee" : "Add employee"}</button>{employee.id && <button type="button" className="secondary-button" onClick={() => setEmployee(blankEmployee())}>Cancel edit</button>}</div>
      </form>
    </section>
    <section className="panel"><h2>Employee directory</h2><Table headers={["Name", "Role", "Mobile", "Start date", "Salary / month", "Machine ID", "Status", ""]} empty="No employees yet." rows={(s.employees || []).slice().reverse().map(item => [item.name, item.jobTitle || "—", item.mobile || item.phone || "—", item.hireDate || "—", item.monthlySalary.toLocaleString("en-PK", { minimumFractionDigits: 2 }), item.machineId || "—", item.active ? "Active" : "Inactive", <button className="link" onClick={() => { setEmployee({ ...item }); setError(""); }}>Edit</button>])} /></section>
    <section className="panel"><h2>Holiday calendar</h2><p>Holiday dates are recorded for future attendance and payroll workflows.</p>
      <form className="form-grid" onSubmit={saveHolidayForm}>
        <Field label="Date"><input type="date" required value={holiday.date} onChange={e => setHoliday({ ...holiday, date: e.target.value })} /></Field>
        <Field label="Holiday name"><input required maxLength={160} value={holiday.name} onChange={e => setHoliday({ ...holiday, name: e.target.value })} /></Field>
        <Field label="Notes"><input maxLength={500} value={holiday.notes} onChange={e => setHoliday({ ...holiday, notes: e.target.value })} /></Field>
        <div className="form-foot"><button className="primary">{holiday.id ? "Save holiday" : "Add holiday"}</button>{holiday.id && <button type="button" className="secondary-button" onClick={() => setHoliday(blankHoliday())}>Cancel edit</button>}</div>
      </form>
      <Table headers={["Date", "Holiday", "Notes", ""]} empty="No holidays saved." rows={(s.holidays || []).slice().sort((a, b) => b.date.localeCompare(a.date)).map(item => [item.date, item.name, item.notes || "—", <span><button className="link" onClick={() => { setHoliday({ ...item }); setError(""); }}>Edit</button> <button className="link" onClick={() => void removeHoliday(item.id)}>Remove</button></span>])} />
    </section>
  </div>;
}
