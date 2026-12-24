import { useState } from 'react';

/**
 * Pick a CSV file and send its text. Shows the per-line errors (nothing was saved) or `renderResult`.
 * @param {{title: string, help: React.ReactNode, onImport: (csv: string) => Promise<{errors: {line?: number, message: string}[]}>,
 *          renderResult?: (result: object) => React.ReactNode, submitText?: string, children?: React.ReactNode}} props
 */
export default function CsvImportPanel({ title, help, onImport, renderResult, submitText = 'Importo', children }) {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await onImport(await file.text()));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card admin-form" onSubmit={handleSubmit}>
      <h3 className="admin-wide">{title}</h3>
      <p className="muted admin-wide">{help}</p>
      <label className="admin-wide">
        Skedari CSV
        <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {children}
      <div className="admin-actions admin-wide">
        <button type="submit" disabled={!file || busy}>
          {busy ? 'Duke lexuar…' : submitText}
        </button>
      </div>
      {error && <p className="alert alert-error admin-wide">{error}</p>}
      {result?.errors?.length > 0 && (
        <div className="alert alert-error admin-wide">
          Asgjë nuk u ruajt. Rregulloni këto rreshta dhe provoni përsëri:
          <ul className="admin-errors">
            {result.errors.map((e, i) => (
              <li key={i}>
                {e.line ? `Rreshti ${e.line}: ` : ''}
                {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result && result.errors?.length === 0 && renderResult && <div className="admin-wide">{renderResult(result)}</div>}
    </form>
  );
}
