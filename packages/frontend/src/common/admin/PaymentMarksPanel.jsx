import { useState } from 'react';
import { adminApi } from './admin-api.js';
import CsvImportPanel from './CsvImportPanel.jsx';

/** Marks many students as behind on payment, or removes the mark. Shows first how many will change. */
export default function PaymentMarksPanel({ onDone }) {
  const [overdue, setOverdue] = useState(true);
  const [checked, setChecked] = useState(null); // what the preview was made with: { csv, overdue }
  const [saved, setSaved] = useState(null); // how many students changed
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function preview(csv) {
    setSaved(null);
    setError(null);
    const result = await adminApi.importPaymentMarks(csv, { overdue, preview: true });
    setChecked({ csv, overdue });
    return result;
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await adminApi.importPaymentMarks(checked.csv, { overdue: checked.overdue, preview: false });
      if (result.errors.length > 0) throw new Error('Të dhënat ndryshuan ndërkohë. Kontrolloni skedarin përsëri.');
      setSaved(result.changed);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <CsvImportPanel
      title="Vonesat në pagesë"
      help={
        <>
          Një kolonë: <code>numri i studentit</code>. Ndryshojnë vetëm studentët në skedar. Nëse një numër nuk ekziston, nuk
          ruhet asgjë.
        </>
      }
      submitText="Kontrollo"
      onImport={preview}
      renderResult={({ changed, unchanged }) => (
        <div className={`alert ${saved === null ? 'alert-warn' : 'alert-ok'}`}>
          {saved === null ? (
            <>
              {checked.overdue ? 'Do të shënohen me vonesë' : 'Do t’u hiqet shënimi'}: <strong>{changed}</strong> studentë.
              {unchanged > 0 && ` ${unchanged} e kanë tashmë këtë gjendje.`}{' '}
              {changed > 0 && (
                <button type="button" onClick={save} disabled={busy}>
                  Ruaj
                </button>
              )}
            </>
          ) : (
            <>U ruajt: ndryshuan {saved} studentë.</>
          )}
          {error && <p>{error}</p>}
        </div>
      )}
    >
      <label className="admin-wide">
        Veprimi
        <select value={String(overdue)} onChange={(e) => setOverdue(e.target.value === 'true')}>
          <option value="true">Shëno me vonesë në pagesë</option>
          <option value="false">Hiq shënimin</option>
        </select>
      </label>
    </CsvImportPanel>
  );
}
