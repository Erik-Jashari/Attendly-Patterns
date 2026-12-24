import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StructureAdminService } from '../src/business/admin/StructureAdminService.js';
import { InvalidInputError, InvalidStateError, NotFoundError } from '../src/common/errors/domain-errors.js';

const admin = { id: 'admin-1', ip: '10.0.0.1' };
const inUse = () => {
  throw Object.assign(new Error('foreign key'), { code: 'P2003' });
};

/** One department with year 2 (no directions) and year 3 (two directions); G1 is in year 2 at Dukagjini. */
function setup() {
  const departments = [{ id: 'd1', name: 'Shkenca Kompjuterike' }, { id: 'd2', name: 'Juridik' }];
  const years = [{ id: 'y2', departmentId: 'd1', number: 2 }, { id: 'y3', departmentId: 'd1', number: 3 }];
  const directions = [
    { id: 'soft', studyYearId: 'y3', name: 'Softuerike' },
    { id: 'siguri', studyYearId: 'y3', name: 'Siguria' },
  ];
  const groups = [{ id: 'g1', name: 'G1', locationId: 'l1', studyYearId: 'y2', directionId: null }];
  const find = (list, match) => async (...args) => list.find((row) => match(row, ...args)) ?? null;
  const byId = (row, id) => row.id === id;
  const create = async (data) => ({ id: 'new', ...data });
  const update = async (id, data) => ({ id, ...data });
  const count = { _count: { students: 0 } };
  const structure = {
    listDepartments: async () =>
      departments.map((d) => ({
        ...d,
        years: years
          .filter((y) => y.departmentId === d.id)
          .map((y) => ({
            ...y,
            _count: { groups: groups.filter((g) => g.studyYearId === y.id).length },
            directions: directions.filter((r) => r.studyYearId === y.id).map((r) => ({ ...r, _count: { groups: 0 } })),
          })),
      })),
    findDepartment: find(departments, byId),
    findDepartmentByName: find(departments, (d, name) => d.name === name),
    createDepartment: create,
    updateDepartment: update,
    deleteDepartment: async (id) => (years.some((y) => y.departmentId === id) ? inUse() : null),
    findYear: find(years, byId),
    findYearByNumber: find(years, (y, departmentId, number) => y.departmentId === departmentId && y.number === number),
    createYear: create,
    updateYear: update,
    deleteYear: async (id) => ([...directions, ...groups].some((row) => row.studyYearId === id) ? inUse() : null),
    findDirection: find(directions, byId),
    findDirectionByName: find(directions, (r, yearId, name) => r.studyYearId === yearId && r.name === name),
    createDirection: create,
    updateDirection: update,
    deleteDirection: async () => null,
    findGroup: find(groups, byId),
    findGroupByName: find(groups, (g, locationId, yearId, name) => g.locationId === locationId && g.studyYearId === yearId && g.name === name),
    createGroup: async (data) => ({ ...(await create(data)), ...count }),
    updateGroup: async (id, data) => ({ ...(await update(id, data)), ...count }),
    deleteGroup: async () => inUse(),
  };
  const locations = [{ id: 'l1', name: 'UBT Dukagjini' }, { id: 'l2', name: 'UBT Ferizaj' }];
  const entries = [];
  const service = new StructureAdminService({
    structure,
    campus: { findLocation: find(locations, byId) },
    audit: { record: async (entry) => entries.push(entry) },
  });
  return { service, entries };
}

test('structure: departments come with their years, directions and number of groups', async () => {
  const { service } = setup();
  const [department] = await service.listDepartments();
  assert.deepEqual(department.years.map((y) => [y.number, y.groupCount, y.directions.map((d) => d.name)]), [
    [2, 1, []],
    [3, 0, ['Softuerike', 'Siguria']],
  ]);
});

