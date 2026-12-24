/**
 * Students who keep scanning at the same moment. It is a hint and says so: friends who sit together
 * do the same honestly.
 * @param {{ pairs: { students: object[], together: number, shared: number }[] }} props
 */
export default function ScanPairsTable({ pairs }) {
  if (pairs.length === 0) return <p className="muted">Asnjë çift nuk bie në sy.</p>;
  return (
    <div className="table-wrap">
      <table className="rp-table">
        <thead>
          <tr>
            <th>Studentët</th>
            <th>Seanca bashkë</th>
          </tr>
        </thead>
        <tbody>
          {pairs.map(({ students, together, shared }) => (
            <tr key={students.map((s) => s.studentId).join()}>
              <td>
                {students.map((s) => (
                  <div key={s.studentId}>
                    {s.fullName} <span className="muted rp-small">{s.studentNumber}</span>
                  </div>
                ))}
              </td>
              <td>
                {together} nga {shared}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
