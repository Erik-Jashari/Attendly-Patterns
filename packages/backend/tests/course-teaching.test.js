import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CourseTeaching } from '../src/business/sessions/CourseTeaching.js';

const by = (professorId, ...groupIds) => ({ professorId, groupIds });
const make = (data) => new CourseTeaching({ professorIds: ['p1', 'p2'], lessons: [], sessions: [], ...data });

test('CourseTeaching: a group belongs to the professor of its weekly lesson, also in a lesson of several groups', () => {
  const teaching = make({ lessons: [by('p1', 'g1', 'g2'), by('p2', 'g6')] });
  assert.deepEqual(['g1', 'g2', 'g6'].map((id) => teaching.professorsOf(id)), [['p1'], ['p1'], ['p2']]);
  assert.equal(teaching.isProfessorOf('p2', 'g1'), false);
  assert.deepEqual([teaching.groupsOfOthers('p1'), teaching.groupsOfOthers('p2')], [['g6'], ['g1', 'g2']]);
});

test('CourseTeaching: sessions taken over by somebody else do not move a group with a weekly lesson', () => {
  const teaching = make({ lessons: [by('p1', 'g1')], sessions: [by('p2', 'g1'), by('p2', 'g1'), by('p1', 'g1')] });
  assert.deepEqual(teaching.professorsOf('g1'), ['p1']);
});

test('CourseTeaching: two professors with a weekly lesson for the same group both have it, each once', () => {
  assert.deepEqual(make({ lessons: [by('p1', 'g1'), by('p2', 'g1'), by('p1', 'g1')] }).professorsOf('g1'), ['p1', 'p2']);
});

test('CourseTeaching: without a weekly lesson, whoever conducted most sessions; both when it is a tie', () => {
  assert.deepEqual(make({ sessions: [by('p1', 'g1'), by('p2', 'g1'), by('p2', 'g1')] }).professorsOf('g1'), ['p2']);
  assert.deepEqual(make({ sessions: [by('p1', 'g1'), by('p2', 'g1')] }).professorsOf('g1'), ['p1', 'p2']);
});

test('CourseTeaching: no group, an unknown group or a course for everybody means every professor', () => {
  const teaching = make({ lessons: [by('p1', 'g1'), by('p2')] });
  for (const id of [null, undefined, 'g9']) assert.deepEqual(teaching.professorsOf(id), ['p1', 'p2']);
  assert.deepEqual(make({ lessons: [by('p1')] }).professorsOf('g1'), ['p1', 'p2']);
});

test('CourseTeaching: a professor who left the course is ignored, so the group is never without one', () => {
  const teaching = make({ professorIds: ['p2'], lessons: [by('p1', 'g1')], sessions: [by('p1', 'g1')] });
  assert.deepEqual(teaching.professorsOf('g1'), ['p2']);
});

test('CourseTeaching: the absence limit is the one of the professor of the group', () => {
  const lessons = [by('p1', 'g1'), by('p2', 'g2')];
  const teaching = make({ lessons, maxAbsences: 3, ownLimits: { p2: null } });
  assert.equal(teaching.maxAbsencesOf('g1'), 3);
  assert.equal(teaching.maxAbsencesOf('g2'), null); // p2 has no limit
  assert.equal(make({ lessons, maxAbsences: 3, ownLimits: { p1: 0 } }).maxAbsencesOf('g1'), 0);
  assert.equal(make({ professorIds: [], lessons: [], maxAbsences: 3 }).maxAbsencesOf('g1'), 3);
});

test('CourseTeaching: with several people the professor counts, not the assistant; of professors the lowest limit', () => {
  const lessons = [by('p1', 'g1'), by('p2', 'g1')];
  const limits = { lessons, maxAbsences: 3 };
  assert.equal(make({ ...limits, assistantIds: ['p2'], ownLimits: { p1: null } }).maxAbsencesOf('g1'), null);
  assert.equal(make({ ...limits, assistantIds: ['p2'], ownLimits: { p2: 1 } }).maxAbsencesOf('g1'), 3);
  assert.equal(make({ ...limits, ownLimits: { p2: 1 } }).maxAbsencesOf('g1'), 1);
  assert.equal(make({ ...limits, ownLimits: { p1: null } }).maxAbsencesOf('g1'), 3);
});