test('department: the name is required, trimmed and unique; its own name is fine', async () => {
  const { service, entries } = setup();
  await assert.rejects(service.saveDepartment(admin, null, { name: '  ' }), InvalidInputError);
  await assert.rejects(service.saveDepartment(admin, null, { name: 'Juridik' }), InvalidStateError);
  await assert.rejects(service.saveDepartment(admin, 'none', { name: 'X' }), NotFoundError);
  assert.equal((await service.saveDepartment(admin, 'd2', { name: ' Juridik ' })).name, 'Juridik');
  assert.deepEqual(entries.map((e) => [e.action, e.entityId]), [['admin.department.save', 'd2']]);
});

test('year: 1 to 6, once per department', async () => {
  const { service } = setup();
  await assert.rejects(service.createYear(admin, { departmentId: 'd1', number: 7 }), InvalidInputError);
  await assert.rejects(service.createYear(admin, { departmentId: 'd1', number: 3 }), InvalidStateError);
  await assert.rejects(service.createYear(admin, { departmentId: 'none', number: 1 }), NotFoundError);
  await assert.rejects(service.updateYear(admin, 'y2', { number: 3 }), InvalidStateError);
  assert.equal((await service.createYear(admin, { departmentId: 'd2', number: 3 })).departmentId, 'd2');
});

test('direction: unique inside its year, and it stays in that year', async () => {
  const { service } = setup();
  await assert.rejects(service.createDirection(admin, { studyYearId: 'y3', name: 'Siguria' }), InvalidStateError);
  assert.equal((await service.createDirection(admin, { studyYearId: 'y2', name: 'Siguria' })).studyYearId, 'y2');
  const renamed = await service.updateDirection(admin, 'soft', { name: 'Sisteme', studyYearId: 'y2' });
  assert.deepEqual(renamed, { id: 'soft', name: 'Sisteme' });
});

test('group: the direction must be of the chosen year, and may be empty even if the year has some', async () => {
  const { service } = setup();
  const group = { name: 'GFE', locationId: 'l2', studyYearId: 'y3' };
  await assert.rejects(service.saveGroup(admin, null, { ...group, studyYearId: 'y2', directionId: 'soft' }), InvalidInputError);
  assert.equal((await service.saveGroup(admin, null, { ...group, directionId: 'soft' })).directionId, 'soft');
  assert.equal((await service.saveGroup(admin, null, { ...group, directionId: '' })).directionId, null);
});

test('group: a name is unique in one year at one location; the location never comes from the name', async () => {
  const { service } = setup();
  const g1 = { name: 'G1', locationId: 'l1', studyYearId: 'y2' };
  await assert.rejects(service.saveGroup(admin, null, g1), InvalidStateError);
  assert.equal((await service.saveGroup(admin, 'g1', g1)).id, 'g1');
  assert.equal((await service.saveGroup(admin, null, { ...g1, studyYearId: 'y3' })).id, 'new');
  assert.equal((await service.saveGroup(admin, null, { ...g1, name: 'GPZ1', locationId: 'l2' })).locationId, 'l2');
  await assert.rejects(service.saveGroup(admin, null, { ...g1, locationId: 'none' }), NotFoundError);
});

test('structure: what is in use cannot be deleted, with a clear message; the rest can, audited', async () => {
  const { service, entries } = setup();
  await assert.rejects(service.deleteDepartment(admin, 'd1'), { name: 'InvalidStateError', message: /ka vite/ });
  await assert.rejects(service.deleteYear(admin, 'y3'), { name: 'InvalidStateError', message: /drejtime ose grupe/ });
  await assert.rejects(service.deleteGroup(admin, 'g1'), { name: 'InvalidStateError', message: /studentë/ });
  assert.equal(entries.length, 0);
  await service.deleteDepartment(admin, 'd2');
  await service.deleteDirection(admin, 'soft');
  assert.deepEqual(entries.map((e) => e.action), ['admin.department.delete', 'admin.direction.delete']);
});
