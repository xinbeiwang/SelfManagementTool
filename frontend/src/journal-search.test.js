import test from 'node:test';
import assert from 'node:assert/strict';
import { searchJournal } from './journal-search.js';

test('search finds Chinese notes, untitled text and image metadata, newest dates first', () => {
  const photo = { id: 'photo', name: 'Evening.PNG', caption: '今天的 晚霞', src: '/api/images/photo' };
  const data = {
    entries: [
      { id: '1', date: '2026-12-01', section: 'quick_note', content: '沿河看晚霞', images: [] },
      { id: '2', date: '2026-12-03', section: 'life', content: '看到晚霞了', images: [photo] },
      { id: '3', date: '2026-12-04', section: 'reading', content: '晚霞与地平线', images: [] },
      { id: '4', date: '2026-12-05', section: 'quick_note', content: '', images: [photo] },
    ],
    cycles: [{ id: 'cycle', start: '2026-12-02', notes: '晚霞散步后记录' }],
    observations: [],
  };
  assert.deepEqual(searchJournal(data, ' 晚霞 ').map(result => result.section),
    ['图片', '阅读', '生活记录', '周期备注', '随手文字']);
  assert.equal(searchJournal(data, '晚霞')[2].photo, photo);
  assert.equal(searchJournal(data, 'evening.png')[0].excerpt, 'Evening.PNG');
  data.entries[2].content = '改掉关键字';
  data.entries.pop();
  assert.deepEqual(searchJournal(data, '晚霞').map(result => result.section), ['生活记录', '周期备注', '随手文字']);
  assert.deepEqual(searchJournal(data, '  '), []);
  assert.deepEqual(searchJournal(data, '没有的关键词'), []);
});
