import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';

const source = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
function part(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
const rosterCode = [
  part('    function isSuperAdmin()', '    function hasValidLegacySession('),
  part('    function setElText(', '    function getAssignedClassIds('),
  part('    function getUserEnrolledClassIds(', '    function setUserEnrolledClassIds('),
  part('    function getUserAccessibleClasses(', '    function countExamsForClass('),
  part('    let currentClassViewId =', '    let targetClassForAdd = null;'),
  part('    let onlineStateFingerprint=', '// Lắng nghe kết quả')
].join('\n');

function roster(size = 4) {
  const {document} = parseHTML('<html><body>' + part('<section id="my_class"', '</section>') + '</section></body></html>');
  const el = id => document.getElementById(id);
  // linkedom implements option selection, but its select.value is read-only.
  for (const select of document.querySelectorAll('select')) {
    Object.defineProperty(select, 'value', {value: '', writable: true});
  }
  el('my_class').classList.add('active');
  let receive;
  const c = vm.createContext({
    document, URL, window: {}, setTimeout, clearTimeout,
    currentUser: {id: 1001, uid: 'test-mentor', role: 'admin', status: 'approved'},
    classDatabase: [{id: 'a', name: 'Lớp A'}, {id: 'b', name: 'Lớp B'}, {id: 'c', name: 'Lớp C'}],
    userDatabase: Array.from({length: size}, (_, i) => ({
      id: i + 1, role: 'student', username: 'test' + (i + 1), fullName: i ? 'Học viên ' + (i + 1) : 'Đỗ Hà',
      status: i === 2 ? 'pending' : 'approved', classId: 'a', classIds: i === 0 ? ['a', 'a', 'b', 'missing'] : []
    })),
    liveOnlineStatus: {},
    BioBling: {isOnline: s => s?.state === 'online'},
    rtdb: {ref: () => ({on: (_, cb) => { receive = cb; }})}
  });
  vm.runInContext(rosterCode, c);
  const grid = el('classMembersGrid');
  const row = id => grid.querySelector('[data-member-profile="' + id + '"]')?.closest('tr');
  const rows = () => [...grid.querySelectorAll('tbody tr')];
  const ids = () => rows().map(r => Number(r.querySelector('[data-member-profile]').dataset.memberProfile));
  const render = (id = 'a') => c.renderClassMembersView(id);
  const presence = (...names) => receive({val: () => Object.fromEntries(names.map(name => [name, {state: 'online'}]))});
  const search = value => { c.onMemberSearchInput(value); vm.runInContext('clearTimeout(memberSearchTimer)', c); render(); };
  render();
  return {c, el, grid, row, rows, ids, render, presence, search};
}

test('a presence change updates the badge but keeps every roster row, control and class button', () => {
  const {el, grid, row, rows, presence} = roster(100);
  const before = rows(), select = row(5).querySelector('select'), wrapper = grid.firstElementChild;
  const chip = el('memberClassButtonsBar').firstElementChild;
  const add = el('btnOpenAddMemberModal');
  const otherBadge = row(4).querySelector('.badge-offline');
  const liveBadge = row(5).querySelector('.badge-offline');
  assert.ok(select && chip && add && otherBadge);
  presence('test5');
  assert.ok(row(5).querySelector('.badge-online .status-online'));
  assert.equal(row(5).querySelector('.badge-online'), liveBadge);
  assert.equal(liveBadge.textContent.trim(), 'Online');
  assert.ok(rows().every((r, i) => r === before[i]));
  assert.equal(row(5).querySelector('select'), select);
  assert.equal(row(4).querySelector('.badge-offline'), otherBadge);
  assert.equal(el('memberClassButtonsBar').firstElementChild, chip);
  assert.equal(el('btnOpenAddMemberModal'), add);
  assert.equal(grid.firstElementChild, wrapper);
  const badge = row(5).querySelector('.badge-online');
  presence('test5', 'outside');
  assert.equal(row(5).querySelector('.badge-online'), badge);
  presence();
  assert.equal(row(5).querySelector('.badge-offline'), liveBadge);
  assert.equal(liveBadge.textContent.trim(), 'Offline');
});

test('filtered presence preserves matching rows, inserts in order, renumbers and recovers from empty', () => {
  const {c, row, ids, presence, grid} = roster();
  presence('test1', 'test3');
  c.onMemberStatusFilterChange('online');
  assert.deepEqual(ids(), [1, 3]);
  const third = row(3);
  presence('test1', 'test2', 'test3');
  assert.deepEqual(ids(), [1, 2, 3]);
  assert.equal(row(3), third);
  assert.equal(third.firstElementChild.textContent, '#3');
  presence('test3');
  assert.equal(row(3), third);
  assert.equal(third.firstElementChild.textContent, '#1');
  presence();
  assert.match(grid.textContent, /Không có thành viên/);
  presence('test2');
  assert.deepEqual(ids(), [2]);
});

test('Vietnamese, username and @username searches work with status filters and clear correctly', () => {
  const {c, ids, search} = roster();
  search('do ha');
  assert.deepEqual(ids(), [1]);
  search('@TEST3');
  assert.deepEqual(ids(), [3]);
  c.onMemberStatusFilterChange('approved');
  assert.deepEqual(ids(), []);
  c.onMemberStatusFilterChange('pending');
  assert.deepEqual(ids(), [3]);
  c.onMemberStatusFilterChange('all');
  search('test2');
  assert.deepEqual(ids(), [2]);
  search('');
  assert.deepEqual(ids(), [1, 2, 3, 4]);
});

test('a changed member alone is replaced, including avatar, fields, classes and actions', () => {
  const {c, render, row, ids} = roster();
  const first = row(1), third = row(3);
  c.userDatabase = c.userDatabase.map(u => ({...u}));
  c.userDatabase[2] = {...c.userDatabase[2], status: 'approved', bio: 'Đã cập nhật', classIds: ['b']};
  render();
  assert.equal(row(1), first);
  assert.notEqual(row(3), third);
  assert.match(row(3).textContent, /Đã cập nhật/);
  assert.doesNotMatch(row(3).textContent, /Chờ duyệt/);
  assert.deepEqual([...row(3).querySelectorAll('option')].map(o => o.value), ['', 'c']);
  c.userDatabase[2].avatar = 'data:image/png;base64,AAAA';
  render();
  assert.equal(row(3).querySelector('img').getAttribute('src'), c.userDatabase[2].avatar);
  c.userDatabase = [c.userDatabase[3], c.userDatabase[0], c.userDatabase[2]];
  render();
  assert.deepEqual(ids(), [4, 1, 3]);
  assert.equal(row(1), first);
  assert.equal(first.firstElementChild.textContent, '#2');
});

test('catalog and current role invalidate old labels, admin actions and revoked membership', () => {
  const {c, render, row, el, ids} = roster();
  c.currentUser.superAdmin = true;
  render();
  assert.ok(row(1).querySelector('.super-del-btn'));
  c.currentUser.superAdmin = false;
  render();
  assert.equal(row(1).querySelector('.super-del-btn'), null);
  c.classDatabase = c.classDatabase.map(cls => ({...cls, name: cls.name + ' mới'}));
  c.initMyClassView();
  assert.match(row(1).textContent, /Lớp B mới/);
  assert.match(el('adminSelectClassView').textContent, /Lớp A mới \(4 HV\)/);
  assert.match(el('adminSelectClassView').textContent, /Lớp B mới \(1 HV\)/);
  c.currentUser = {...c.userDatabase[0], uid: 'student'};
  render();
  assert.equal(row(1).querySelector('select'), null);
  assert.equal(row(1).querySelector('[onclick]'), null);
  assert.equal(el('btnOpenAddMemberModal'), null);
  assert.match(row(1).textContent, /\(Tôi\)/);
  render('c');
  assert.deepEqual(ids(), []);
  render('all_users');
  assert.deepEqual(ids(), []);
  render('a');
  c.currentUser.classIds = [];
  c.currentUser.classId = '';
  c.initMyClassView();
  assert.deepEqual(ids(), []);
});

test('membership counts deduplicate legacy fields and never count mentors as learners', () => {
  const {c, render, ids, el} = roster();
  c.userDatabase.push(c.currentUser, {id: 8, username: 'no-class', role: 'student', classIds: ['obsolete']});
  render('unassigned');
  assert.deepEqual(ids(), [8]);
  const counts = [...el('memberClassButtonsBar').querySelectorAll('.chip-count')].map(n => n.textContent);
  assert.deepEqual(counts, ['4 HV', '1 HV', '0 HV', '1', '6']);
  render('all_users');
  assert.deepEqual(ids(), [1, 2, 3, 4, 1001, 8]);
  render('b');
  assert.deepEqual(ids(), [1]);
});

test('clearing the page drops cached nodes and rebuilding does not restore a former account', () => {
  const {c, render, row, el, grid} = roster();
  const old = row(1);
  grid.replaceChildren();
  el('memberClassButtonsBar').replaceChildren();
  el('memberHeaderActions').replaceChildren();
  c.userDatabase = c.userDatabase.map(u => ({...u, fullName: 'Tên mới'}));
  render();
  assert.notEqual(row(1), old);
  assert.match(row(1).textContent, /Tên mới/);
  assert.ok(el('memberClassButtonsBar').firstElementChild && el('btnOpenAddMemberModal'));
});

test('legacy duplicate identifiers do not hide a row or cause stale reuse', () => {
  const {c, render, rows, ids, grid} = roster();
  c.userDatabase[3].id = 3;
  render();
  assert.deepEqual(ids(), [1, 2, 3, 3]);
  c.userDatabase[3].fullName = 'Thành viên cuối';
  render();
  assert.equal(rows().length, 4);
  assert.match(grid.textContent, /Thành viên cuối/);
});
