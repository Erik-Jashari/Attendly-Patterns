import { useEffect, useRef } from 'react';

/**
 * Chooses the groups of a course. Ticking a department's year or a direction selects all its groups at once.
 * @param {{groups: object[], selected: string[], onChange: (ids: string[]) => void}} props `groups` as from listGroups()
 */
export default function GroupPicker({ groups, selected, onChange }) {
  const chosen = new Set(selected);
  const set = (list, on) => {
    const next = new Set(selected);
    for (const { id } of list) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange([...next]);
  };

  if (groups.length === 0) return <span className="muted">Nuk ka ende grupe.</span>;
  return partition(groups, (g) => g.studyYearId).map((ofYear) => (
    <div key={ofYear[0].studyYearId} className="admin-group-year">
      <SelectAll groups={ofYear} chosen={chosen} onSet={set}>
        <strong>
          {ofYear[0].studyYear.department.name}, viti {ofYear[0].studyYear.number}
        </strong>
      </SelectAll>
      {partition(ofYear, (g) => g.directionId).map((ofDirection) => (
        <div key={ofDirection[0].directionId ?? 'none'} className="admin-group-direction">
          <SelectAll groups={ofDirection} chosen={chosen} onSet={set}>
            {ofDirection[0].direction?.name ?? 'Pa drejtim'}
          </SelectAll>
          <div className="admin-group-names">
            {ofDirection.map((group) => (
              <label key={group.id}>
                <input type="checkbox" checked={chosen.has(group.id)} onChange={(e) => set([group], e.target.checked)} />
                {group.name} <span className="muted">{group.location.name}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  ));
}

/** Ticked when all its groups are chosen, half ticked when only some are. */
function SelectAll({ groups, chosen, onSet, children }) {
  const ref = useRef(null);
  const count = groups.filter(({ id }) => chosen.has(id)).length;
  const all = count === groups.length;
  useEffect(() => {
    ref.current.indeterminate = count > 0 && !all;
  });
  return (
    <label>
      <input ref={ref} type="checkbox" checked={all} onChange={(e) => onSet(groups, e.target.checked)} />
      {children}
    </label>
  );
}

/** Splits a list by a key, in the order the keys first appear. */
function partition(list, keyOf) {
  const parts = new Map();
  for (const item of list) parts.set(keyOf(item), [...(parts.get(keyOf(item)) ?? []), item]);
  return [...parts.values()];
}
