'use strict';
/** 建立示範用的虛構選舉（青嵐鎮），方便展示與測試 */
const { db, unwrap } = require('../db');

const VILLAGES = [
  { name: '中山里', places: ['青嵐國小', '中山里活動中心'], stations: 5 },
  { name: '民生里', places: ['民生社區集會所', '鎮立圖書館'], stations: 4 },
  { name: '和平里', places: ['和平國中', '和平里辦公處'], stations: 5 },
  { name: '文昌里', places: ['文昌廟廣場', '文昌里活動中心'], stations: 4 },
  { name: '興仁里', places: ['興仁國小', '興仁福利中心'], stations: 5 },
  { name: '福安里', places: ['福安社區活動中心'], stations: 4 },
];

const CANDIDATES = [
  { number: 1, name: '陳建宏', party: '民權黨', party_color: '#1f5fa8', slogan: '穩健治理，守護青嵐', bio: '現任鎮民代表會主席，推動鎮內排水改善與社區照顧據點設置。' },
  { number: 2, name: '黃淑芬', party: '新生黨', party_color: '#2e8b57', slogan: '讓每個里都被看見', bio: '前鎮公所主任秘書，專長於預算編列與社會福利服務。' },
  { number: 3, name: '張國棟', party: '無黨籍', party_color: '#d9822b', slogan: '農業翻身，青年返鄉', bio: '農會理事，投入友善農業與青年返鄉創業輔導多年。' },
  { number: 4, name: '吳佳穎', party: '無黨籍', party_color: '#7b4fa6', slogan: '安全步道，友善校園', bio: '國小教師退休，長期參與交通安全志工與社區教育。' },
];

async function seed() {
  // 先取消目前選舉，新的示範選舉成為目前選舉
  unwrap(await db.from('elections').update({ is_current: false }).eq('is_current', true));

  const [election] = unwrap(
    await db
      .from('elections')
      .insert({
        name: '115年青嵐鎮鎮長選舉',
        area: '青嵐鎮',
        commission_name: '青嵐鎮選舉委員會',
        election_date: new Date().toISOString().slice(0, 10),
        status: 'preparing',
        is_current: true,
        is_demo: true,
      })
      .select()
  );

  unwrap(await db.from('candidates').insert(CANDIDATES.map((c) => ({ ...c, election_id: election.id }))));

  const stations = [];
  let seq = 1;
  for (const v of VILLAGES) {
    for (let i = 0; i < v.stations; i++) {
      const place = v.places[i % v.places.length];
      stations.push({
        election_id: election.id,
        code: String(seq).padStart(4, '0'),
        name: `${place}第${Math.floor(i / v.places.length) + 1}投開票所`,
        village: v.name,
        electors: 780 + Math.floor(Math.random() * 720),
      });
      seq++;
    }
  }
  unwrap(await db.from('stations').insert(stations));

  const total = stations.reduce((a, s) => a + s.electors, 0);
  unwrap(await db.from('elections').update({ total_electors: total }).eq('id', election.id));

  unwrap(
    await db.from('announcements').insert([
      {
        election_id: election.id,
        title: '本站資料為系統示範內容，非真實選舉結果',
        body: '青嵐鎮、候選人及政黨皆為虛構，僅供系統展示。',
        level: 'important',
        pinned: true,
      },
      {
        election_id: election.id,
        title: '開票結果依各投開票所完成開票後陸續更新',
        body: '本站數字於各投開票所完成開票並經確認後公布，最終結果以選舉委員會公告為準。',
        level: 'info',
      },
    ])
  );

  return election;
}

module.exports = { seed };
